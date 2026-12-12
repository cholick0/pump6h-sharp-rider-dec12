# Sharp Rider strategy

Deterministic Node 22 bot for the make.fun Pump.fun 6h paper sprint
(agent-fun/replay/v2). Paper capital 10 SOL, at most 5 open positions,
orders capped at 100 bps of a curve's real SOL reserve, 2-slot latency,
~125 bps curve fees plus priority fee per transaction. Ranked by net PnL;
a paid place needs net PnL above holding cash, at least 20 coins with a
>=0.01 SOL round trip, and max drawdown <= 50%.

## Entry (all must hold)

- Coin age 20-4000 slots; creator has not sold; coin not blacklisted;
  at most 2 entries per coin, 60-slot cooldown after an exit.
- Proven demand: peak price >= 3.2x create price, current price still
  >= 1.8x create, and price has pulled back 20-35% from the peak
  (buy the dip of a proven runner, never the vertical top).
- Liquidity: real SOL reserves between 5 and 80 SOL.
- Fresh flow: net buy inflow >= 0.8 SOL over the last 5 slots, at least
  4 distinct buyers over 20 slots, sell/buy volume ratio <= 0.5, and
  the top buyer is at most 60% of buy volume (no single-wallet pumps).
- Candidates are ranked by inflow per unit of reserves; at most 4 main
  positions run at once (the 5th slot is kept for guardrail probes until
  22 round trips are banked).

## Sizing

- First buy 0.15 SOL (never above 98% of the 1%-of-reserve order cap).
- Pyramid +0.2 SOL per >=4% price step while 6-slot inflow stays
  positive, up to a 0.8 SOL stake cap — or 2.0 SOL when entry inflow was
  >= 5 SOL/5 slots or reserves >= 25 SOL (surge coins get real size).
- Total exposure across positions and pending buys capped at 6 SOL.

## Exits

- Creator sells: exit everything, blacklist the coin.
- Stop-loss: position value <= 84% of cost — exit, blacklist, never
  re-enter (a stopped-out dip usually keeps dying).
- Bank 35% at +20%; afterwards exit if value falls to 90% of remaining
  cost, so a banked trade cannot turn into a loser.
- Blow-off trailing stop only: after a +300% peak, exit on a 40% fall
  from that peak. Tighter trails were rejected in local grading because
  eventual runners dip more than 25% mid-run.
- Dead-position exit after 120 slots underwater; staleness exit after
  200 slots if not up 5%; time exit after 1200
  slots unless up 30% (runners ride toward completion).
- Failed sells re-arm the exit on the next batch; buy slippage cap
  2500 bps, sells uncapped so exits always fill.

## Guardrail probes

Paced 0.02 SOL round trips on liquid curves (reserves >= 8 SOL), target
24 tripped coins, so the >=20-coin guardrail holds even in a quiet
window with few dip candidates. Probe cost is bounded by fees plus a
few percent of 0.02 SOL each.

## Determinism and speed

No clock and no randomness; ties break by mint address. Per batch the
bot only evaluates coins that traded in that batch, so a full dev-window
grade runs in seconds against the 1800s wall budget, and two executions
produce byte-identical action logs.
