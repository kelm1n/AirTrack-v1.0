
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

// Демонстрационные самолёты.
const DEMO_AIRCRAFT = [
  ["AFL102", "Aeroflot", 9500, 235],
  ["SBI245", "S7 Airlines", 10800, 220],
  ["UTR531", "UTair", 8700, 210],
  ["RVL721", "Rossiya", 11200, 240],
  ["AFL305", "Aeroflot", 9800, 225],
  ["SDM412", "Rossiya", 7600, 205],
  ["AFL817", "Aeroflot", 10500, 230],
  ["SBI618", "S7 Airlines", 9200, 215],
  ["UTR204", "UTair", 6800, 195],
  ["AFL927", "Aeroflot", 11500, 245],
  ["SDM153", "Rossiya", 8300, 210],
  ["SBI702", "S7 Airlines", 10200, 225],
  ["AFL441", "Aeroflot", 9400, 220],
  ["UTR866", "UTair", 7200, 200],
  ["SDM319", "Rossiya", 10900, 235],
  ["AFL550", "Aeroflot", 8900, 215],
  ["SBI930", "S7 Airlines", 9900, 230],
  ["UTR117", "UTair", 8100, 205],
  ["AFL663", "Aeroflot", 11700, 240],
  ["SDM284", "Rossiya", 6500, 190],
];

const SCENARIOS = {
  calm: {
    label: "Спокойное небо",
    count: 6,
    radius: 40,
  },
  busy: {
    label: "Загруженное небо",
    count: 20,
    radius: 65,
  },
  airport: {
    label: "Аэропорт",
    count: 12,
    radius: 25,
  },
};

// SVG самолёт.
function makePlaneIcon(heading) {
  const rotation = Number.isFinite(heading) ? heading : 0;

  return L.divIcon({
    className: "plane-marker",
    html: `
      <svg viewBox="0 0 32 32" width="30" height="30"
           style="display:block;transform:rotate(${rotation}deg)">
        <path
          d="M16 1 L19 12 L29 19 L29 22 L19 19 L18 27
             L22 30 L22 31 L16 29 L10 31 L10 30
             L14 27 L13 19 L3 22 L3 19 L13 12 Z"
          fill="#1269bd"
          stroke="white"
          stroke-width="1.4"
          stroke-linejoin="round"
        />
      </svg>
    `,
    iconSize: [32, 32],
    iconAnchor: [16, 16],
  });
}

// Создание искусственного движения самолётов по круговым маршрутам.
// Это симуляция, а не реальные полётные данные.
function makeDemoPlanes(scenario, elapsed) {
  const settings = SCENARIOS[scenario];

  return DEMO_AIRCRAFT.slice(0, settings.count).map(
    (aircraft, index) => {
      const [callsign, country, altitude, velocity] = aircraft;

      const angleOffset = (index / settings.count) * Math.PI * 2;
      const direction = index % 2 === 0 ? 1 : -1;

      const radius =
        scenario === "airport"
          ? 5 + (index % 5) * 4
          : 10 + (index % 7) * (settings.radius / 8);

      const angle =
        angleOffset +
        direction * (velocity / (radius * 1852)) * elapsed;

      const latitude =
        CENTER.latitude + (radius / 60) * Math.cos(angle);

      const longitude =
        CENTER.longitude +
        (radius / (60 * Math.cos((CENTER.latitude * Math.PI) / 180))) *
          Math.sin(angle);

      const heading =
        (Math.atan2(
          direction * Math.cos(angle),
          -direction * Math.sin(angle),
        ) *
          180) /
        Math.PI;

      const onGround =
        scenario === "airport" && index % 5 === 0;

      return {
        icao24: `demo${String(index).padStart(4, "0")}`,
        callsign,
        country,
        latitude,
        longitude,
        altitude: onGround ? 0 : altitude,
        velocity: onGround ? 0 : velocity,
        heading: onGround ? 0 : (heading + 360) % 360,
        vertical_rate: onGround ? 0 : index % 2 === 0 ? 2.5 : -1.5,
        on_ground: onGround,
      };
    },
  );
}

// Прогноз реального положения между запросами API.
function predictPosition(plane, elapsed) {
  if (
    plane.on_ground ||
    plane.velocity == null ||
    plane.heading == null
  ) {
    return plane;
  }

  const seconds = Math.min(elapsed, POLL_INTERVAL / 1000);
  const distance = plane.velocity * seconds;
  const heading = (plane.heading * Math.PI) / 180;

  const lat =
    plane.latitude + (distance * Math.cos(heading)) / 111320;

  const cosLat = Math.max(
    0.01,
    Math.cos((plane.latitude * Math.PI) / 180),
  );

  const lon =
    plane.longitude +
    (distance * Math.sin(heading)) / (111320 * cosLat);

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
  // DEMO включён по умолчанию.
  const [mode, setMode] = React.useState("demo");

  const [scenario, setScenario] = React.useState("busy");

  const [planes, setPlanes] = React.useState([]);

  const [selected, setSelected] = React.useState(null);

  const [source, setSource] = React.useState("Демонстрационный режим");

  const [updated, setUpdated] = React.useState("");

  const [search, setSearch] = React.useState("");

  const [error, setError] = React.useState(
    "Демонстрационные данные. Позиции самолётов смоделированы.",
  );

  const [apiStatus, setApiStatus] = React.useState(null);

  const snapshot = React.useRef({
    planes: [],
    receivedAt: 0,
  });

  // Статус OpenSky. Вызывается только в LIVE.
  async function loadApiStatus() {
    if (!API) return;

    try {
      const response = await fetch(`${API}/api/opensky-status`);

      if (!response.ok) {
        throw new Error("Ошибка статуса");
      }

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

  // Загрузка настоящих данных.
  async function loadAircraft() {
    if (!API) {
      setError("Не задан адрес backend в VITE_API_URL.");
      return;
    }

    try {
      const params = new URLSearchParams({
        center_lat: CENTER.latitude,
        center_lon: CENTER.longitude,
        radius_nm: RADIUS_NM,
      });

      const response = await fetch(
        `${API}/api/aircraft?${params}`,
      );

      if (!response.ok) {
        throw new Error("Ошибка API");
      }

      const data = await response.json();

      const aircraft = data.aircraft || [];

      snapshot.current = {
        planes: aircraft,
        receivedAt: Date.now(),
      };

      setPlanes(aircraft);

      setSource(
        data.source === "opensky"
          ? "OpenSky Network"
          : "Демонстрационный режим",
      );

      setUpdated(
        data.updated
          ? new Date(data.updated).toLocaleTimeString()
          : new Date().toLocaleTimeString(),
      );

      setError(data.message || "");
    } catch {
      setSource("Ошибка подключения");
      setError("Не удалось получить данные с backend.");
    }

    loadApiStatus();
  }

  // LIVE: запросы к backend.
  React.useEffect(() => {
    if (mode !== "live") return;

    loadAircraft();
    loadApiStatus();

    const timer = setInterval(loadAircraft, POLL_INTERVAL);
    const statusTimer = setInterval(loadApiStatus, 15000);

    return () => {
      clearInterval(timer);
      clearInterval(statusTimer);
    };
  }, [mode]);

  // DEMO: искусственные самолёты и их движение.
  React.useEffect(() => {
    if (mode !== "demo") return;

    const startedAt = Date.now();

    setSource("Демонстрационный режим");
    setError(
      "ДЕМО: самолёты и их позиции смоделированы и не являются реальными данными.",
    );
    setApiStatus(null);

    function animate() {
      const elapsed = (Date.now() - startedAt) / 1000;

      const demoPlanes = makeDemoPlanes(scenario, elapsed);

      setPlanes(demoPlanes);
      setUpdated(new Date().toLocaleTimeString());
    }

    animate();

    const timer = setInterval(animate, ANIMATION_INTERVAL);

    return () => clearInterval(timer);
  }, [mode, scenario]);

  // Анимация настоящих самолётов между обновлениями API.
  React.useEffect(() => {
    if (mode !== "live") return;

    let frame;
    let lastRender = 0;

    function animate(now) {
      if (now - lastRender >= ANIMATION_INTERVAL) {
        const data = snapshot.current;

        if (data.planes.length) {
          const elapsed =
            (Date.now() - data.receivedAt) / 1000;

          setPlanes(
            data.planes.map((plane) =>
              predictPosition(plane, elapsed),
            ),
          );
        }

        lastRender = now;
      }

      frame = requestAnimationFrame(animate);
    }

    frame = requestAnimationFrame(animate);

    return () => cancelAnimationFrame(frame);
  }, [mode]);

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
            <span
              className={`api-dot ${
                mode === "demo"
                  ? "demo"
                  : apiStatus?.connection || "waiting"
              }`}
            />

            <div className="api-credits-info">
              <strong>OpenSky API</strong>

              <span>
                {mode === "demo"
                  ? "API-запросы отключены"
                  : apiStatus?.remaining != null
                    ? `${apiStatus.remaining.toLocaleString("ru-RU")} кредитов осталось`
                    : "Остаток не передан API"}
              </span>

              <small>
                {mode === "demo"
                  ? "Используются искусственные данные"
                  : apiStatus?.mode === "authenticated"
                    ? "OAuth2 · аккаунт подключён"
                    : apiStatus?.mode === "anonymous"
                      ? "Без авторизации"
                      : apiStatus?.message || "Нет связи с backend"}
              </small>
            </div>
          </div>
        </div>
      </header>

      <section
        className="toolbar"
        style={{ flexWrap: "wrap" }}
      >
        <strong>{planes.length} самолётов</strong>

        <span>Радиус {RADIUS_NM} морских миль</span>

        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Поиск самолёта..."
        />

        <button
          onClick={() => {
            if (mode === "live") {
              loadAircraft();
            } else {
              setUpdated(new Date().toLocaleTimeString());
            }
          }}
        >
          Обновить
        </button>
      </section>

      {/* Переключение режимов */}
      <section
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: "10px",
          marginBottom: "14px",
        }}
      >
        <button
          onClick={() => {
            setSelected(null);
            setMode("demo");
          }}
          style={{
            background: mode === "demo" ? "#15803d" : "#64748b",
            color: "white",
            border: 0,
            borderRadius: "9px",
            padding: "11px 18px",
            fontWeight: 700,
            cursor: "pointer",
          }}
        >
          DEMO
        </button>

        <button
          onClick={() => {
            setSelected(null);
            setMode("live");
          }}
          style={{
            background: mode === "live" ? "#1976d2" : "#64748b",
            color: "white",
            border: 0,
            borderRadius: "9px",
            padding: "11px 18px",
            fontWeight: 700,
            cursor: "pointer",
          }}
        >
          LIVE
        </button>

        {mode === "demo" && (
          <select
            value={scenario}
            onChange={(e) => {
              setSelected(null);
              setScenario(e.target.value);
            }}
            style={{
              padding: "11px 14px",
              border: "1px solid #dce4ee",
              borderRadius: "9px",
              background: "white",
              fontSize: "14px",
            }}
          >
            <option value="calm">Спокойное небо</option>
            <option value="busy">Загруженное небо</option>
            <option value="airport">Аэропорт</option>
          </select>
        )}

        {mode === "demo" && (
          <strong style={{ color: "#15803d", fontSize: "13px" }}>
            DEMO · Без расхода кредитов OpenSky
          </strong>
        )}
      </section>

      {error && (
        <div className="notice">
          {error}
        </div>
      )}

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

          <AircraftMap
            planes={filteredPlanes}
            onSelect={setSelected}
          />
        </MapContainer>

        {selectedPlane && (
          <aside className="details">
            <button
              className="close"
              onClick={() => setSelected(null)}
            >
              ×
            </button>

            <div className="eyebrow">
              {mode === "demo"
                ? "DEMO AIRCRAFT"
                : "AIRCRAFT INFORMATION"}
            </div>

            <h2>✈ {selectedPlane.callsign}</h2>

            <p className="country">
              {selectedPlane.country}
            </p>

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
                <b>{selectedPlane.heading?.toFixed(0) ?? "—"}°</b>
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
                <b>
                  {selectedPlane.on_ground
                    ? "На земле"
                    : "В полёте"}
                </b>
              </div>
            </div>

            {mode === "demo" && (
              <p style={{ color: "#b45309", fontSize: "12px" }}>
                Демонстрационные данные
              </p>
            )}
          </aside>
        )}
      </section>

      <footer>
        AirTrack · Обновлено: {updated} ·{" "}
        {mode === "demo"
          ? "Демонстрационный режим"
          : "Обновление API каждые 30 секунд"}
      </footer>
    </main>
  );
}

createRoot(document.getElementById("root")).render(<App />);
