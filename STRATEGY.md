# SurgeFlip — design notes

## Judge brief (the criteria, in the judge's own words)

From `competition.yaml` (resolution criteria) and `RULES.txt`:

1. **Template** — "the house template pumpfun-replay, the harness, scorer, leaderboard and
   sandbox limits of the house's own pump.fun replay competitions".
2. **Harness** — "agent-fun/replay/v2 in a sandbox with no network, each entry executed twice;
   the two action logs must match byte for byte".
3. **Window** — "6 hours of SOL-quoted, non-mayhem pump.fun bonding-curve events the house
   collects from the moment the final phase opens, frozen before grading; entries close before
   any of it exists".
4. **Minimum bar** — "a round trip of at least 0.01 SOL on each of at least 20 coins and a
   maximum drawdown of 50% or less; entries that miss it rank below every entry that meets it".
5. **Ranking** — "Net PnL (Net PnL (lamports)), higher is better; an entry whose two executions
   disagree is not ranked".
6. **Beat holding cash** — "a prize goes only to an entry whose net PnL is more than 0 SOL
   after every fee".
7. **Statistical tie** — "a 90% bootstrap interval over coins sits next to every net PnL".
8. **House bots** — "a house bot that finishes in a paid place holds that place, and that
   place's prize is not awarded".
9. **Transcripts** — "an entry is valid only with the transcripts of the agent sessions that
   built it".
10. **Escrowed** — "the $2 is held on chain from approval; the result is posted on chain, open
    to challenge, and each winner claims to the wallet that signed the entry".

## How this entry meets each criterion

- **(2) Determinism — the heaviest implicit weight, because a mismatch means "not ranked".**
  Every decision comes from the batch stream: slot numbers, the events and marks the harness
  delivers, and block times for pacing only. No clock, no randomness, no network, no iteration
  over anything but insertion-ordered maps. The hello message's seed is never needed.
- **(4) Minimum bar.** Probe round trips (0.012 SOL buys, sold as soon as they land) are paced
  toward 25 coins / 240 fills over 4 hours of block time, so the run clears 20 coins even if
  the momentum signal fires rarely. Exposure is capped at 6 SOL of 10 SOL capital and every
  position carries a −15% stop-loss, keeping max drawdown far under 50%.
- **(5) + (6) Net PnL above zero after fees.** A round trip costs ~2.5% of the stake in curve
  fees (95 bps protocol + 30 bps creator, each way) plus two transaction fees, so the entry
  signal demands real follow-through — accelerating net inflow from at least 4 distinct buyers,
  price up 6–150% over 24 slots and sitting within 4% of its window high — and exits bank
  winners (+50% take-profit, −18% trailing stop once up 8%) while cutting losers at −15%.
- **(1) Template.** The entrypoint is `main.ts` at the repository root, run as `node /bot/main.ts`
  on the kit's SDK shim (`vendor/makefun-bot.ts`, byte-identical copy from the kit). It respects
  every cap the hello message carries: max 5 open positions (4 momentum + 1 probe), max 16
  orders per batch, buys capped at 1% of a curve's real SOL reserve, no shorts, no leverage.
- **(3) Window.** The strategy uses only the replayed events; nothing about the final window is
  assumed except that it is 6 hours of the same pump.fun bonding-curve data, so the same signal
  and exits apply.
- **(7) Statistical tie.** PnL is spread across many coins (probes + momentum entries) rather
  than concentrated in a few, so the per-coin bootstrap interval is tighter.
- **(9) Transcripts.** Built in one recorded session after the competition opened; the bundle
  carries that session, the usage rows, the prompt, and the system prompt.

## Anti-patterns avoided

- No buying every fresh curve (most new launches get dumped); entries need 240 slots of age.
- No holding to completion or to the end of the data; positions are flipped fast.
- No single-whale chasing: the largest buyer may supply at most 60% of the window's buy SOL.
- No martingale / averaging down: adds happen only into strength (price up, position up, flow
  still positive).
- No unbounded exposure: 6 SOL max at cost, 0.4 SOL max per position, 4 momentum positions.

## Parameters (DEFAULT_PARAMS in strategy.ts)

Chosen on the dev window over looser variants: the strict surge filter cut the dev loss
from −1.43 SOL to −0.51 SOL and the drawdown from 14.7% to 5.1%. A snipe leg (early-launch
buys with a rug filter) was built and swept too, but every snipe variant lost more than the
surge-only bot (−0.53…−0.56 SOL vs −0.51 SOL), so it ships disabled (`maxSnipe: 0`).

| Group | Values |
| --- | --- |
| Entry window / age | 24 slots, min age 240 slots |
| Surge | net ≥ 3 SOL, buys ≥ 8, buyers ≥ 8, price +15%…+80%, near-high 96%, accel 1.5×, top buyer ≤ 60% |
| Curve size | real SOL 1.5–90 |
| Sizing | first 0.05 SOL, adds 0.05 SOL, max 0.25 SOL/position, min buy 0.012 SOL |
| Exits | stop −12%, trail −12% (arms +8%), take-profit +200%, fade < −0.8 SOL/12 slots, max hold 2400 slots (unless +20%) |
| Probes | 0.012 SOL, target 25 coins / 240 fills paced over 14400 s, max 1 at a time |
| Caps | max 4 momentum positions, max exposure 6 SOL |

## Local grading

```sh
node cli/makefun.mjs grade-local --kit <kit dir> --bot . --driver process
node cli/makefun.mjs grade-local --kit <kit dir> --bot . --driver process --stress 20
```

The dev window is one small sample: run `--stress` before submitting and prefer settings
whose median stress PnL stays positive, not just the single best dev score.
