// BTC Ledger bot for the agent-fun/btc-ledger/v1 harness (make.fun competition
// u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4).
//
// The market: 15-minute candles for ETH, SOL and RAY quoted in BTC, one JSON line
// per candle on stdin, one decision line per candle on stdout. The bot starts with
// 1.0 BTC of paper money; every filled trade pays 0.3%; every order is 20-100% of
// total holdings; orders fill at the next candle's open. The score is the final BTC
// times one minus the worst drawdown, so keeping BTC matters twice: once in the
// final balance and once in the drawdown multiplier. A bot that never trades keeps
// exactly 1 BTC but takes no prize, so at least one filled trade is required.
//
// Strategy in one paragraph: capital preservation first. The bot only buys an asset
// quoted in BTC when its trend is confirmed (fast EMA above slow EMA, price above
// the slow EMA, short and long momentum both positive enough to clear the 0.6%
// round-trip fee hurdle with room to spare), only among the strongest assets, with
// position sizes that scale with signal strength. It exits on trend break, trailing
// stop, hard stop, take-profit or time stop, and a global drawdown brake flattens
// everything and sits out a cool-off when equity falls too far from its peak.
// Hold is the default answer: with a 0.3% fee per trade, churn is the enemy.
//
// The bot mirrors the ledger with exact BigInt arithmetic (balances, quantities,
// fills at the next open) so its view of holdings and equity matches the replay;
// fills for an asset are applied when that asset's next line arrives, the first
// moment its fill price (that candle's open) is known. Everything is deterministic:
// no randomness, no clock, no network. One file, no imports, erasable TypeScript.

const STEP_MS = 15 * 60_000;
const PBTC = 10n ** 12n;
const QTY_PER_UNIT = 10n ** 12n;
const START_PBTC = PBTC;
const UNIVERSE = ["ETH", "SOL", "RAY"] as const;
type Asset = (typeof UNIVERSE)[number];

// ---- strategy parameters (tuned on the kit practice window, see STRATEGY.md) ----
// Chosen from a 69,984-combination grid search scored with an exact replica of the
// ledger rules, then filtered for stability across independent slices of the window:
// practice score 1.0695 BTC, final 1.0817 BTC, worst drawdown 1.13%, 8 filled trades.
const EMA_FAST = 12;
const EMA_SLOW = 48;
const MOM_N = 8; // short momentum lookback, candles
const MOM_MIN = 0.012; // min short momentum to enter (must clear 0.6% round-trip fees)
const MOM_LONG_N = 32;
const MOM_LONG_MIN = 0.0;
const VOL_N = 16;
const VOL_MAX = 0.02; // skip entries when realised volatility is above this
const WARMUP = 16; // candles per asset before any entry
const MAX_POSITIONS = 1;
const TOP_K = 1; // only enter among the K strongest assets by momentum
const BASE_PCT = 50;
const STRONG_MOM = 0.02;
const STRONG_PCT = 80;
const EXIT_EMA_SLOW = false; // exit on slow-EMA break instead of fast-EMA break
const EXIT_EMA_BAND = 0.0;
const TRAIL_STOP = 0.02; // exit when close falls this far below the best close since entry
const HARD_STOP = 0.02; // exit when close falls this far below the entry close
const TAKE_PROFIT = 0.1;
const MAX_HOLD = 96; // candles
const BRAKE_DD = 0.02; // flatten + sit out when equity drawdown from peak reaches this
const BRAKE_COOLOFF = 24; // steps
const COOLDOWN = 24; // per-asset steps to wait after an exit before re-entering
const NO_BUY_LAST = 8; // no new buys in the final steps (orders would barely fill)
const FORCE_TRADE_BY = 40; // if nothing has traded with this many steps left, force one small round trip

interface Candle {
  asset: Asset;
  t: number;
  open: bigint;
  close: bigint;
}

interface PendingOrder {
  asset: Asset;
  side: "buy" | "sell";
  amount: bigint; // buy: spend in pBTC; sell: quantity in 1e-12 units
  decidedT: number;
}

interface AssetState {
  closes: number[]; // BTC price as a float, for indicators only
  emaFast: number | null;
  emaSlow: number | null;
  qty: bigint;
  latestClose: bigint | null;
  entryStep: number;
  entryPrice: number;
  peakSinceEntry: number;
  cooldownUntilStep: number;
}

const HOLD_LINE = '{"action":"hold"}\n';

const state = new Map<Asset, AssetState>();
for (const a of UNIVERSE) {
  state.set(a, {
    closes: [],
    emaFast: null,
    emaSlow: null,
    qty: 0n,
    latestClose: null,
    entryStep: -1,
    entryPrice: 0,
    peakSinceEntry: 0,
    cooldownUntilStep: -1,
  });
}

let btcBalance: bigint = START_PBTC;
let pending: PendingOrder[] = [];
let stepIndex = -1; // distinct candle closes seen so far, minus one
let lastT = -1;
let totalStepsHint = 288; // the harness window; only used for endgame guards
let peakEquity: bigint = START_PBTC;
let haltedUntilStep = -1;
let filledTrades = 0;
let forcedDone = false;

const value = (qty: bigint, price: bigint): bigint => (qty * price) / QTY_PER_UNIT;
const afterFee = (x: bigint): bigint => (x * 9970n) / 10000n;

function equity(): bigint {
  let e = btcBalance;
  for (const a of UNIVERSE) {
    const s = state.get(a)!;
    if (s.qty > 0n && s.latestClose !== null) e += value(s.qty, s.latestClose);
  }
  return e;
}

/** Apply this asset's waiting order at this candle's open, exactly as the replay fills it. */
function applyFill(c: Candle): void {
  const mine = pending.filter((p) => p.asset === c.asset);
  if (mine.length === 0) return;
  pending = pending.filter((p) => p.asset !== c.asset);
  const s = state.get(c.asset)!;
  for (const p of mine) {
    if (c.t !== p.decidedT + STEP_MS) continue; // no candle at the next step: rejected, nothing filled
    if (p.side === "buy") {
      const q = (afterFee(p.amount) * QTY_PER_UNIT) / c.open;
      if (q === 0n) continue;
      btcBalance -= p.amount;
      s.qty += q;
    } else {
      const gross = value(p.amount, c.open);
      btcBalance += afterFee(gross);
      s.qty -= p.amount;
    }
    filledTrades += 1;
  }
}

function ema(prev: number | null, x: number, n: number): number {
  if (prev === null) return x;
  const k = 2 / (n + 1);
  return prev + k * (x - prev);
}

function momentum(a: Asset, n: number): number {
  const c = state.get(a)!.closes;
  if (c.length <= n) return 0;
  return c[c.length - 1] / c[c.length - 1 - n] - 1;
}

function volatility(a: Asset, n: number): number {
  const c = state.get(a)!.closes;
  if (c.length <= n) return 0;
  const rets: number[] = [];
  for (let i = c.length - n; i < c.length; i++) rets.push(Math.log(c[i] / c[i - 1]));
  const m = rets.reduce((s, r) => s + r, 0) / rets.length;
  return Math.sqrt(rets.reduce((s, r) => s + (r - m) * (r - m), 0) / rets.length);
}

function parseCandle(line: string): Candle | null {
  let x: unknown;
  try {
    x = JSON.parse(line);
  } catch {
    return null;
  }
  if (x === null || typeof x !== "object" || Array.isArray(x)) return null;
  const o = x as Record<string, unknown>;
  const { asset, t, open, close } = o;
  if (typeof asset !== "string" || !(UNIVERSE as readonly string[]).includes(asset)) return null;
  if (!Number.isSafeInteger(t)) return null;
  if (typeof open !== "string" || typeof close !== "string") return null;
  if (!/^[0-9]{1,20}$/.test(open) || !/^[0-9]{1,20}$/.test(close)) return null;
  const op = BigInt(open);
  const cl = BigInt(close);
  if (op <= 0n || cl <= 0n) return null;
  return { asset: asset as Asset, t: t as number, open: op, close: cl };
}

function decide(line: string): string {
  const c = parseCandle(line);
  if (c === null) return HOLD_LINE;
  const s = state.get(c.asset)!;

  if (c.t !== lastT) {
    stepIndex += 1;
    lastT = c.t;
  }
  applyFill(c);
  s.latestClose = c.close;

  const price = Number(c.close) / 1e12;
  const openPrice = Number(c.open) / 1e12;
  s.closes.push(price);
  s.emaFast = ema(s.emaFast, price, EMA_FAST);
  s.emaSlow = ema(s.emaSlow, price, EMA_SLOW);

  const eq = equity();
  if (eq > peakEquity) peakEquity = eq;
  const drawdown = peakEquity > 0n ? 1 - Number(eq) / Number(peakEquity) : 0;
  const held = s.qty > 0n;
  const hasPendingSell = pending.some((p) => p.asset === c.asset && p.side === "sell");
  const hasPendingBuy = pending.some((p) => p.asset === c.asset && p.side === "buy");
  const stepsLeft = totalStepsHint - 1 - stepIndex;

  // ---- exits first: protecting the drawdown multiplier beats chasing upside ----
  if (held && !hasPendingSell) {
    if (price > s.peakSinceEntry) s.peakSinceEntry = price;
    const exitEma = EXIT_EMA_SLOW ? s.emaSlow : s.emaFast;
    let exit = false;
    let brake = false;
    if (drawdown >= BRAKE_DD) {
      exit = true;
      brake = true;
    } else if (exitEma !== null && price < exitEma * (1 - EXIT_EMA_BAND)) exit = true;
    else if (s.peakSinceEntry > 0 && price <= s.peakSinceEntry * (1 - TRAIL_STOP)) exit = true;
    else if (s.entryPrice > 0 && price <= s.entryPrice * (1 - HARD_STOP)) exit = true;
    else if (s.entryPrice > 0 && price >= s.entryPrice * (1 + TAKE_PROFIT)) exit = true;
    else if (s.entryStep >= 0 && stepIndex - s.entryStep >= MAX_HOLD) exit = true;
    if (exit) {
      if (brake) haltedUntilStep = stepIndex + BRAKE_COOLOFF;
      s.cooldownUntilStep = stepIndex + COOLDOWN;
      s.entryStep = -1;
      s.entryPrice = 0;
      s.peakSinceEntry = 0;
      pending.push({ asset: c.asset, side: "sell", amount: s.qty, decidedT: c.t });
      return '{"action":"sell","pct":100}\n';
    }
  }

  // ---- safety net: an entry with no filled trade takes no prize ----
  const anyHeld = UNIVERSE.some((a) => state.get(a)!.qty > 0n);
  if (!forcedDone && filledTrades === 0 && !anyHeld && pending.length === 0 && stepsLeft <= FORCE_TRADE_BY && stepsLeft > 4) {
    let best: Asset = UNIVERSE[0];
    let bestMom = -Infinity;
    for (const a of UNIVERSE) {
      const m = momentum(a, 4);
      if (m > bestMom) {
        bestMom = m;
        best = a;
      }
    }
    if (c.asset === best) {
      forcedDone = true;
      s.entryStep = stepIndex;
      s.entryPrice = price;
      s.peakSinceEntry = price;
      const spend = (eq * 20n) / 100n;
      pending.push({ asset: c.asset, side: "buy", amount: spend, decidedT: c.t });
      return '{"action":"buy","pct":20}\n';
    }
  }

  // ---- entries: confirmed trend only, fee-aware, strongest assets only ----
  if (held || hasPendingBuy || hasPendingSell) return HOLD_LINE;
  if (stepIndex <= haltedUntilStep || stepIndex <= s.cooldownUntilStep) return HOLD_LINE;
  if (stepsLeft <= NO_BUY_LAST) return HOLD_LINE;
  if (s.closes.length < WARMUP) return HOLD_LINE;
  const openCount =
    UNIVERSE.filter((a) => state.get(a)!.qty > 0n).length + pending.filter((p) => p.side === "buy").length;
  if (openCount >= MAX_POSITIONS) return HOLD_LINE;
  if (!(c.close > c.open)) return HOLD_LINE; // up-candle confirmation
  if (s.emaFast === null || s.emaSlow === null) return HOLD_LINE;
  if (!(s.emaFast > s.emaSlow && price > s.emaSlow)) return HOLD_LINE;
  const mom = momentum(c.asset, MOM_N);
  if (mom < MOM_MIN) return HOLD_LINE;
  if (momentum(c.asset, MOM_LONG_N) < MOM_LONG_MIN) return HOLD_LINE;
  if (volatility(c.asset, VOL_N) > VOL_MAX) return HOLD_LINE;
  if (TOP_K > 0) {
    const ranked = [...UNIVERSE].sort((x, y) => momentum(y, MOM_N) - momentum(x, MOM_N));
    if (!ranked.slice(0, TOP_K).includes(c.asset)) return HOLD_LINE;
  }
  const pct = mom >= STRONG_MOM ? STRONG_PCT : BASE_PCT;
  const spend = (eq * BigInt(pct)) / 100n;
  const waitingBuys = pending.filter((p) => p.side === "buy").reduce((sum, p) => sum + p.amount, 0n);
  if (spend > btcBalance - waitingBuys) return HOLD_LINE;
  s.entryStep = stepIndex;
  s.entryPrice = price;
  s.peakSinceEntry = price;
  pending.push({ asset: c.asset, side: "buy", amount: spend, decidedT: c.t });
  return `{"action":"buy","pct":${pct}}\n`;
}

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString("utf8");
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString("utf8");
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(decide(line))) {
    await new Promise<void>((resolve) => process.stdout.once("drain", resolve));
  }
}
