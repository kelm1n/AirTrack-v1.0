from datetime import datetime, timezone
import asyncio
import math
import os
import time

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, Query
from fastapi.middleware.cors import CORSMiddleware

load_dotenv()

app = FastAPI(title="AirTrack API", version="1.2.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "https://airtrack-v10-frontend.vercel.app/",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

OPENSKY_URL = "https://opensky-network.org/api/states/all"
OPENSKY_TOKEN_URL = (
    "https://auth.opensky-network.org/auth/realms/opensky-network/"
    "protocol/openid-connect/token"
)
NM_TO_METERS = 1852
TOKEN_REFRESH_MARGIN = 60

_opensky_token = None
_opensky_token_expires_at = 0.0
_token_lock = asyncio.Lock()
_opensky_status = {
    "connection": "waiting",
    "mode": "anonymous",
    "remaining": None,
    "retry_after": None,
    "updated": None,
    "message": "Ожидание первого запроса к OpenSky",
}


def distance_meters(lat1, lon1, lat2, lon2):
    """Расстояние между координатами в метрах."""
    earth_radius = 6371000
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lambda = math.radians(lon2 - lon1)
    value = (
        math.sin(d_phi / 2) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2) ** 2
    )
    return 2 * earth_radius * math.asin(math.sqrt(min(1, value)))


def credentials_configured():
    return bool(os.getenv("OPENSKY_CLIENT_ID") and os.getenv("OPENSKY_CLIENT_SECRET"))


async def get_opensky_token(client: httpx.AsyncClient):
    """Получает и кэширует OAuth2-токен OpenSky."""
    global _opensky_token, _opensky_token_expires_at

    client_id = os.getenv("OPENSKY_CLIENT_ID")
    client_secret = os.getenv("OPENSKY_CLIENT_SECRET")
    if not client_id or not client_secret:
        return None

    if _opensky_token and time.monotonic() < _opensky_token_expires_at:
        return _opensky_token

    async with _token_lock:
        if _opensky_token and time.monotonic() < _opensky_token_expires_at:
            return _opensky_token

        token_response = await client.post(
            OPENSKY_TOKEN_URL,
            data={
                "grant_type": "client_credentials",
                "client_id": client_id,
                "client_secret": client_secret,
            },
        )
        token_response.raise_for_status()
        token_data = token_response.json()
        _opensky_token = token_data["access_token"]
        expires_in = int(token_data.get("expires_in", 1800))
        _opensky_token_expires_at = time.monotonic() + max(
            60, expires_in - TOKEN_REFRESH_MARGIN
        )
        return _opensky_token


def update_opensky_status(response=None, connection="connected", message=None):
    """Сохраняет статус и заголовки последнего ответа OpenSky."""
    global _opensky_status
    remaining = None
    retry_after = None

    if response is not None:
        raw_remaining = response.headers.get("X-Rate-Limit-Remaining")
        raw_retry = response.headers.get("X-Rate-Limit-Retry-After-Seconds")
        try:
            remaining = int(raw_remaining) if raw_remaining is not None else None
        except (TypeError, ValueError):
            pass
        try:
            retry_after = int(raw_retry) if raw_retry is not None else None
        except (TypeError, ValueError):
            pass

    _opensky_status = {
        "connection": connection,
        "mode": "authenticated" if credentials_configured() else "anonymous",
        "remaining": remaining,
        "retry_after": retry_after,
        "updated": datetime.now(timezone.utc).isoformat(),
        "message": message,
    }


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.get("/api/opensky-status")
def opensky_status():
    # Этот endpoint не делает дополнительный запрос к OpenSky.
    return _opensky_status


@app.get("/api/aircraft")
async def aircraft(
    center_lat: float = Query(52.0),
    center_lon: float = Query(12.0),
    radius_nm: float = Query(100, gt=0, le=500),
):
    global _opensky_token, _opensky_token_expires_at

    radius_m = radius_nm * NM_TO_METERS
    lat_delta = radius_m / 111320
    cos_lat = max(0.01, math.cos(math.radians(center_lat)))
    lon_delta = radius_m / (111320 * cos_lat)
    params = {
        "lamin": max(-90, center_lat - lat_delta),
        "lamax": min(90, center_lat + lat_delta),
        "lomin": max(-180, center_lon - lon_delta),
        "lomax": min(180, center_lon + lon_delta),
    }

    try:
        async with httpx.AsyncClient(timeout=15) as client:
            token = await get_opensky_token(client)
            headers = {"Authorization": f"Bearer {token}"} if token else {}
            response = await client.get(OPENSKY_URL, params=params, headers=headers)

            # При 401 обновляем истёкший токен и повторяем запрос один раз.
            if response.status_code == 401 and token:
                _opensky_token = None
                _opensky_token_expires_at = 0.0
                token = await get_opensky_token(client)
                response = await client.get(
                    OPENSKY_URL,
                    params=params,
                    headers={"Authorization": f"Bearer {token}"},
                )

            if response.status_code == 429:
                update_opensky_status(
                    response,
                    connection="rate_limited",
                    message="OpenSky временно ограничил запросы",
                )
            response.raise_for_status()
            update_opensky_status(response, message="Данные получены")
            payload = response.json()

        planes = []
        for state in payload.get("states") or []:
            if len(state) < 14 or state[5] is None or state[6] is None:
                continue

            latitude = float(state[6])
            longitude = float(state[5])
            distance = distance_meters(
                center_lat, center_lon, latitude, longitude
            )
            if distance > radius_m:
                continue

            planes.append({
                "icao24": state[0],
                "callsign": (state[1] or "").strip() or "Unknown",
                "country": state[2] or "Unknown",
                "longitude": longitude,
                "latitude": latitude,
                "altitude": state[7],
                "on_ground": bool(state[8]),
                "velocity": state[9],
                "heading": state[10],
                "vertical_rate": state[11],
                "squawk": state[14] if len(state) > 14 else None,
            })

        return {
            "source": "opensky",
            "updated": datetime.now(timezone.utc).isoformat(),
            "aircraft": planes,
        }

    except httpx.HTTPStatusError as exc:
        status_code = exc.response.status_code
        if status_code == 429:
            message = "Дневной лимит OpenSky исчерпан. Дождитесь сброса лимита."
            update_opensky_status(
                exc.response, connection="rate_limited", message=message
            )
        elif status_code in (401, 403):
            message = "OpenSky отклонил авторизацию. Проверьте API credentials."
            update_opensky_status(
                exc.response, connection="auth_error", message=message
            )
        else:
            message = f"OpenSky вернул ошибку HTTP {status_code}."
            update_opensky_status(
                exc.response, connection="unavailable", message=message
            )
        return {
            "source": "demo",
            "updated": datetime.now(timezone.utc).isoformat(),
            "message": message,
            "aircraft": [],
        }

    except (httpx.HTTPError, ValueError, KeyError):
        message = "OpenSky временно недоступен. Проверьте подключение и настройки."
        update_opensky_status(connection="unavailable", message=message)
        return {
            "source": "demo",
            "updated": datetime.now(timezone.utc).isoformat(),
            "message": message,
            "aircraft": [],
        }
