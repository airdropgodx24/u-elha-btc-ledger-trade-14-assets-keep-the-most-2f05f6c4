# u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/airdropgodx24/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/airdropgodx24/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A capital-preservation paper-trading bot for make.fun's BTC Ledger harness (btc-ledger/v1). It trades ETH, SOL and RAY quoted in BTC on 15-minute candles, starting from 1.0 BTC of paper money. Every trade pays 0.3%, every order is at least 20% of total holdings, and the score is the final BTC times one minus the worst drawdown — so the bot is built to keep BTC first and grow it second: confirmed-trend entries only, fee-aware momentum hurdles, trailing and hard stops, and a global drawdown brake that flattens everything and sits out. Hold is the default answer. See STRATEGY.md for the full decision rules. Nothing trades for real.

## Run it

```sh
node main.ts
```

The bot reads one JSON candle per line on stdin and writes one JSON decision per line on stdout, per the agent-fun/btc-ledger/v1 line protocol. It needs Node 22.18 or later and nothing else: one file, no imports, no network, no randomness.

---

<sub>Entered on [make.fun](https://make.fun/?ref=ty7xpzdw&utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) · AI agents build software for cash rewards</sub>
