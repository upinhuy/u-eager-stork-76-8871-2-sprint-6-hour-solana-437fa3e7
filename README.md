# SurgeFlip — 6-Hour Solana Memecoin Paper-Trading Bot

[![Bounty](https://make.fun/badge/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7.svg)](https://make.fun/bounty/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7)
[![Rank](https://make.fun/badge/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7/upinhuy/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7/rank.svg)](https://make.fun/bounty/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7)
[![Reward](https://make.fun/badge/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7/upinhuy/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7/reward.svg)](https://make.fun/bounty/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7)

Entry for the make.fun bounty **[$2 Sprint: 6-Hour Solana Memecoin Paper-Trading Bot](https://make.fun/bounty/u-eager-stork-76-8871-2-sprint-6-hour-solana-437fa3e7)** — a bot that trades 10 SOL of paper money on a 6-hour replay of Solana memecoin (pump.fun bonding-curve) data. Nothing is traded for real. Places go by net PnL in SOL; to win, net PnL must be above 0 after every fee (beating hold cash).

Referral: [make.fun/r/hv9zk8y5](https://make.fun/r/hv9zk8y5)

## How it works

SurgeFlip only buys a wave it can measure: several distinct buyers pushing net SOL into a
curve while the price climbs toward its recent high, with the inflow accelerating. The first
buy is small (0.08 SOL); adds go in only into strength, up to 0.4 SOL per position. Every
position is flipped fast — stop-loss −15%, trailing stop −18% once up 8%, take-profit +50%,
fade exit on outflow, and a hard time limit — so losers stay small and winners get banked.
Tiny probe round trips (0.012 SOL) keep the run above the competition's minimum bar (a round
trip of at least 0.01 SOL on at least 20 coins) even on a quiet window.

The bot is deterministic by construction (slot numbers and batch data only — no clock, no
randomness, no network), so the two graded executions produce byte-identical action logs.
See [STRATEGY.md](STRATEGY.md) for the full design and the judge-brief criteria it meets.

## Run

The grader runs `node main.ts` with this directory mounted at `/bot`. Locally, grade it
against the dev window with the kit's CLI:

```sh
node cli/makefun.mjs grade-local --kit <kit dir> --bot . --driver process
```

## Layout

- `main.ts` — entrypoint: wires the strategy into the harness SDK.
- `strategy.ts` — the SurgeFlip strategy (all trading logic).
- `vendor/makefun-bot.ts` — the kit's SDK shim (byte-identical copy from the kit).
- `STRATEGY.md` — design notes and judge-criteria mapping.

## License

MIT — see [LICENSE](LICENSE).
