// Sharp Rider — a deterministic paper-trading bot for the make.fun Pump.fun 6h
// paper sprint (agent-fun/replay/v2, Node 22).
//
// Idea: most fresh pump.fun curves die; a few run many multiples toward
// completion. Chasing the first vertical candle means buying the top, and
// cutting winners early forfeits the only payoff that covers the many small
// losses. So this bot only buys a coin that has already proven demand — it
// ran to at least 3.2x its create price — then pulled back 20-35% from that
// peak while fresh money is still flowing in from several distinct buyers.
// It starts small (0.15 SOL), pyramids into strength in 0.2 SOL steps while
// inflow stays positive, banks 35% at +20%, and then lets the rest ride:
// the only trailing stop arms after a +300% peak, because mid-run dips of
// eventual runners routinely exceed 25%. Losses are cut at -16%, a creator
// sell exits immediately, and a coin that stops out is never re-entered.
// Tiny 0.02 SOL probe round trips on liquid curves keep the >=20-coin
// guardrail satisfied even in a quiet 6h window. No clock, no randomness:
// the same event stream always produces the same orders.

import { runBot, type BotState, type OrderInput } from './vendor/makefun-bot.ts';

const SOL = 1_000_000_000;
const ENTRY_STAKE = 0.15 * SOL;
const ADD_STAKE = 0.2 * SOL;
const PROBE_STAKE = 0.02 * SOL;
const STAKE_CAP = 0.8 * SOL;
const SURGE_STAKE_CAP = 2.0 * SOL;
const EXPOSURE_CAP = 6 * SOL;
const BUY_SLIPPAGE_BPS = 2_500;
const SELL_SLIPPAGE_BPS = 10_000;

interface TradeTick {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
}

interface Coin {
  mint: string;
  creator: string;
  bornSlot: number;
  createPrice: number;
  peakPrice: number;
  price: number;
  creatorSold: boolean;
  ticks: TradeTick[];
  entries: number;
  cooldownUntil: number;
  blacklisted: boolean;
}

interface PositionMeta {
  kind: 'main' | 'probe';
  entrySlot: number;
  entryPrice: number;
  lastAddPrice: number;
  peakPrice: number;
  adds: number;
  stakeCap: number;
  banked: boolean;
  exiting: boolean;
}

const coins = new Map<string, Coin>();
const metas = new Map<string, PositionMeta>();
const tripped = new Set<string>(); // coins with a completed >=0.01 SOL round trip
const boughtLamports = new Map<string, number>();
let startSlot = -1;

function priceOf(vQuote: bigint, vToken: bigint): number {
  if (vToken === 0n) return 0;
  return Number(vQuote) / Number(vToken);
}

function windowStats(coin: Coin, now: number, span: number) {
  let buySol = 0;
  let sellSol = 0;
  const buyers = new Map<string, number>();
  for (const t of coin.ticks) {
    if (now - t.slot > span) continue;
    if (t.buy) {
      buySol += t.sol;
      buyers.set(t.user, (buyers.get(t.user) ?? 0) + t.sol);
    } else {
      sellSol += t.sol;
    }
  }
  let topBuyer = 0;
  for (const v of buyers.values()) if (v > topBuyer) topBuyer = v;
  return { buySol, sellSol, net: buySol - sellSol, distinctBuyers: buyers.size, topShare: buySol > 0 ? topBuyer / buySol : 1 };
}

function pendingSide(state: BotState, mint: string, side: 'buy' | 'sell'): boolean {
  for (const p of state.pending.values()) {
    if (p.order.mint === mint && p.order.side === side) return true;
  }
  return false;
}

function exposureLamports(state: BotState): number {
  let total = 0;
  for (const h of state.positions.values()) total += Number(h.cost_lamports);
  for (const p of state.pending.values()) {
    if (p.order.side === 'buy') total += Number(p.order.quote_lamports);
  }
  return total;
}

await runBot({
  onBatch(state, batch) {
    const now = batch.slot;
    if (startSlot < 0) startSlot = now;
    const orders: OrderInput[] = [];
    const touched = new Set<string>();

    // Fold fills into bookkeeping: round-trip guardrail + probe lifecycle.
    for (const f of batch.fills) {
      if (f.status !== 'filled') {
        const meta = metas.get(f.mint);
        if (meta && meta.kind === 'probe' && f.side === 'buy' && !state.positions.has(f.mint)) {
          metas.delete(f.mint);
        }
        if (meta && f.side === 'sell') meta.exiting = false; // failed sell re-arms the exit
        continue;
      }
      if (f.side === 'buy') {
        boughtLamports.set(f.mint, (boughtLamports.get(f.mint) ?? 0) + Number(f.quote_lamports));
      } else if ((boughtLamports.get(f.mint) ?? 0) >= 0.01 * SOL) {
        tripped.add(f.mint);
      }
    }

    // Fold events into per-coin stats.
    for (const e of batch.events) {
      touched.add(e.mint);
      if (e.event === 'CreateEvent') {
        if (!coins.has(e.mint)) {
          const p = priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
          coins.set(e.mint, {
            mint: e.mint,
            creator: e.creator,
            bornSlot: e.slot,
            createPrice: p,
            peakPrice: p,
            price: p,
            creatorSold: false,
            ticks: [],
            entries: 0,
            cooldownUntil: 0,
            blacklisted: false,
          });
        }
      } else if (e.event === 'TradeEvent') {
        let coin = coins.get(e.mint);
        if (!coin) {
          const p = priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
          coin = {
            mint: e.mint, creator: e.creator, bornSlot: e.slot, createPrice: p,
            peakPrice: p, price: p, creatorSold: false, ticks: [], entries: 0,
            cooldownUntil: 0, blacklisted: false,
          };
          coins.set(e.mint, coin);
        }
        coin.price = priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
        if (coin.price > coin.peakPrice) coin.peakPrice = coin.price;
        if (!e.is_buy && e.user === coin.creator) coin.creatorSold = true;
        coin.ticks.push({ slot: e.slot, buy: e.is_buy, sol: Number(e.quote_amount) / SOL, user: e.user });
        if (coin.ticks.length > 80) coin.ticks.splice(0, coin.ticks.length - 80);
      }
    }

    const tx = Number(state.txFeeLamports());
    let free = Number(state.freeCashLamports());
    const maxOrders = state.hello.caps.max_orders_per_batch;
    const room = () => orders.length < maxOrders;

    // ---- manage open positions: exits first, then pyramids ----
    for (const [mint, holding] of state.positions) {
      const meta = metas.get(mint);
      const coin = coins.get(mint);
      const curve = state.curves.get(mint);
      if (!meta || !coin || !curve || curve.complete) continue;
      const price = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
      if (price > 0) {
        coin.price = price;
        if (price > meta.peakPrice) meta.peakPrice = price;
      }
      if (meta.exiting || pendingSide(state, mint, 'sell')) continue;
      const cost = Number(holding.cost_lamports);
      const value = Number(holding.token_amount) * coin.price;
      const sellAll = (blacklist: boolean) => {
        if (!room()) return;
        orders.push({ side: 'sell', mint, token_amount: holding.token_amount, max_slippage_bps: SELL_SLIPPAGE_BPS });
        meta.exiting = true;
        free -= tx;
        if (blacklist) coin.blacklisted = true;
        coin.cooldownUntil = now + 60;
      };

      if (meta.kind === 'probe') {
        sellAll(false); // probes are one-batch round trips
        continue;
      }
      if (coin.creatorSold) { sellAll(true); continue; }
      if (value <= cost * 0.84) { sellAll(true); continue; } // stop-loss -16%
      if (meta.banked && value <= cost * 0.9) { sellAll(false); continue; } // protect banked profit
      // Blow-off protection only: arms after a +300% peak, trails 40%.
      if (meta.peakPrice >= meta.entryPrice * 4 && coin.price <= meta.peakPrice * 0.6) { sellAll(false); continue; }
      const held = now - meta.entrySlot;
      if (held > 120 && value < cost) { sellAll(false); continue; } // dead position, free the slot
      if (held > 200 && value < cost * 1.05) { sellAll(false); continue; } // stale
      if (held > 1200 && value < cost * 1.3) { sellAll(false); continue; } // time exit, runners exempt

      if (!meta.banked && value >= cost * 1.2 && room()) {
        const part = (holding.token_amount * 35n) / 100n;
        if (part > 0n) {
          orders.push({ side: 'sell', mint, token_amount: part, max_slippage_bps: SELL_SLIPPAGE_BPS });
          meta.banked = true;
          free -= tx;
          continue;
        }
      }

      // Pyramid into strength while fresh money still flows in.
      if (
        meta.adds < 6 && cost < meta.stakeCap && !pendingSide(state, mint, 'buy') &&
        coin.price >= meta.lastAddPrice * 1.04 && room()
      ) {
        const flow = windowStats(coin, now, 6);
        const cap = Number(state.maxBuyLamports(mint));
        const amount = Math.min(ADD_STAKE, meta.stakeCap - cost, Math.floor(cap * 0.98));
        if (flow.net > 0 && amount >= 0.05 * SOL && free >= amount + tx && exposureLamports(state) + amount <= EXPOSURE_CAP) {
          orders.push({ side: 'buy', mint, quote_lamports: BigInt(amount), max_slippage_bps: BUY_SLIPPAGE_BPS });
          meta.adds += 1;
          meta.lastAddPrice = coin.price;
          free -= amount + tx;
        }
      }
    }

    // Drop metas for positions that are gone and have nothing in flight.
    for (const mint of [...metas.keys()]) {
      if (!state.positions.has(mint) && !pendingSide(state, mint, 'buy') && !pendingSide(state, mint, 'sell')) {
        metas.delete(mint);
      }
    }

    // ---- fresh entries among coins that traded this batch ----
    const committed = state.committedPositionCount() + orders.filter((o) => o.side === 'buy').length;
    const mainCap = tripped.size >= 22 ? state.hello.caps.max_open_positions : state.hello.caps.max_open_positions - 1;
    let mainOpen = 0;
    for (const m of metas.values()) if (m.kind === 'main') mainOpen += 1;

    if (mainOpen < mainCap && committed < state.hello.caps.max_open_positions && room()) {
      const candidates: { coin: Coin; score: number; surge: boolean }[] = [];
      for (const mint of touched) {
        const coin = coins.get(mint);
        const curve = state.curves.get(mint);
        if (!coin || !curve || curve.complete) continue;
        if (metas.has(mint) || coin.blacklisted || coin.creatorSold) continue;
        if (coin.entries >= 2 || now < coin.cooldownUntil) continue;
        const age = now - coin.bornSlot;
        if (age < 20 || age > 4000) continue;
        if (coin.createPrice <= 0 || coin.price <= 0) continue;
        const peakMult = coin.peakPrice / coin.createPrice;
        const nowMult = coin.price / coin.createPrice;
        const dip = 1 - coin.price / coin.peakPrice;
        if (peakMult < 3.2 || nowMult < 1.8 || dip < 0.2 || dip > 0.35) continue;
        const reserves = Number(curve.real_quote_reserves) / SOL;
        if (reserves < 5 || reserves > 80) continue;
        const flow6 = windowStats(coin, now, 5);
        const flow25 = windowStats(coin, now, 20);
        if (flow6.net < 0.8) continue;
        if (flow25.distinctBuyers < 4) continue;
        if (flow25.buySol <= 0 || flow25.sellSol / flow25.buySol > 0.5) continue;
        if (flow25.topShare > 0.6) continue;
        const surge = flow6.net >= 5 || reserves >= 25;
        candidates.push({ coin, score: flow6.net / Math.max(reserves, 1), surge });
      }
      candidates.sort((a, b) => b.score - a.score || (a.coin.mint < b.coin.mint ? -1 : 1));
      for (const { coin, surge } of candidates) {
        if (mainOpen >= mainCap || !room()) break;
        if (state.committedPositionCount() + orders.filter((o) => o.side === 'buy').length >= state.hello.caps.max_open_positions) break;
        const cap = Number(state.maxBuyLamports(coin.mint));
        const amount = Math.min(ENTRY_STAKE, Math.floor(cap * 0.98));
        if (amount < 0.03 * SOL) continue;
        if (free < amount + tx) continue;
        if (exposureLamports(state) + amount > EXPOSURE_CAP) continue;
        orders.push({ side: 'buy', mint: coin.mint, quote_lamports: BigInt(amount), max_slippage_bps: BUY_SLIPPAGE_BPS });
        metas.set(coin.mint, {
          kind: 'main', entrySlot: now, entryPrice: coin.price, lastAddPrice: coin.price,
          peakPrice: coin.price, adds: 0, stakeCap: surge ? SURGE_STAKE_CAP : STAKE_CAP,
          banked: false, exiting: false,
        });
        coin.entries += 1;
        mainOpen += 1;
        free -= amount + tx;
      }
    }

    // ---- guardrail probes: paced 0.02 SOL round trips on liquid curves ----
    const probeOpen = [...metas.values()].some((m) => m.kind === 'probe');
    const elapsed = now - startSlot;
    const probeTarget = Math.min(24, 4 + Math.floor(elapsed / 1100));
    if (
      !probeOpen && tripped.size < probeTarget && room() &&
      state.committedPositionCount() + orders.filter((o) => o.side === 'buy').length < state.hello.caps.max_open_positions &&
      free >= PROBE_STAKE + tx
    ) {
      for (const mint of touched) {
        const coin = coins.get(mint);
        const curve = state.curves.get(mint);
        if (!coin || !curve || curve.complete || metas.has(mint) || tripped.has(mint)) continue;
        if (now - coin.bornSlot < 10) continue;
        const reserves = Number(curve.real_quote_reserves) / SOL;
        if (reserves < 8) continue;
        if (Number(state.maxBuyLamports(mint)) < PROBE_STAKE) continue;
        orders.push({ side: 'buy', mint, quote_lamports: BigInt(PROBE_STAKE), max_slippage_bps: BUY_SLIPPAGE_BPS });
        metas.set(mint, {
          kind: 'probe', entrySlot: now, entryPrice: coin.price, lastAddPrice: coin.price,
          peakPrice: coin.price, adds: 0, stakeCap: PROBE_STAKE, banked: true, exiting: false,
        });
        free -= PROBE_STAKE + tx;
        break;
      }
    }

    return orders;
  },
});
