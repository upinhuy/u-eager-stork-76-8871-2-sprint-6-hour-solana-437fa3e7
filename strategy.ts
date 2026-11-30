// SurgeFlip: a surge-following paper-trading bot for the pump.fun bonding-curve replay.
// (An early-launch snipe leg is also implemented in this file but disabled — maxSnipe 0 —
// because every snipe variant lost more than the surge-only bot on the dev window.)
//
// Idea: new memecoins either die in minutes or surge on a wave of fresh buyers. The surge leg
// only buys a wave it can measure — several distinct buyers pushing net SOL in while the price
// climbs toward its recent high — and then flips fast: a tight stop, a trailing stop once the
// trade is up, a take-profit, and a hard time limit. Losers are cut small; winners are banked,
// never ridden to zero. Small probe round trips keep the run above the competition's minimum
// bar (a round trip of at least 0.01 SOL on at least 20 coins) even on a quiet window.
//
// Deterministic by construction: every decision comes from the batch stream (slot numbers and
// block times the harness delivers) and iteration is only over insertion-ordered maps. No clock,
// no randomness, no network, so the two graded executions agree byte for byte.
//
// Fees: each trade pays the curve fee (95 bps protocol + 30 bps creator = 1.25%) plus the
// base + priority transaction fee, so a round trip costs roughly 2.5% of the stake plus two
// transaction fees. Entries therefore need real follow-through, not noise: the surge signal
// requires accelerating net inflow from several distinct buyers, and the first buy is small
// (0.08 SOL) with adds only into strength.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Entry window in slots. */
  window: number;
  /** Net buy SOL (buys minus sells) over the window. */
  minNetSol: number;
  /** Buy trades in the window. */
  minBuys: number;
  /** Distinct buying wallets in the window. */
  minBuyers: number;
  /** Price now over price at the window start, minus 1. */
  minPriceUp: number;
  /** Upper bound on that rise: skip curves that already ran too far inside one window. */
  maxPriceUp: number;
  /** Newer-half net inflow must be at least this multiple of the older half's (acceleration). */
  accel: number;
  /** Price now at least this share of the window's high. */
  nearHigh: number;
  /** Largest single wallet's share of the window's buy SOL. */
  maxBuyerShare: number;
  /** Curve real SOL bounds at entry. */
  minRqSol: number;
  maxRqSol: number;
  /** Slots since the CreateEvent before an entry is allowed. */
  minAge: number;
  /** SOL to put into one position in total. */
  stakeSol: number;
  /** First buy of a position (SOL). */
  firstSol: number;
  /** Each add-on buy (SOL). */
  addSol: number;
  /** Smallest buy worth sending. */
  minBuySol: number;
  /** Slippage on buys (bps); sells always go out at 10000. */
  buySlipBps: number;
  /** Exits. */
  stopLoss: number;
  trail: number;
  /** The trailing stop arms once value reached cost * (1 + trailArm). */
  trailArm: number;
  /** Take-profit: sell everything once value reaches cost * (1 + takeProfit). */
  takeProfit: number;
  /** Exit when net SOL over the fade window falls below -fadeNetSol. */
  fadeWindow: number;
  fadeNetSol: number;
  /** Exit after this many slots held (unless the position is up at least holdIfUp). */
  maxHold: number;
  holdIfUp: number;
  /** Slots to wait after an exit before the same curve may be bought again. */
  cooldown: number;
  /** Most entries per curve over the run. */
  maxEntries: number;
  /** Add only once the price is this much above the last buy's decision price. */
  addStep: number;
  /** Add only while the position's close value is at least cost * (1 + addIfUp). */
  addIfUp: number;
  /** Add only while net SOL over the entry window is at least this. */
  addNetSol: number;
  /** Most momentum positions open at once (the rest of caps.max_open_positions is for probes). */
  maxMain: number;
  /**
   * Guardrail pacing: the run must end with at least 20 coins traded (round trip >= 0.01 SOL)
   * and a healthy fill count. When the bot's own fills or coins lag targetFills / targetCoins
   * scaled by the share of paceSecs elapsed (block time since the first batch), it opens tiny
   * probe round trips (buy probeSol, sell it all as soon as the buy lands) until back on pace.
   */
  targetCoins: number;
  targetFills: number;
  paceSecs: number;
  probeSol: number;
  maxProbes: number;
  /** Most SOL at cost across all positions at once (a drawdown guard). */
  maxExposureSol: number;
  // ---- Snipe leg: buy a launch in its first slots, only when the opening tape looks clean.
  /** Oldest age (slots since create) at which a snipe buy may still be decided. */
  snipeMaxAge: number;
  /** SOL for one snipe buy (no adds). */
  snipeSol: number;
  /** Minimum real SOL at a snipe decision. */
  snipeMinRqSol: number;
  /** Creator's own buys in the create slot must total at most this (SOL). */
  snipeMaxDevBuy: number;
  /** At most this many distinct non-creator buyers before a snipe (a launch bundled by many wallets is a dump in waiting). */
  snipeMaxEarlyBuyers: number;
  /** At least this many non-creator buys before a snipe. */
  snipeMinEarlyBuys: number;
  /** Price now over the create price, at most (buy before the first spike, not after it). */
  snipeMaxRunup: number;
  /** Skip the coin when any single sell of at least this (SOL) has been seen. */
  snipeMaxSellSol: number;
  /** Snipe exits (same meanings as the surge exits, tighter and faster). */
  snipeStopLoss: number;
  snipeTrail: number;
  snipeTrailArm: number;
  snipeTakeProfit: number;
  snipeFadeNetSol: number;
  snipeMaxHold: number;
  /** Most snipe positions open at once. */
  maxSnipe: number;
}

// The settings main.ts trades with: a strict surge filter (only the strongest waves get
// bought), small first buys, fast flips, and probes that guarantee the minimum bar.
// Chosen on the dev window over looser variants: stricter entry cut the dev loss from
// -1.43 SOL to -0.51 SOL and the drawdown from 14.7% to 5.1%.
export const DEFAULT_PARAMS: Params = {
  window: 24,
  minNetSol: 3,
  minBuys: 8,
  minBuyers: 8,
  minPriceUp: 0.15,
  maxPriceUp: 0.8,
  accel: 1.5,
  nearHigh: 0.96,
  maxBuyerShare: 0.6,
  minRqSol: 1.5,
  maxRqSol: 90,
  minAge: 240,
  stakeSol: 0.25,
  firstSol: 0.05,
  addSol: 0.05,
  minBuySol: 0.012,
  buySlipBps: 1500,
  stopLoss: 0.12,
  trail: 0.12,
  trailArm: 0.08,
  takeProfit: 2.0,
  fadeWindow: 12,
  fadeNetSol: 0.8,
  maxHold: 2400,
  holdIfUp: 0.2,
  cooldown: 150,
  maxEntries: 2,
  addStep: 0.04,
  addIfUp: 0.02,
  addNetSol: 0.3,
  maxMain: 4,
  targetCoins: 25,
  targetFills: 240,
  paceSecs: 14400,
  probeSol: 0.012,
  maxProbes: 1,
  maxExposureSol: 6,
  // Snipe leg (early-launch buys): see snipeSignal below. Disabled (maxSnipe 0): on the dev
  // window every snipe variant lost more than the surge-only bot (-0.51 SOL surge-only vs
  // -0.53..-0.56 SOL with the snipe leg on), so the leg stays off. The code remains so the
  // leg can be re-enabled with one number if a later window favours it.
  snipeMaxAge: 8,
  snipeSol: 0.03,
  snipeMinRqSol: 0.3,
  snipeMaxDevBuy: 2.0,
  snipeMaxEarlyBuyers: 4,
  snipeMinEarlyBuys: 2,
  snipeMaxRunup: 0.8,
  snipeMaxSellSol: 1.0,
  snipeStopLoss: 0.12,
  snipeTrail: 0.15,
  snipeTrailArm: 0.1,
  snipeTakeProfit: 0.4,
  snipeFadeNetSol: 0.5,
  snipeMaxHold: 600,
  maxSnipe: 0,
};

const LAMPORTS = 1e9;
/** Curve fee: 95 bps protocol + 30 bps creator. */
const CURVE_FEE = 0.0125;
const BPS_PER_UNIT = 10_000;

interface Trade {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
  price: number;
}

interface Tape {
  created: number | null;
  trades: Trade[];
  entries: number;
  lastExit: number;
  /** Launch tape for the snipe leg. */
  creator: string | null;
  createPrice: number;
  creatorBuySol: number;
  creatorSold: boolean;
  /** A big non-creator sell landed in the launch's first slots. */
  launchBad: boolean;
  earlyBuyers: Set<string>;
  earlyBuys: number;
  snipeTried: boolean;
}

interface Held {
  kind: 'surge' | 'snipe';
  opened: number;
  peakValue: number;
  /** SOL sent in buys for this position (fees included). */
  invested: number;
  exiting: boolean;
  /** Some buy of this position filled. */
  filled: boolean;
  /** Recorded price when the last buy was decided. */
  lastAddPrice: number;
  /** Close value at the latest batch (SOL, curve and tx fees deducted). */
  lastValue: number;
}

export function createStrategy(p: Params = DEFAULT_PARAMS): Bot {
  const tapes = new Map<Pubkey, Tape>();
  const held = new Map<Pubkey, Held>();
  /** Probe round trips in flight, by mint: false while buying, true once selling. */
  const probes = new Map<Pubkey, boolean>();
  /** The bot's own filled orders and the coins they were on (harness closes excluded). */
  let myFills = 0;
  const myCoins = new Set<Pubkey>();
  let firstTime: number | null = null;
  let lastTime: number | null = null;
  const keep = Math.max(p.window, p.fadeWindow) + 5;

  const tapeOf = (mint: Pubkey): Tape => {
    let t = tapes.get(mint);
    if (t === undefined) {
      t = {
        created: null,
        trades: [],
        entries: 0,
        lastExit: -1e12,
        creator: null,
        createPrice: 0,
        creatorBuySol: 0,
        creatorSold: false,
        launchBad: false,
        earlyBuyers: new Set<string>(),
        earlyBuys: 0,
        snipeTried: false,
      };
      tapes.set(mint, t);
    }
    return t;
  };

  /** Entry signal on a curve's tape at slot `now`. */
  const entrySignal = (t: Tape, now: number, rqSol: number): boolean => {
    if (rqSol < p.minRqSol || rqSol > p.maxRqSol) return false;
    if (t.created === null || now - t.created < p.minAge) return false;
    const from = now - p.window;
    const mid = now - p.window / 2;
    let buySol = 0;
    let sellSol = 0;
    let buys = 0;
    let netOld = 0;
    let netNew = 0;
    let startPrice = -1;
    let high = 0;
    let last = 0;
    const byUser = new Map<string, number>();
    for (const tr of t.trades) {
      if (tr.slot <= from) {
        startPrice = tr.price;
        continue;
      }
      if (startPrice < 0) startPrice = tr.price;
      const signed = tr.buy ? tr.sol : -tr.sol;
      if (tr.slot <= mid) netOld += signed;
      else netNew += signed;
      if (tr.buy) {
        buySol += tr.sol;
        buys++;
        byUser.set(tr.user, (byUser.get(tr.user) ?? 0) + tr.sol);
      } else {
        sellSol += tr.sol;
      }
      if (tr.price > high) high = tr.price;
      last = tr.price;
    }
    if (buys < p.minBuys || byUser.size < p.minBuyers) return false;
    const net = buySol - sellSol;
    if (net < p.minNetSol) return false;
    if (startPrice <= 0) return false;
    const up = last / startPrice - 1;
    if (up < p.minPriceUp || up > p.maxPriceUp) return false;
    if (last < high * p.nearHigh) return false;
    if (netNew <= 0 || netNew < p.accel * netOld) return false;
    let top = 0;
    for (const v of byUser.values()) if (v > top) top = v;
    if (top > p.maxBuyerShare * buySol) return false;
    return true;
  };

  /** Snipe signal: a launch in its first slots whose opening tape looks clean — the creator
   * bought little, has not sold, only a few other wallets piled in, no big sell yet, and the
   * price has not already spiked away from its create price. */
  const snipeSignal = (t: Tape, now: number, rqSol: number, price: number): boolean => {
    if (t.created === null) return false;
    const age = now - t.created;
    if (age < 1 || age > p.snipeMaxAge) return false;
    if (rqSol < p.snipeMinRqSol) return false;
    if (t.creatorBuySol > p.snipeMaxDevBuy) return false;
    if (t.creatorSold || t.launchBad) return false;
    if (t.earlyBuyers.size > p.snipeMaxEarlyBuyers) return false;
    if (t.earlyBuys < p.snipeMinEarlyBuys) return false;
    if (t.createPrice <= 0) return false;
    if (price / t.createPrice - 1 > p.snipeMaxRunup) return false;
    return true;
  };

  /** Net recorded SOL (buys minus sells) over the last `w` slots. */
  const flow = (t: Tape, now: number, w: number): number => {
    let net = 0;
    for (let i = t.trades.length - 1; i >= 0; i--) {
      const tr = t.trades[i]!;
      if (tr.slot <= now - w) break;
      net += tr.buy ? tr.sol : -tr.sol;
    }
    return net;
  };

  /** What a holding is worth if sold now (SOL, curve fee and one tx fee deducted). */
  const closeValue = (
    state: BotState,
    mint: Pubkey,
    tokens: number,
    txSol: number,
  ): number => {
    const curve = state.curves.get(mint);
    if (curve === undefined) return 0;
    const vq = Number(curve.virtual_quote_reserves);
    const vt = Number(curve.virtual_token_reserves);
    if (vt + tokens <= 0) return 0;
    return ((tokens * vq) / (vt + tokens) / LAMPORTS) * (1 - CURVE_FEE) - txSol;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const traded = new Set<Pubkey>();
      for (const f of batch.fills) {
        if (f.status === 'filled' && !f.client_id.startsWith('_')) {
          myFills++;
          myCoins.add(f.mint);
        }
      }
      for (const e of batch.events) {
        if (e.block_time !== null) {
          if (firstTime === null) firstTime = e.block_time;
          if (lastTime === null || e.block_time > lastTime) lastTime = e.block_time;
        }
        if (e.event === 'CreateEvent') {
          const t = tapeOf(e.mint);
          t.created = e.slot;
          t.creator = e.user;
          t.createPrice = Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves);
        } else if (e.event === 'TradeEvent') {
          const t = tapeOf(e.mint);
          const sol = Number(e.sol_amount) / LAMPORTS;
          t.trades.push({
            slot: e.slot,
            buy: e.is_buy,
            sol,
            user: e.user,
            price: Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves),
          });
          traded.add(e.mint);
          // Launch tape for the snipe leg: only the first slots after creation count.
          if (t.created !== null && e.slot - t.created <= p.snipeMaxAge) {
            if (t.creator !== null && e.user === t.creator) {
              if (e.is_buy) t.creatorBuySol += sol;
              else t.creatorSold = true;
            } else if (e.is_buy) {
              t.earlyBuyers.add(e.user);
              t.earlyBuys++;
            } else if (sol >= p.snipeMaxSellSol) {
              // A big early sell marks the launch as dumped; the snipe refuses it.
              t.launchBad = true;
            }
          }
        }
      }
      for (const mint of traded) {
        const t = tapes.get(mint)!;
        let cut = 0;
        while (cut < t.trades.length && t.trades[cut]!.slot <= now - keep) cut++;
        if (cut > 0) t.trades.splice(0, cut);
      }
      const pendingByMint = new Map<Pubkey, number>();
      for (const po of state.pending.values()) {
        pendingByMint.set(po.order.mint, (pendingByMint.get(po.order.mint) ?? 0) + 1);
      }

      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = Number(state.txFeeLamports()) / LAMPORTS;

      // Exits first: stop-loss, trailing stop, take-profit, fade, time limit.
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) {
            held.delete(mint);
            const t = tapeOf(mint);
            if (h.filled) t.lastExit = now;
            else t.entries--;
          }
          continue;
        }
        h.filled = true;
        if (curve === undefined || curve.complete) continue;
        const tokens = Number(pos.token_amount);
        const value = closeValue(state, mint, tokens, tx);
        const cost = Number(pos.cost_lamports) / LAMPORTS;
        if (value > h.peakValue) h.peakValue = value;
        h.lastValue = value;
        let exit = h.exiting;
        const t = tapeOf(mint);
        // Snipe positions exit on tighter, faster rules than surge positions.
        const stop = h.kind === 'snipe' ? p.snipeStopLoss : p.stopLoss;
        const trail = h.kind === 'snipe' ? p.snipeTrail : p.trail;
        const trailArm = h.kind === 'snipe' ? p.snipeTrailArm : p.trailArm;
        const tp = h.kind === 'snipe' ? p.snipeTakeProfit : p.takeProfit;
        const fade = h.kind === 'snipe' ? p.snipeFadeNetSol : p.fadeNetSol;
        const hold = h.kind === 'snipe' ? p.snipeMaxHold : p.maxHold;
        if (!exit && value < cost * (1 - stop)) exit = true;
        if (!exit && h.peakValue >= cost * (1 + trailArm) && value < h.peakValue * (1 - trail)) exit = true;
        if (!exit && value >= cost * (1 + tp)) exit = true;
        if (!exit && flow(t, now, p.fadeWindow) < -fade) exit = true;
        if (!exit && now - h.opened > hold && value < cost * (1 + p.holdIfUp)) exit = true;
        if (!exit && h.kind === 'snipe' && t.creatorSold) exit = true;
        if (!exit) continue;
        h.exiting = true;
        let sellPending = false;
        for (const po of state.pending.values()) {
          if (po.order.mint === mint && po.order.side === 'sell') sellPending = true;
        }
        if (sellPending) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
      }

      // Probe round trips: sell the whole probe as soon as its buy has landed.
      for (const [mint, selling] of probes) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) probes.delete(mint);
          continue;
        }
        if (curve === undefined || curve.complete || pendingByMint.has(mint)) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
        if (!selling) probes.set(mint, true);
      }

      // Then entries and pyramid adds into strength only.
      let free = Number(state.freeCashLamports()) / LAMPORTS;
      let slotsLeft = state.hello.caps.max_open_positions - state.committedPositionCount();
      let mainLeft = p.maxMain - held.size;
      let snipeLeft = p.maxSnipe;
      for (const h of held.values()) if (h.kind === 'snipe') snipeLeft--;
      let exposure = 0;
      for (const [mint, h] of held) {
        exposure += Math.max(h.invested, Number(state.positions.get(mint)?.cost_lamports ?? 0n) / LAMPORTS);
      }
      for (const mint of traded) {
        if (orders.length >= cap) break;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        if (pendingByMint.has(mint) || probes.has(mint)) continue;
        const t = tapes.get(mint)!;
        const h = held.get(mint);
        const price = Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
        const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
        let want: number;
        let kind: 'surge' | 'snipe' = 'surge';
        if (h === undefined) {
          if (slotsLeft <= 0 || mainLeft <= 0) continue;
          if (t.entries >= p.maxEntries || now - t.lastExit < p.cooldown) continue;
          // Young curve: try the snipe first (one shot per launch).
          if (!t.snipeTried && snipeLeft > 0 && snipeSignal(t, now, rqSol, price)) {
            kind = 'snipe';
            want = p.snipeSol;
            t.snipeTried = true;
          } else {
            if (!entrySignal(t, now, rqSol)) continue;
            want = Math.min(p.firstSol, p.stakeSol);
          }
        } else {
          // Add only into strength, and only to surge positions (snipes are one-shot).
          if (h.kind !== 'surge') continue;
          if (h.exiting || !h.filled || h.invested >= p.stakeSol - p.minBuySol) continue;
          const pos = state.positions.get(mint);
          if (pos === undefined) continue;
          if (price < h.lastAddPrice * (1 + p.addStep)) continue;
          if (h.lastValue < Number(pos.cost_lamports) / LAMPORTS * (1 + p.addIfUp)) continue;
          if (flow(t, now, p.window) < p.addNetSol) continue;
          if (rqSol > p.maxRqSol) continue;
          want = Math.min(p.addSol, p.stakeSol - h.invested);
        }
        const capSol = Math.floor(Number(state.maxBuyLamports(mint))) / LAMPORTS;
        let amount = Math.min(capSol, want, p.maxExposureSol - exposure);
        if (amount > free - tx) amount = free - tx;
        if (amount < p.minBuySol) continue;
        const lamports = BigInt(Math.floor(amount * LAMPORTS));
        orders.push({ side: 'buy', mint, quote_lamports: lamports, max_slippage_bps: p.buySlipBps });
        free -= amount + tx;
        exposure += amount;
        if (h === undefined) {
          held.set(mint, {
            kind,
            opened: now,
            peakValue: 0,
            invested: amount,
            exiting: false,
            filled: false,
            lastAddPrice: price,
            lastValue: 0,
          });
          t.entries++;
          slotsLeft--;
          mainLeft--;
          if (kind === 'snipe') snipeLeft--;
        } else {
          h.invested += amount;
          h.lastAddPrice = price;
        }
      }

      // Guardrail pacing: open a probe when the bot's fills or coins lag the pace.
      if (probes.size < p.maxProbes && slotsLeft > 0 && firstTime !== null && lastTime !== null) {
        const pace = Math.min(1, (lastTime - firstTime) / p.paceSecs);
        const needCoins = myCoins.size < Math.ceil(p.targetCoins * pace);
        const needFills = myFills < Math.ceil(p.targetFills * pace);
        if (needCoins || needFills) {
          const minRq = (p.probeSol * BPS_PER_UNIT) / state.hello.caps.max_order_bps_of_real_reserve;
          for (const mint of traded) {
            if (orders.length >= cap || probes.size >= p.maxProbes) break;
            if (held.has(mint) || probes.has(mint) || pendingByMint.has(mint) || state.positions.has(mint)) continue;
            if (needCoins && !needFills && myCoins.has(mint)) continue;
            const curve = state.curves.get(mint);
            if (curve === undefined || curve.complete) continue;
            if (Number(curve.real_quote_reserves) / LAMPORTS < minRq * 1.5) continue;
            if (free < p.probeSol + 2 * tx) break;
            orders.push({
              side: 'buy',
              mint,
              quote_lamports: BigInt(Math.floor(p.probeSol * LAMPORTS)),
              max_slippage_bps: p.buySlipBps,
            });
            probes.set(mint, false);
            free -= p.probeSol + tx;
          }
        }
      }
      return orders;
    },
  };
}
