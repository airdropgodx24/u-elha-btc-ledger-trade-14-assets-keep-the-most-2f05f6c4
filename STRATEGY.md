# Strategy — BTC Ledger bot (btc-ledger/v1)

## The game

The bot starts with 1.0 BTC of paper money and answers each 15-minute candle for
ETH, SOL and RAY (all quoted in BTC) with `hold`, `buy pct` or `sell pct`, where
pct is a whole percent of total holdings between 20 and 100. Orders fill at the
next candle's open and every filled trade pays 0.3%. At the end, open positions
are sold at their latest close with the same fee. The score is

    score = final BTC × (1 − worst drawdown)

so every BTC given back along the way is charged twice: once in the final
balance and once in the drawdown multiplier. An entry with no filled trade
ranks below every entry that traded and takes no prize. Paper trading only;
nothing trades for real.

## Design principles

1. **Capital preservation first.** The drawdown multiplier punishes deep dips
   even when the bot later recovers, so protecting the equity peak matters as
   much as growing the balance.
2. **Fees set the hurdle.** A round trip costs 0.6% before any price move, and
   fills happen at the next open, so the bot only trades when the expected move
   clears that hurdle with room to spare. Hold is a valid, often correct answer.
3. **Confirmed trends only.** No counter-trend dip buying: entries need trend,
   momentum and an up-candle to agree.
4. **Few, sized positions.** At most a small number of concurrent positions,
   sized by signal strength, never churned.

## How the bot decides

The bot mirrors the ledger exactly (BigInt balances and quantities, fills at
the next open, the 0.3% fee), so its view of holdings and equity matches the
replay. Per asset it keeps the BTC-quoted closes and computes a fast and a slow
exponential moving average, short and long momentum (return over the last N
closes), and realised volatility (standard deviation of log returns).

**Entry (buy)** — all must hold for that asset's candle:

- at least WARMUP candles seen for the asset;
- the candle closed up (close > open);
- fast EMA above slow EMA and price above the slow EMA (uptrend);
- short momentum at least MOM_MIN and long momentum at least MOM_LONG_MIN —
  MOM_MIN sits above the 0.6% round-trip fee so entries start with an edge;
- realised volatility at or below VOL_MAX (skip disorderly markets);
- the asset ranks among the TOP_K strongest by short momentum, and fewer than
  MAX_POSITIONS positions are open or waiting to fill;
- the spend fits the BTC balance after waiting buys, and the run is not in a
  drawdown-brake cool-off or a per-asset post-exit cooldown;
- no new buys in the last NO_BUY_LAST steps, when an order could barely fill
  and would only pay fees into the forced closing sale.

Size is BASE_PCT of total holdings, rising to STRONG_PCT when short momentum
reaches STRONG_MOM.

**Exit (sell 100% of the position)** — any one triggers:

- equity drawdown from its peak reaches BRAKE_DD: flatten and sit out
  BRAKE_COOLOFF steps (the global drawdown brake);
- price breaks below the exit EMA (fast or slow, per EXIT_EMA_SLOW) — trend over;
- price falls TRAIL_STOP below the best close since entry (trailing stop);
- price falls HARD_STOP below the entry close (hard stop);
- price rises TAKE_PROFIT above the entry close (bank the move);
- the position has been held MAX_HOLD candles (time stop).

**Safety net.** If nothing has filled a trade with FORCE_TRADE_BY steps left,
the bot buys 20% of the strongest asset once, so the entry is always
prize-eligible; the normal exit rules then manage that position.

Everything is deterministic — no randomness, no clock, no network — so the two
grading runs produce identical decisions. Malformed lines are answered with
hold, keeping the bot in lockstep with the replay.

## Tuning

Parameters were tuned on the kit's practice window (288 steps, 2026-12-01 to
2026-12-04) with an exact local replica of the ledger rules: a grid search over
69,984 combinations, then a stability filter requiring every independent
96-step slice of the window to score at least 0.99 BTC. The chosen settings
(EMA 12/48, momentum hurdle 1.2%, single strongest position sized 50% rising to
80% on strong momentum, 2% trailing and hard stops, 10% take-profit, 96-candle
time stop, 2% drawdown brake with a 24-step cool-off, 24-step per-asset
cooldown after exits) score 1.0695 BTC on the practice window — final balance
1.0817 BTC, worst drawdown 1.13%, 8 filled trades, 1.6% paid in fees. On the
same window the kit's momentum baseline makes 440 trades, pays 23% in fees and
finishes at 0.788 BTC (score 0.621); holding everything keeps 1.000 BTC but
takes no prize. Final parameter values live at the top of `main.ts`.
