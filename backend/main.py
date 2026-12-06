"""Backend: proxy REST + relay WebSocket hacia Binance (datos públicos, sin API key).
Los pares que Binance no lista (por ejemplo Monero) se piden a Kraken, también público."""
import asyncio
import json
from datetime import datetime
from pathlib import Path

import httpx
import websockets
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

# data-api.binance.vision es el endpoint público solo de market data
BINANCE_REST = "https://data-api.binance.vision/api/v3"
BINANCE_WS = "wss://stream.binance.com:9443/ws"

KRAKEN_REST = "https://api.kraken.com/0/public"
KRAKEN_WS = "wss://ws.kraken.com/v2"

# Pares que se piden a Kraken. Clave: símbolo que ve el frontend.
#   rest: nombre del par en la API REST de Kraken
#   ws:   nombre del par en el WebSocket v2 de Kraken
# Si XMRUSDT no existe en Kraken, cambia a {"rest": "XMRUSD", "ws": "XMR/USD"}.
EXTRA = {
    "XMRUSDT": {"rest": "XMRUSDT", "ws": "XMR/USDT"},
}

INTERVALS = {"1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w"}
# Intervalos de Kraken, en minutos
KRAKEN_INTERVALS = {"1m": 1, "5m": 5, "15m": 15, "30m": 30, "1h": 60, "4h": 240, "1d": 1440, "1w": 10080}

app = FastAPI(title="Mi TradingView")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)

client = httpx.AsyncClient(timeout=10)


# ---------- Kraken ----------

async def kraken_get(path: str, params: dict) -> dict:
    """GET a Kraken. Devuelve 'result' o lanza 502 si Kraken responde con error."""
    r = await client.get(f"{KRAKEN_REST}/{path}", params=params)
    r.raise_for_status()
    body = r.json()
    if body.get("error"):
        raise HTTPException(502, f"Kraken: {body['error']}")
    return body["result"]


def first_pair(result: dict):
    """El nombre de la clave del par varía (XMRUSDT, XMR/USDT...), así que se toma la primera que no sea 'last'."""
    for key, val in result.items():
        if key != "last":
            return val
    return None


async def kraken_ticker(symbol: str):
    cfg = EXTRA[symbol]
    t = first_pair(await kraken_get("Ticker", {"pair": cfg["rest"]}))
    if not t:
        return None
    price = float(t["c"][0])
    day_open = float(t["o"])  # precio de apertura del día (UTC)
    return {
        "symbol": symbol,
        "price": price,
        "change": (price / day_open - 1) * 100 if day_open else 0.0,
    }


async def kraken_klines(symbol: str, interval: str, limit: int):
    cfg = EXTRA[symbol]
    result = await kraken_get("OHLC", {"pair": cfg["rest"], "interval": KRAKEN_INTERVALS[interval]})
    rows = first_pair(result) or []
    # Fila: [time, open, high, low, close, vwap, volume, count]. Kraken da como máximo 720 velas.
    out = [
        {
            "time": int(k[0]),
            "open": float(k[1]),
            "high": float(k[2]),
            "low": float(k[3]),
            "close": float(k[4]),
            "volume": float(k[6]),
        }
        for k in rows
    ]
    return out[-limit:]


async def kraken_stream(symbol: str, interval: str):
    """Generador de velas en vivo desde el WebSocket v2 de Kraken."""
    cfg = EXTRA[symbol]
    sub = {
        "method": "subscribe",
        "params": {"channel": "ohlc", "symbol": [cfg["ws"]], "interval": KRAKEN_INTERVALS[interval]},
    }
    last_time = 0
    async with websockets.connect(KRAKEN_WS) as upstream:
        await upstream.send(json.dumps(sub))
        async for raw in upstream:
            msg = json.loads(raw)
            # Se ignoran heartbeats, estados y el snapshot inicial (trae velas viejas que la gráfica no acepta)
            if msg.get("channel") != "ohlc" or msg.get("type") != "update":
                continue
            for k in msg["data"]:
                t = int(datetime.fromisoformat(k["interval_begin"].replace("Z", "+00:00")).timestamp())
                if t < last_time:  # la gráfica no admite velas más viejas que la última
                    continue
                last_time = t
                yield {
                    "time": t,
                    "open": float(k["open"]),
                    "high": float(k["high"]),
                    "low": float(k["low"]),
                    "close": float(k["close"]),
                    "volume": float(k["volume"]),
                    "closed": False,
                }


# ---------- Binance ----------

async def binance_stream(symbol: str, interval: str):
    """Generador de velas en vivo desde el stream de Binance."""
    url = f"{BINANCE_WS}/{symbol.lower()}@kline_{interval}"
    async with websockets.connect(url) as upstream:
        async for raw in upstream:
            k = json.loads(raw)["k"]
            yield {
                "time": k["t"] // 1000,
                "open": float(k["o"]),
                "high": float(k["h"]),
                "low": float(k["l"]),
                "close": float(k["c"]),
                "volume": float(k["v"]),
                "closed": k["x"],
            }


# ---------- Rutas ----------

@app.get("/api/symbols")
async def symbols():
    """Pares USDT en trading, ordenados por volumen de 24h, más los pares extra de Kraken."""
    r = await client.get(f"{BINANCE_REST}/ticker/24hr")
    r.raise_for_status()
    data = [t for t in r.json() if t["symbol"].endswith("USDT")]
    data.sort(key=lambda t: float(t["quoteVolume"]), reverse=True)
    out = [
        {
            "symbol": t["symbol"],
            "price": float(t["lastPrice"]),
            "change": float(t["priceChangePercent"]),
        }
        for t in data[:60]
    ]
    have = {s["symbol"] for s in out}
    for sym in EXTRA:
        if sym in have:
            continue
        try:
            item = await kraken_ticker(sym)
            if item:
                out.append(item)
        except Exception:
            pass  # si Kraken falla o el par no existe, simplemente no aparece en la lista
    return out


@app.get("/api/klines")
async def klines(symbol: str = "BTCUSDT", interval: str = "1h", limit: int = 500):
    if interval not in INTERVALS:
        raise HTTPException(400, f"Intervalo inválido. Usa uno de {sorted(INTERVALS)}")
    symbol = symbol.upper()
    if symbol in EXTRA:
        return await kraken_klines(symbol, interval, min(limit, 1000))
    r = await client.get(
        f"{BINANCE_REST}/klines",
        params={"symbol": symbol, "interval": interval, "limit": min(limit, 1000)},
    )
    if r.status_code != 200:
        raise HTTPException(r.status_code, r.text)
    return [
        {
            "time": k[0] // 1000,  # lightweight-charts usa segundos
            "open": float(k[1]),
            "high": float(k[2]),
            "low": float(k[3]),
            "close": float(k[4]),
            "volume": float(k[5]),
        }
        for k in r.json()
    ]


@app.websocket("/ws/{symbol}/{interval}")
async def kline_stream(ws: WebSocket, symbol: str, interval: str):
    """Reenvía las velas en vivo (Binance o Kraken, según el símbolo) al navegador."""
    if interval not in INTERVALS:
        await ws.close(code=1008)
        return
    await ws.accept()
    symbol = symbol.upper()
    source = kraken_stream(symbol, interval) if symbol in EXTRA else binance_stream(symbol, interval)
    try:
        async def pump():
            async for candle in source:
                await ws.send_json(candle)

        pump_task = asyncio.create_task(pump())
        # Detecta desconexión del cliente
        try:
            while True:
                await ws.receive_text()
        except WebSocketDisconnect:
            pass
        finally:
            pump_task.cancel()
    except Exception:
        await ws.close()


# ---------- Frontend (producción) ----------
# Tras `npm run build`, FastAPI sirve la carpeta frontend/dist en la misma URL que la API.
# Va al final para que /api y /ws tengan prioridad. En desarrollo (sin dist) no se monta nada.
DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if DIST.is_dir():
    app.mount("/", StaticFiles(directory=DIST, html=True), name="frontend")