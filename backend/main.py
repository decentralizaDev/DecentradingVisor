"""Backend: proxy REST + relay WebSocket hacia Binance (datos públicos, sin API key).
Acciones, ETFs, oro, petróleo, etc. salen de Binance Futures (contratos "TradFi").
Los pares que Binance no lista (por ejemplo Monero) se piden a Kraken, también público.
El índice del dólar (DXY) se pide a Yahoo Finance."""
import asyncio
import json
import time
from datetime import datetime, timezone
from pathlib import Path

import httpx
import websockets
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

# data-api.binance.vision es el endpoint público solo de market data
BINANCE_REST = "https://data-api.binance.vision/api/v3"
BINANCE_WS = "wss://stream.binance.com:9443/ws"

# Binance Futures (también público). Desde 2026 las velas en vivo van por la ruta /market
FUTURES_REST = "https://fapi.binance.com/fapi/v1"
FUTURES_WS = "wss://fstream.binance.com/market/ws"

CRYPTO_LIMIT = 150  # cuántas criptos (las de más volumen) salen en la lista

KRAKEN_REST = "https://api.kraken.com/0/public"
KRAKEN_WS = "wss://ws.kraken.com/v2"

# Pares que se piden a Kraken. Clave: símbolo que ve el frontend.
#   rest: nombre del par en la API REST de Kraken
#   ws:   nombre del par en el WebSocket v2 de Kraken
# Si XMRUSDT no existe en Kraken, cambia a {"rest": "XMRUSD", "ws": "XMR/USD"}.
EXTRA = {
    "XMRUSDT": {"rest": "XMRUSDT", "ws": "XMR/USDT"},
}

INTERVALS = {"1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w", "1M"}
# Intervalos de Kraken, en minutos (no tiene mensual: 1M se arma con velas diarias)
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


def month_start(t: int) -> int:
    """Inicio (UTC) del mes al que pertenece el tiempo t, en segundos."""
    d = datetime.fromtimestamp(t, timezone.utc)
    return int(datetime(d.year, d.month, 1, tzinfo=timezone.utc).timestamp())


def merge_candles(days: list, t: int) -> dict:
    """Junta velas diarias (en orden) en una sola vela con tiempo t."""
    return {
        "time": t,
        "open": days[0]["open"],
        "high": max(d["high"] for d in days),
        "low": min(d["low"] for d in days),
        "close": days[-1]["close"],
        "volume": sum(d["volume"] for d in days),
    }


async def kraken_monthly(symbol: str, limit: int):
    days = await kraken_klines(symbol, "1d", 720)
    months = {}
    for d in days:
        months.setdefault(month_start(d["time"]), []).append(d)
    # Si el historial empieza a mitad de mes, ese primer mes saldría incompleto: se descarta
    if days and days[0]["time"] != month_start(days[0]["time"]):
        months.pop(month_start(days[0]["time"]))
    return [merge_candles(v, t) for t, v in months.items()][-limit:]


async def kraken_monthly_stream(symbol: str):
    """Vela mensual en vivo: días ya transcurridos del mes (REST) + día en curso (WebSocket)."""
    days = {d["time"]: d for d in await kraken_klines(symbol, "1d", 31)}
    async for day in kraken_stream(symbol, "1d"):
        month = month_start(day["time"])
        days[day["time"]] = day
        days = {t: d for t, d in days.items() if month_start(t) == month}
        yield {**merge_candles([days[t] for t in sorted(days)], month), "closed": False}


async def kraken_klines(symbol: str, interval: str, limit: int):
    if interval == "1M":
        return await kraken_monthly(symbol, limit)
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


# ---------- Yahoo Finance (índices: DXY) ----------
# API no oficial: puede cambiar o bloquear peticiones. Por eso todo pasa por una caché de 60 s.

YAHOO_REST = "https://query1.finance.yahoo.com/v8/finance/chart"
YAHOO = {"DXY": "DX-Y.NYB"}  # símbolo del frontend: ticker de Yahoo
YAHOO_TTL = 60
# intervalo: (intervalo que se pide a Yahoo, días de historial, segundos por vela). 4h, 1w y 1M se agrupan aquí
YAHOO_INTERVALS = {
    "1m": ("1m", 7, 60), "5m": ("5m", 59, 300), "15m": ("15m", 59, 900), "30m": ("30m", 59, 1800),
    "1h": ("1h", 729, 3600), "4h": ("1h", 729, 14400),
    "1d": ("1d", 7300, 86400), "1w": ("1d", 7300, 86400), "1M": ("1d", 7300, 86400),
}
yahoo_cache = {}  # {(símbolo, intervalo de Yahoo): (expira, velas, error)}


async def yahoo_fetch(symbol: str, source: str, days: int) -> list:
    """Velas tal como las da Yahoo. Si falla, devuelve las últimas guardadas y no reintenta hasta pasado el TTL."""
    key = (symbol, source)
    expires, rows, error = yahoo_cache.get(key, (0.0, [], None))
    if time.time() >= expires:
        try:
            now = int(time.time())
            r = await client.get(
                f"{YAHOO_REST}/{YAHOO[symbol]}",
                params={"interval": source, "period1": now - days * 86400, "period2": now},
                headers={"User-Agent": "Mozilla/5.0"},
            )
            r.raise_for_status()
            result = r.json()["chart"]["result"][0]
            offset = result["meta"].get("gmtoffset", 0)
            q = result["indicators"]["quote"][0]
            new = []
            for i, t in enumerate(result.get("timestamp", [])):
                o, h, l, c = (q[k][i] for k in ("open", "high", "low", "close"))
                if None in (o, h, l, c):  # Yahoo deja huecos con null
                    continue
                if source == "1d":  # la fecha de la bolsa, a las 00:00 UTC
                    t = (t + offset) // 86400 * 86400
                new.append({"time": t, "open": o, "high": h, "low": l, "close": c, "volume": 0.0})
            if not new:
                raise ValueError("Yahoo no devolvió velas")
            rows, error = new, None
        except Exception as e:
            error = str(e) or type(e).__name__
        yahoo_cache[key] = (time.time() + YAHOO_TTL, rows, error)
    if not rows:
        raise HTTPException(502, f"Yahoo: {error}")
    return rows


def week_start(t: int) -> int:
    """Lunes 00:00 UTC de la semana de t (el 1/1/1970 fue jueves)."""
    return t - (t + 3 * 86400) % (7 * 86400)


async def yahoo_klines(symbol: str, interval: str, limit: int) -> list:
    source, days, step = YAHOO_INTERVALS[interval]
    groups = {}
    for k in await yahoo_fetch(symbol, source, days):
        t = k["time"]
        if interval == "1M":
            t = month_start(t)
        elif interval == "1w":
            t = week_start(t)
        else:  # también junta la "vela" suelta con la hora actual que Yahoo agrega al final
            t -= t % step
        groups.setdefault(t, []).append(k)
    return [merge_candles(v, t) for t, v in sorted(groups.items())][-limit:]


async def yahoo_ticker(symbol: str):
    days = await yahoo_klines(symbol, "1d", 2)
    price, prev = days[-1]["close"], days[0]["close"]
    return {"symbol": symbol, "price": price, "change": (price / prev - 1) * 100}


async def yahoo_stream(symbol: str, interval: str):
    """Sin WebSocket: se consulta cada 60 s y se envían la última vela y las nuevas."""
    last_time = None
    while True:
        try:
            candles = await yahoo_klines(symbol, interval, 5)
            for k in candles:
                if k["time"] >= (candles[-1]["time"] if last_time is None else last_time):
                    last_time = k["time"]
                    yield {**k, "closed": False}
        except HTTPException:
            pass
        await asyncio.sleep(YAHOO_TTL)


# ---------- Binance Futures (TradFi) ----------

tradfi_cache = {"data": {}, "expires": 0.0, "error": None}


async def get_tradfi() -> dict:
    """{símbolo: "acciones" | "materias"}. Se guarda 1 hora; si falla, se reintenta al minuto."""
    if time.time() < tradfi_cache["expires"]:
        return tradfi_cache["data"]
    try:
        r = await client.get(f"{FUTURES_REST}/exchangeInfo")
        r.raise_for_status()
        tradfi_cache["data"] = {
            s["symbol"]: "materias" if s.get("underlyingType") in ("COMMODITY", "FX") else "acciones"
            for s in r.json()["symbols"]
            if s.get("contractType") == "TRADIFI_PERPETUAL"
            and s.get("status") == "TRADING"
            and s.get("quoteAsset") == "USDT"
        }
        tradfi_cache.update(expires=time.time() + 3600, error=None)
    except Exception as e:
        tradfi_cache.update(expires=time.time() + 60, error=str(e))
    return tradfi_cache["data"]


# ---------- Binance ----------

async def binance_stream(symbol: str, interval: str, base: str = BINANCE_WS):
    """Generador de velas en vivo desde Binance (spot o futuros: mismo formato)."""
    url = f"{base}/{symbol.lower()}@kline_{interval}"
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

def ticker_row(t: dict, kind: str) -> dict:
    return {
        "symbol": t["symbol"],
        "price": float(t["lastPrice"]),
        "change": float(t["priceChangePercent"]),
        "type": kind,
    }


def by_volume(t: dict) -> float:
    return float(t["quoteVolume"])


@app.get("/api/symbols")
async def symbols():
    """Criptos (spot, por volumen de 24h), Kraken, y acciones y materias primas (futuros)."""
    r = await client.get(f"{BINANCE_REST}/ticker/24hr")
    r.raise_for_status()
    tradfi = await get_tradfi()
    data = [t for t in r.json() if t["symbol"].endswith("USDT") and t["symbol"] not in tradfi]
    data.sort(key=by_volume, reverse=True)
    out = [ticker_row(t, "cripto") for t in data[:CRYPTO_LIMIT]]

    have = {s["symbol"] for s in out}
    for sym in EXTRA:
        if sym in have:
            continue
        try:
            item = await kraken_ticker(sym)
            if item:
                out.append({**item, "type": "cripto"})
        except Exception:
            pass  # si Kraken falla o el par no existe, simplemente no aparece en la lista

    for sym in YAHOO:
        try:
            out.append({**await yahoo_ticker(sym), "type": "materias"})
        except Exception:
            pass  # si Yahoo falla, no aparece en la lista (ver /api/status)

    if tradfi:
        try:
            f = await client.get(f"{FUTURES_REST}/ticker/24hr")
            f.raise_for_status()
            rows = sorted((t for t in f.json() if t["symbol"] in tradfi), key=by_volume, reverse=True)
            out += [ticker_row(t, tradfi[t["symbol"]]) for t in rows]
        except Exception as e:
            tradfi_cache["error"] = str(e)  # las criptos se muestran igual
    return out


@app.get("/api/status")
async def status():
    """Diagnóstico: dice si el servidor puede usar Binance Futures y Yahoo."""
    tradfi = await get_tradfi()
    try:
        days = await yahoo_klines("DXY", "1d", 1000)
    except HTTPException:
        days = []
    error = yahoo_cache.get(("DXY", "1d"), (0, [], None))[2]
    yahoo = {"ok": bool(days) and not error, "candles": len(days), "last": days[-1] if days else None, "error": error}
    return {"tradfi_symbols": len(tradfi), "error": tradfi_cache["error"], "yahoo": yahoo}


@app.get("/api/klines")
async def klines(symbol: str = "BTCUSDT", interval: str = "1h", limit: int = 500):
    if interval not in INTERVALS:
        raise HTTPException(400, f"Intervalo inválido. Usa uno de {sorted(INTERVALS)}")
    symbol = symbol.upper()
    if symbol in EXTRA:
        return await kraken_klines(symbol, interval, min(limit, 1000))
    if symbol in YAHOO:
        return await yahoo_klines(symbol, interval, min(limit, 1000))
    base = FUTURES_REST if symbol in await get_tradfi() else BINANCE_REST
    r = await client.get(
        f"{base}/klines",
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
    """Reenvía las velas en vivo (Binance spot, Binance Futures o Kraken, según el símbolo) al navegador."""
    if interval not in INTERVALS:
        await ws.close(code=1008)
        return
    await ws.accept()
    symbol = symbol.upper()
    if symbol in EXTRA:
        source = kraken_monthly_stream(symbol) if interval == "1M" else kraken_stream(symbol, interval)
    elif symbol in YAHOO:
        source = yahoo_stream(symbol, interval)
    elif symbol in await get_tradfi():
        source = binance_stream(symbol, interval, FUTURES_WS)
    else:
        source = binance_stream(symbol, interval)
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