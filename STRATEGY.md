# Strategy

## The problem

The score is `final BTC × (1 − worst drawdown)`, so a bot is punished twice for
the same mistake: a bad trade loses BTC *and* deepens the drawdown that
multiplies the final result. The practice window (Dec 1–4) shows why the naive
approaches fail: the momentum baseline churns 440 trades, pays 0.23 BTC in fees
and scores 0.62, while buy-and-hold scores 1.07 on that window but would score
~0.81 on a mirror-image downtrend. The final window (Dec 11–14) is recorded
after entries close, so nothing may be fitted to the practice data: the bot
must earn its keep in an uptrend, sit in cash in a downtrend, and not bleed
fees in chop.

## How the bot decides

One position per asset (ETH, SOL, RAY), sized at ~34% of total holdings each,
so a full entry is roughly fully invested. It tracks its own ledger — BTC
balance, positions, pending fills (fills land at the next candle's open, less
the 0.3% fee) — so every sizing decision uses the same numbers the engine will.

**Entry (all conditions, per asset):**

- The fast EMA (6 candles = 1.5 h) sits at least **0.8% above** the slow EMA
  (24 candles = 6 h) for **2 straight candles**, and the fast EMA is rising.
- **Breadth:** at least **2 of the 3 assets** show the same uptrend. The three
  assets move together against BTC, so a lone-asset wiggle is noise; a real
  move vs BTC shows up across the board.
- The EMAs have had 40 candles (10 h) to warm up, and the window is not in
  its last 2 hours (an order that late would never fill).

**Exit (any one):**

- Trend reversal: fast EMA falls 0.3% below slow EMA.
- Trailing stop: the close falls 8% below the position's peak close.
- Hard stop: the close falls 3% below the fill price.
- **Portfolio drawdown guard:** if total holdings fall 3% below their peak
  while any position is held, the bot sells everything and takes no new
  entries for 4 hours. This is the capital-preservation leg: it caps the
  drawdown term of the score before a slide becomes the worst drawdown.

**Sizing:** a buy asks for 34% of total holdings, trimmed to the BTC actually
free after reserving pending buys, and never below the 20% minimum trade size.
Exits always sell 100% (the whole position).

## Why this shape

The 0.6% round-trip fee is about twice the typical 15-minute move, so the bot
only trades moves it can hold for hours, not candles. The entry bar is
deliberately high — on synthetic downtrend, crash and low-volatility windows
the bot makes zero trades and keeps exactly 1.0 BTC, and on shuffled-return
chop it loses ~4% at worst — while on the practice window it buys all three
assets once, holds them to the end, and scores 1.045 with a 1.96% drawdown.
The guards, not the entries, are what make the score robust: they trade a
little upside for a hard floor on the drawdown multiplier.

## Determinism

No randomness, no clock, no network, no floating-point time dependence: the
same candle lines always produce the same decisions. The bot answers every
line (unparseable input is a hold) and exits when stdin closes.
