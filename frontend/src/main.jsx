import React from "react";
import { createRoot } from "react-dom/client";

import "leaflet/dist/leaflet.css";
import "./style.css";

import {
  MapContainer,
  TileLayer,
  Marker,
  Circle,
  Popup,
  useMap,
} from "react-leaflet";

import L from "leaflet";

const API = import.meta.env.VITE_API_URL;

const CENTER = {
  latitude: 55.7558,
  longitude: 37.6173,
};

const RADIUS_NM = 100;
const RADIUS_METERS = RADIUS_NM * 1852;

const POLL_INTERVAL = 30000;
const ANIMATION_INTERVAL = 200;

// SVG самолёт, изначально направленный на север.
function makePlaneIcon(heading) {
  const rotation = Number.isFinite(heading) ? heading : 0;

  return L.divIcon({
    className: "plane-marker",

    html: `
            <svg
                viewBox="0 0 32 32"
                width="30"
                height="30"
                style="
                    display:block;
                    transform:rotate(${rotation}deg);
                "
            >
                <path
                    d="
                    M16 1
                    L19 12
                    L29 19
                    L29 22
                    L19 19
                    L18 27
                    L22 30
                    L22 31
                    L16 29
                    L10 31
                    L10 30
                    L14 27
                    L13 19
                    L3 22
                    L3 19
                    L13 12
                    Z
                    "
                    fill="#1269bd"
                    stroke="black"
                    stroke-width="1.4"
                />
            </svg>
        `,

    iconSize: [32, 32],
    iconAnchor: [16, 16],
  });
}

// Плавный прогноз положения самолёта.
function predictPosition(plane, elapsed) {
  if (plane.on_ground || plane.velocity == null || plane.heading == null) {
    return plane;
  }

  const seconds = Math.min(elapsed, POLL_INTERVAL / 1000);

  const distance = plane.velocity * seconds;

  const heading = (plane.heading * Math.PI) / 180;

  const lat = plane.latitude + (distance * Math.cos(heading)) / 111320;

  const cosLat = Math.max(0.01, Math.cos((plane.latitude * Math.PI) / 180));

  const lon =
    plane.longitude + (distance * Math.sin(heading)) / (111320 * cosLat);

  return {
    ...plane,
    latitude: lat,
    longitude: lon,
  };
}

function AircraftMap({ planes, onSelect }) {
  const map = useMap();

  React.useEffect(() => {
    map.invalidateSize();
  }, [map]);

  return (
    <>
      {planes.map((plane) => (
        <Marker
          key={plane.icao24}
          position={[plane.latitude, plane.longitude]}
          icon={makePlaneIcon(plane.heading)}
          eventHandlers={{
            click: () => onSelect(plane),
          }}
        >
          <Popup>
            <b>{plane.callsign}</b>
          </Popup>
        </Marker>
      ))}
    </>
  );
}

function App() {
  const [planes, setPlanes] = React.useState([]);

  const [selected, setSelected] = React.useState(null);

  const [source, setSource] = React.useState("Загрузка...");

  const [updated, setUpdated] = React.useState("");

  const [search, setSearch] = React.useState("");

  const [error, setError] = React.useState("");

  const [apiStatus, setApiStatus] = React.useState(null);

  const snapshot = React.useRef({
    planes: [],
    receivedAt: 0,
  });

  // Получаем статус лимита из backend. Этот запрос не расходует кредиты OpenSky.
  async function loadApiStatus() {
    try {
      const response = await fetch(`${API}/api/opensky-status`);
      if (!response.ok) throw new Error("Не удалось получить статус OpenSky");
      setApiStatus(await response.json());
    } catch {
      setApiStatus({
        connection: "unavailable",
        mode: "unknown",
        remaining: null,
        message: "Backend недоступен",
      });
    }
  }

  // Получаем самолёты с backend.
  async function loadAircraft() {
    try {
      const params = new URLSearchParams({
        center_lat: CENTER.latitude,
        center_lon: CENTER.longitude,
        radius_nm: RADIUS_NM,
      });

      const response = await fetch(`${API}/api/aircraft?${params}`);

      if (!response.ok) {
        throw new Error("Ошибка API");
      }

      const data = await response.json();

      snapshot.current = {
        planes: data.aircraft || [],
        receivedAt: Date.now(),
      };

      setPlanes(data.aircraft || []);

      setSource(
        data.source === "opensky"
          ? "OpenSky Network"
          : "Демонстрационный режим",
      );

      setUpdated(new Date(data.updated).toLocaleTimeString());

      setError(data.message || "");
    } catch (e) {
      setSource("Нет соединения с API");

      setError("Проверьте работу FastAPI.");
    } finally {
      loadApiStatus();
    }
  }

  // Первоначальная загрузка и обновление.
  React.useEffect(() => {
    loadAircraft();
    loadApiStatus();

    const timer = setInterval(loadAircraft, POLL_INTERVAL);
    const statusTimer = setInterval(loadApiStatus, 5000);

    return () => {
      clearInterval(timer);
      clearInterval(statusTimer);
    };
  }, []);

  // Анимация движения.
  React.useEffect(() => {
    let frame;
    let lastRender = 0;

    function animate(now) {
      if (now - lastRender >= ANIMATION_INTERVAL) {
        const data = snapshot.current;

        if (data.planes.length) {
          const elapsed = (Date.now() - data.receivedAt) / 1000;

          const movingPlanes = data.planes.map((plane) =>
            predictPosition(plane, elapsed),
          );

          setPlanes(movingPlanes);
        }

        lastRender = now;
      }

      frame = requestAnimationFrame(animate);
    }

    frame = requestAnimationFrame(animate);

    return () => cancelAnimationFrame(frame);
  }, []);

  const filteredPlanes = planes.filter((plane) => {
    const text = `
            ${plane.callsign}
            ${plane.country}
            ${plane.icao24}
        `.toLowerCase();

    return text.includes(search.toLowerCase());
  });

  const selectedPlane = planes.find(
    (plane) => plane.icao24 === selected?.icao24,
  );

  return (
    <main>
      <header>
        <div>
          <div className="brand">
            AIR<span>TRACK</span>
          </div>

          <p>Мониторинг воздушного движения</p>
        </div>

        <div className="header-right">
          <div className="status">{source}</div>

          <div className="api-credits">
            <span className={`api-dot ${apiStatus?.connection || "waiting"}`} />
            <div className="api-credits-info">
              <strong>OpenSky API</strong>
              <span>
                {apiStatus?.remaining !== null && apiStatus?.remaining !== undefined
                  ? `${apiStatus.remaining.toLocaleString("ru-RU")} кредитов осталось`
                  : apiStatus?.connection === "waiting"
                    ? "Ожидание данных"
                    : "Остаток не передан API"}
              </span>
              <small>
                {apiStatus?.mode === "authenticated"
                  ? "OAuth2 · аккаунт подключён"
                  : apiStatus?.mode === "anonymous"
                    ? "Без авторизации"
                    : apiStatus?.message || "Нет связи с backend"}
              </small>
            </div>
          </div>
        </div>
      </header>

      <section className="toolbar">
        <strong>{planes.length} самолётов</strong>

        <span>Радиус {RADIUS_NM} морских миль</span>

        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Поиск самолёта..."
        />

        <button onClick={loadAircraft}>Обновить</button>
      </section>

      {error && <div className="notice">{error}</div>}

      <section className="map-wrap">
        <MapContainer
          center={[CENTER.latitude, CENTER.longitude]}
          zoom={7}
          scrollWheelZoom={true}
        >
          <TileLayer
            attribution="OpenStreetMap"
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />

          <Circle
            center={[CENTER.latitude, CENTER.longitude]}
            radius={RADIUS_METERS}
            pathOptions={{
              color: "#2587e8",
              fillColor: "#2587e8",
              fillOpacity: 0.06,
              weight: 2,
            }}
          />

          <AircraftMap planes={filteredPlanes} onSelect={setSelected} />
        </MapContainer>

        {selectedPlane && (
          <aside className="details">
            <button className="close" onClick={() => setSelected(null)}>
              ×
            </button>

            <div className="eyebrow">AIRCRAFT INFORMATION</div>

            <h2>✈ {selectedPlane.callsign}</h2>

            <p>{selectedPlane.country}</p>

            <div className="grid">
              <div>
                <small>Высота</small>
                <b>{selectedPlane.altitude ?? "—"} м</b>
              </div>

              <div>
                <small>Скорость</small>
                <b>{selectedPlane.velocity ?? "—"} м/с</b>
              </div>

              <div>
                <small>Курс</small>
                <b>{selectedPlane.heading ?? "—"}°</b>
              </div>

              <div>
                <small>Вертикальная скорость</small>
                <b>{selectedPlane.vertical_rate ?? "—"} м/с</b>
              </div>

              <div>
                <small>Широта</small>
                <b>{selectedPlane.latitude.toFixed(4)}</b>
              </div>

              <div>
                <small>Долгота</small>
                <b>{selectedPlane.longitude.toFixed(4)}</b>
              </div>

              <div>
                <small>ICAO24</small>
                <b>{selectedPlane.icao24}</b>
              </div>

              <div>
                <small>Статус</small>
                <b>{selectedPlane.on_ground ? "На земле" : "В полёте"}</b>
              </div>
            </div>
          </aside>
        )}
      </section>

      <footer>
        AirTrack · Обновлено: {updated}· Обновление каждые 10 секунд
      </footer>
    </main>
  );
}

createRoot(document.getElementById("root")).render(<App />);
