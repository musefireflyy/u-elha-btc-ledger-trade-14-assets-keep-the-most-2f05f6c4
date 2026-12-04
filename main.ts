// BTC Ledger bot: drawdown-aware EMA trend follower with market-breadth confirmation.
//
// Strategy (see STRATEGY.md): per asset, EMA(6) vs EMA(24) on the BTC-quoted close.
// Buys only when the fast EMA sits 0.8% above the slow EMA for 2 straight candles
// AND at least 2 of the 3 assets show the same uptrend (breadth filter: the three
// assets move together against BTC, so a lone-asset wiggle is noise). Exits on a
// trend reversal, an 8% trailing stop, a 3% hard stop, or a 3% portfolio drawdown
// guard that flats out and cools off. One position per asset, ~34% of holdings.
//
// The protocol (agent-fun/btc-ledger/v1), one JSON object per line each way:
//   - In: {"asset":"ETH","t":<close ms>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}
//     Prices are decimal integer strings in pBTC per whole unit; volume is "0".
//     One line per asset per 15-minute step, in the order ETH, SOL, RAY.
//   - Out: {"action":"hold"} | {"action":"buy","pct":N} | {"action":"sell","pct":N}
//     (N a whole number 20 to 100). Anything else counts as a hold.
//   - Read lines until end of input, then exit. Deterministic: no randomness,
//     no time, no network; the same candles always give the same decisions.
//
// Laid out like an entrant's repository: the grader runs `node /bot/main.ts` with
// this directory mounted at /bot. One file, no import, erasable TypeScript
// (node 22 runs it as it is). Lines are split on "\n" alone, never on a lone "\r";
// every line read is answered, an empty one or one it cannot read with a hold.

const STEP_MS = 15 * 60_000;

// ---- Own ledger: mirrors the engine so sizing uses the same numbers it will. ----
// Prices are pBTC per whole unit (floats: exact to a fraction of a pBTC at these
// magnitudes); quantities are in 10^-12 units. Fills happen at the open of the
// asset's next candle, with the 0.3% fee taken from the quantity bought / the
// proceeds of a sale. A pending order settles when the asset's next line arrives
// with t exactly one step later; otherwise it was rejected (no candle) and drops.

const START_PBTC = 1_000_000_000_000;
const FEE_NUM = 9970;
const FEE_DEN = 10000;

interface Pending {
  side: 'buy' | 'sell';
  spend: number; // buy: pBTC spent at the fill; sell: quantity (1e-12 units) sold
  t: number;
}

let balance = START_PBTC; // pBTC
const positions = new Map<string, number>(); // asset -> qty in 1e-12 units
const latestClose = new Map<string, number>(); // asset -> pBTC per whole unit
const pending = new Map<string, Pending>();
let peakEquity = START_PBTC;

function equity(): number {
  let e = balance;
  for (const [asset, qty] of positions) {
    const c = latestClose.get(asset);
    if (c !== undefined) e += (qty * c) / 1e12;
  }
  return e;
}

/** BTC still free to spend: the balance less the spend of buys waiting to fill. */
function cashFree(): number {
  let reserved = 0;
  for (const p of pending.values()) if (p.side === 'buy') reserved += p.spend;
  return balance - reserved;
}

/** Settle this asset's pending order against the line just received (its open is the fill price). */
function settle(asset: string, line: { t: number; open: number }): void {
  const p = pending.get(asset);
  if (p === undefined) return;
  pending.delete(asset);
  if (line.t !== p.t + STEP_MS) return; // rejected: no candle at the next step
  if (p.side === 'buy') {
    const qty = Math.floor((Math.floor((p.spend * FEE_NUM) / FEE_DEN) * 1e12) / line.open);
    if (qty > 0) {
      balance -= p.spend;
      positions.set(asset, (positions.get(asset) ?? 0) + qty);
      const v = views.get(asset);
      if (v !== undefined) {
        v.entry = line.open;
        v.peak = line.open;
      }
    }
  } else {
    const proceeds = Math.floor((Math.floor((p.spend * line.open) / 1e12) * FEE_NUM) / FEE_DEN);
    balance += proceeds;
    positions.set(asset, (positions.get(asset) ?? 0) - p.spend);
  }
}

/**
 * Every line of stdin, split on "\n" alone and decoded as UTF-8: a "\r" stays inside its line (the replay never sends
 * one), an empty line is a line, and a last line with no newline is yielded too. Each is answered before the next is
 * read on.
 */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

// ---- Signals: EMA trend + breadth + guards (parameters chosen on the practice
// window and stress-tested on synthetic downtrend / chop / crash / whipsaw
// windows; see STRATEGY.md). ----
const FAST_SPAN = 6; // 1.5 h
const SLOW_SPAN = 24; // 6 h
const ENTRY_THR = 0.008; // fast EMA must sit 0.8% above slow EMA to enter
const CONFIRM_STEPS = 2; // ...for 2 straight candles
const BREADTH_MIN = 2; // ...with at least 2 of the 3 assets trending up
const EXIT_THR = 0.003; // sell when fast EMA falls 0.3% below slow EMA
const TRAIL_PCT = 0.08; // 8% trailing stop from the position's peak close
const STOP_PCT = 0.03; // 3% hard stop below the fill price
const DD_GUARD_PCT = 0.03; // 3% portfolio drawdown from peak: flat out
const COOLDOWN_STEPS = 16; // ...and take no new entries for 4 h after
const SIZE_PCT = 34; // target size per asset, percent of total holdings
const WARMUP = 40; // candles before the EMAs are trusted (10 h)
const NO_BUY_AFTER_STEP = 280; // no new entries in the last 2 h (fills would not land)

const ALPHA_FAST = 2 / (FAST_SPAN + 1);
const ALPHA_SLOW = 2 / (SLOW_SPAN + 1);

/** One asset's signal state. */
interface AssetView {
  emaFast: number;
  emaSlow: number;
  prevFast: number;
  entry: number; // fill price of the open position (pBTC), 0 when flat
  peak: number; // highest close since the position opened (pBTC)
  candles: number;
  confirm: number; // consecutive candles with the entry spread
}

const views = new Map<string, AssetView>();
let firstT: number | null = null;
let guardUntilStep = -1;

function decide(line: string): { action: string; pct?: number } {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return { action: 'hold' };
  }
  if (c === null || typeof c !== 'object') return { action: 'hold' };
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return { action: 'hold' };
  }
  const closeNum = Number(close);
  const openNum = Number(open);
  if (firstT === null) firstT = t as number;
  const step = Math.round(((t as number) - firstT) / STEP_MS);

  settle(asset, { t: t as number, open: openNum });
  latestClose.set(asset, closeNum);
  let v = views.get(asset);
  if (v === undefined) {
    views.set(asset, (v = { emaFast: closeNum, emaSlow: closeNum, prevFast: closeNum, entry: 0, peak: closeNum, candles: 0, confirm: 0 }));
  }
  v.candles += 1;
  v.prevFast = v.emaFast;
  v.emaFast += ALPHA_FAST * (closeNum - v.emaFast);
  v.emaSlow += ALPHA_SLOW * (closeNum - v.emaSlow);
  if (closeNum > v.peak) v.peak = closeNum;
  const spread = v.emaFast / v.emaSlow - 1;
  v.confirm = spread > ENTRY_THR ? v.confirm + 1 : 0;

  const e = equity();
  if (e > peakEquity) peakEquity = e;
  const held = (positions.get(asset) ?? 0) > 0;

  // Portfolio drawdown guard: flat out and cool off. It only triggers while a
  // position is held (a flat portfolio cannot fall, so without this the guard
  // would re-trigger forever after the first event and lock the bot out).
  const anyHeld = [...positions.values()].some((q) => q > 0);
  if (anyHeld && e < peakEquity * (1 - DD_GUARD_PCT) && guardUntilStep < 0) guardUntilStep = step + COOLDOWN_STEPS;
  if (guardUntilStep >= 0 && step >= guardUntilStep) guardUntilStep = -1;
  if (guardUntilStep >= 0) {
    if (held && !pending.has(asset)) {
      pending.set(asset, { side: 'sell', spend: positions.get(asset) ?? 0, t: t as number });
      return { action: 'sell', pct: 100 };
    }
    return { action: 'hold' };
  }

  if (held) {
    const stopHit = closeNum < v.entry * (1 - STOP_PCT);
    const trailHit = closeNum < v.peak * (1 - TRAIL_PCT);
    const trendDown = spread < -EXIT_THR;
    if ((stopHit || trailHit || trendDown) && !pending.has(asset)) {
      pending.set(asset, { side: 'sell', spend: positions.get(asset) ?? 0, t: t as number });
      return { action: 'sell', pct: 100 };
    }
    return { action: 'hold' };
  }

  // Flat: enter only on a confirmed, market-wide uptrend.
  if (v.candles < WARMUP || step > NO_BUY_AFTER_STEP) return { action: 'hold' };
  const breadth = [...views.values()].filter((x) => x.emaFast / x.emaSlow - 1 > ENTRY_THR).length;
  if (v.confirm >= CONFIRM_STEPS && spread > ENTRY_THR && v.emaFast > v.prevFast && breadth >= BREADTH_MIN && !pending.has(asset)) {
    const want = (e * SIZE_PCT) / 100;
    const cash = cashFree();
    let pct = SIZE_PCT;
    if (want > cash) pct = Math.floor((cash * 100) / e);
    if (pct < 20) return { action: 'hold' };
    pending.set(asset, { side: 'buy', spend: (e * pct) / 100, t: t as number });
    return { action: 'buy', pct };
  }
  return { action: 'hold' };
}

for await (const line of stdinLines()) {
  // Wait for the pipe to take the answer before reading on: one line out per line in, in lockstep.
  const out = JSON.stringify(decide(line));
  if (!process.stdout.write(`${out}\n`)) await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
}
