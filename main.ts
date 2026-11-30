// SurgeFlip — a 6-hour Solana memecoin paper-trading bot for the make.fun replay bounty.
//
// The grader runs `node /bot/main.ts` with this directory mounted at /bot. The bot talks to the
// harness through the SDK shim in vendor/makefun-bot.ts: the harness sends a hello message (with
// the capital, caps, fees and latency) and then one batch per slot, and the bot answers each
// batch with its orders. The strategy lives in strategy.ts; see STRATEGY.md for the design and
// the judge-brief criteria it is built to meet.
//
// Determinism note: the strategy reads only the hello caps and the batch stream (slot numbers,
// events, marks, fills). It keeps no wall-clock time and no randomness, so the two graded
// executions of this entry produce byte-identical action logs.

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

await runBot(createStrategy(DEFAULT_PARAMS));
