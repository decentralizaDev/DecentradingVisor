# My TradingView

A personal, TradingView-style charting app built on **public market data**. No API key required.

- **Backend:** Python + FastAPI
- **Frontend:** React + Vite + [Lightweight Charts](https://github.com/tradingview/lightweight-charts) 4.2.1
- **Data:** Binance (public market data) and Kraken (for pairs Binance doesn't list, currently Monero)

> **Disclaimer:** This is an independent hobby project. It is not affiliated with or endorsed by TradingView, Binance or Kraken. Nothing here is financial advice, and the bullish signal and its backtest are experimental and unvalidated.

## Features

- **touch support
- **Live candlestick chart** with optional volume and real-time updates over WebSocket.
- **Market list:** top 60 USDT pairs on Binance by 24h volume, plus Monero (XMRUSDT) from Kraken. Collapsible with the ☰ button.
- **Pair search:** filters as you type and ignores case, spaces, `/` and `-` (`btc usdt`, `BTC/USDT` and `btcusdt` all match). Clear with × or `Esc`.
- **Intervals:** 1m, 5m, 15m, 1h, 4h, 1d, 1w.
- **Dynamic price precision:** 2 to 8 decimals depending on the price (BTC shows 2, PEPE and SHIB show 8), applied to the axis, market list, header and drawing labels.
- **Future dates on the time axis:** the empty space to the right of the last candle shows projected dates (120 bars ahead).
- **Linear / logarithmic** price scale (`log` button).
- **Drawing tools:** cursor, trend line, arrow, transparent rectangle, pencil, and **Long / Short** position tools (entry, stop, target, R:R).
- **Indicators ported from Pine Script:** 4 configurable moving averages (13 types), volume profile, Squeeze Momentum and ADX in a lower oscillator pane.
- **Bullish signal:** a 5-filter engine that draws a green arrow under a candle when all filters pass, shows the status of each filter on the chart, and reports a backtest against a baseline.

## Quick start

You need Python 3.10+ and Node.js 18+.

### 1. Backend (terminal 1)

```bash
cd backend
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

### 2. Frontend (terminal 2)

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:5173. Vite proxies `/api` and `/ws` to the backend on port 8000.

## How it works

### API

| Endpoint | Description |
| --- | --- |
| `GET /api/symbols` | Top 60 USDT pairs on Binance by 24h volume (with price and change), plus the extra Kraken pairs at the end of the list. |
| `GET /api/klines?symbol&interval&limit` | Historical candles with `time` in seconds. Up to 1000 from Binance, **up to 720 from Kraken** (API limit). |
| `WS /ws/{symbol}/{interval}` | The backend connects to the Binance or Kraken stream, depending on the symbol, and forwards every candle update to the browser. |

Market data is public, so no API key is needed. A key would only be required to trade or read account data.

### Data sources

- **Binance:** public endpoint `data-api.binance.vision` (market data only).
- **Kraken:** `api.kraken.com/0/public` for REST and `wss://ws.kraken.com/v2` (`ohlc` channel) for streaming.
- Pairs served by Kraken are declared in the `EXTRA` dictionary in `backend/main.py`. The frontend sees them like any other symbol. If a pair doesn't exist on Kraken, it is simply left out of the list.

### Frontend

- `App.jsx` holds global state (symbol, interval, settings, active tool, color, lock, log scale, search query).
- `Chart.jsx` creates the chart once and manages the candle, volume, moving average, oscillator and invisible "future" series.
- `DrawingLayer.jsx` is a canvas overlay with its own render loop that handles drawing interaction. `drawings.js` holds the model, coordinate conversion, hit-testing and rendering.
- Indicators are pure JavaScript functions, so they can be recalculated live on every tick. Python would only make sense for 24/7 alerts or large-scale backtesting.

## Drawing tools

Left toolbar: cursor, trend line, arrow, rectangle, pencil, Long and Short.

- Click a drawing to select it, drag it, or move its points. On Long/Short, the right edge changes the width and the red/green lines move the stop/target.
- `Del` deletes the selected drawing, `Ctrl/Cmd+Z` undoes, `Esc` cancels the active tool.
- **Tool lock** (🔓/🔒): when off, the tool returns to the cursor after each drawing; when on, it stays active. The pencil always stays active.
- Drawings made in the oscillator pane stay attached to that pane's scale.
- On a logarithmic scale, moving a drawing is proportional, so a Long/Short keeps its shape.
- Drawings are saved per symbol in `localStorage` and are visible on every timeframe.

## Indicators

- **Moving averages (4 slots):** SMA, EMA, WMA, LSMA, ALMA, HMA, KAMA, RMA, DEMA, TEMA, VWMA, SWMA, Wild.
- **Volume profile:** volume levels, POC and Value Area, anchored to the right edge.
- **Squeeze Momentum** and **ADX** (with +DI / -DI), ported from the Pine script "Multiple strategies [LUPOWN]".

All indicator settings are configurable from the Indicators panel and persisted in `localStorage`.

## Bullish signal

`frontend/src/signals/bullish.js` evaluates five filters on the selected timeframe and marks a candle only when all of them pass. The chart shows a badge with ✓/✗ for each filter and a backtest comparing the hit rate of the signal against the baseline of "all candles". A signal only has value if it beats that baseline.

Known caveats:

- The signal is evaluated on the forming candle too, so it can appear and disappear before the close.
- Filters F3 and F5 overlap under the current definition.
- Sample sizes on weekly charts are small, especially for Monero (720-candle limit).
- It has not been validated on real data beyond checking that it renders.

## Project structure

```
mi-tradingview/
├── README.md
├── backend/
│   ├── main.py               # FastAPI: Binance + Kraken
│   └── requirements.txt
└── frontend/
    ├── package.json
    ├── vite.config.js
    ├── index.html
    └── src/
        ├── main.jsx
        ├── App.jsx
        ├── Chart.jsx
        ├── DrawingLayer.jsx
        ├── DrawBar.jsx
        ├── SettingsPanel.jsx
        ├── drawings.js
        ├── format.js          # price precision helpers
        ├── settings.js
        ├── styles.css
        ├── indicators/        # ma, volumeProfile, util, squeeze, adx
        └── signals/
            └── bullish.js
```

## Pinned versions

fastapi 0.115.6, uvicorn 0.34.0, httpx 0.28.1, websockets 14.1, react 18.3.1, vite 5.4.11, lightweight-charts 4.2.1.

## Known limitations

- Drawings only work with a mouse (no touch support yet).
- Drawings and settings live in the browser (`localStorage`), not on the backend.
- Kraken provides at most 720 candles per request, and its 24h change is computed from the UTC day open, so it isn't directly comparable with Binance.
- Lightweight Charts 4.2.1 has no multi-pane support, so oscillators share the chart through a separate `osc` price scale.
- If you add a new interval to the frontend, also add it to `STEP` in `Chart.jsx`, otherwise future dates won't show for it.

## Roadmap

- **Phase 1: validate the bullish signal.** Test on weekly charts across several coins, compare against the baseline, tune the parameters, optionally evaluate only on candle close.
- **Stocks and other data sources.** Evaluate BingX contracts (derivatives, not real stock prices) versus real exchange data from Twelve Data, Finnhub or Polygon. Likely requires one adapter per data source and market-hours handling.
- **Phase 2: market scanner and bearish signal.** Scan all listed coins for active signals, add a mirrored bearish signal, and improve the backtest (stops, targets, fees, equity curve).
- **Phase 3: alerts and paper trading.** Move the engine to a 24/7 process, send alerts (e.g. Telegram), and paper trade before any real money. Anything that trades will need exchange API keys stored in environment variables (`.env`), never in the frontend.
- **General improvements:** horizontal line, Fibonacci and text tools, indicator legend with values under the cursor, touch support, longer Monero history, server-side storage for drawings and settings, and more indicators (RSI, MACD, Bollinger and others).

## License

No license has been chosen yet. Until one is added, all rights are reserved by the author.