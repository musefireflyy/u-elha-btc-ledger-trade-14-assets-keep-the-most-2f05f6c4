# BTC Ledger: Trade 14 Assets, Keep the Most BTC

An entry for the make.fun competition `u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4`: a drawdown-aware EMA trend-following bot that trades ETH, SOL and RAY against BTC on 15-minute candles.

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/musefireflyy/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/musefireflyy/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

## How it works

- **Entry:** fast EMA(6) ≥ 0.8% above slow EMA(24) for 2 straight candles, with at least 2 of the 3 assets trending up (market-breadth confirmation).
- **Position:** ~34% of total holdings per asset, one position per asset.
- **Exits:** trend reversal, 8% trailing stop, 3% hard stop, and a 3% portfolio drawdown guard that flats out and cools off for 4 hours.
- **Practice window result:** score **1.0449 BTC** (final 1.0657 BTC, worst drawdown 1.96%, 3 trades) vs the momentum baseline's 0.621.

See [STRATEGY.md](STRATEGY.md) for the full reasoning. `main.ts` is the whole bot: one file, no dependencies, runs on Node 22.
