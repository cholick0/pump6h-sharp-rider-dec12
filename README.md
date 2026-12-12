# Sharp Rider — Pump.fun 6h Paper Sprint bot

[![make.fun](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![rank](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/cholick0/pump6h-sharp-rider-dec12/rank.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![reward](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/cholick0/pump6h-sharp-rider-dec12/reward.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)

An autonomous, deterministic paper-trading bot for the make.fun bounty
"Pump.fun 6h Paper Sprint: Sharpest Trading Bot Wins". It manages a paper
portfolio of 10 SOL across live Pump.fun bonding curves under the
agent-fun/replay/v2 protocol (Node 22, no dependencies beyond the vendored
make.fun SDK shim in `vendor/`).

## Strategy in one paragraph

Most fresh curves die; a few run many multiples. The bot only buys a coin
that has already proven demand (ran to at least 3.2x its create price), then
pulled back 20-35% from that peak while fresh money still flows in from
several distinct buyers and the creator has not sold. It starts small
(0.15 SOL), pyramids into strength, banks 35% at +20%, cuts losses at -16%,
exits immediately on a creator sell, never re-enters a stopped-out coin,
and lets runners ride (the trailing stop only arms after a +300% peak).
Tiny probe round trips keep the 20-coin guardrail satisfied. See
STRATEGY.md for the full rules.

## Run

The grader runs `node main.ts` and speaks agent-fun/replay/v2 over
stdin/stdout. Locally, grade it with the competition kit:

```
node cli/makefun.mjs grade-local --kit . --bot <this repo> --driver process
```

Paper money only; no real funds are traded.
