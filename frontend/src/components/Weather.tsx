import { useEffect, useState } from "react";

/** Current weather in the title bar. Free APIs, no key:
 *  ipwho.is (approximate location from the IP) + Open-Meteo (forecast). */

interface Now { temp: number; code: number; day: boolean; city: string }

const CACHE = "kavry.weather.loc";
const REFRESH_MS = 15 * 60 * 1000;

type Loc = { lat: number; lon: number; city: string };

/** Asks the OS/webview for permission to use the device location. */
function gpsLocation(): Promise<Loc> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error("sem geolocalização"));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude, city: "" }),
      reject,
      { timeout: 10000, maximumAge: 60 * 60 * 1000 },
    );
  });
}

/** Approximate location from the IP, trying several free providers. */
async function ipLocation(): Promise<Loc> {
  const providers: Array<() => Promise<Loc>> = [
    async () => {
      const j = await (await fetch("https://get.geojs.io/v1/ip/geo.json")).json();
      return { lat: +j.latitude, lon: +j.longitude, city: j.city ?? "" };
    },
    async () => {
      const j = await (await fetch("https://ipapi.co/json/")).json();
      return { lat: j.latitude, lon: j.longitude, city: j.city ?? "" };
    },
    async () => {
      const j = await (await fetch("https://ipwho.is/?fields=success,latitude,longitude,city")).json();
      if (!j.success) throw new Error("ipwho.is");
      return { lat: j.latitude, lon: j.longitude, city: j.city ?? "" };
    },
  ];
  for (const p of providers) {
    try {
      const loc = await p();
      if (Number.isFinite(loc.lat) && Number.isFinite(loc.lon)) return loc;
    } catch { /* next */ }
  }
  throw new Error("sem localização");
}

async function location(askPermission = false): Promise<Loc> {
  const saved = localStorage.getItem(CACHE);
  if (saved && !askPermission) return JSON.parse(saved);
  let loc: Loc;
  try {
    loc = await gpsLocation();
    // GPS gives no city name; borrow it from the IP lookup when possible.
    try { loc.city = (await ipLocation()).city; } catch { /* sem cidade */ }
  } catch {
    loc = await ipLocation();
  }
  localStorage.setItem(CACHE, JSON.stringify(loc));
  return loc;
}

async function fetchNow(askPermission = false): Promise<Now> {
  const { lat, lon, city } = await location(askPermission);
  const r = await fetch(
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code,is_day&timezone=auto`,
  );
  const c = (await r.json()).current;
  return { temp: c.temperature_2m, code: c.weather_code, day: c.is_day === 1, city };
}

/** WMO weather code → emoji and description. */
function describe(code: number, day: boolean): [string, string] {
  if (code === 0) return [day ? "☀️" : "🌙", "Céu limpo"];
  if (code <= 2) return [day ? "🌤️" : "☁️", "Parcialmente nublado"];
  if (code === 3) return ["☁️", "Nublado"];
  if (code <= 48) return ["🌫️", "Neblina"];
  if (code <= 57) return ["🌦️", "Garoa"];
  if (code <= 67) return ["🌧️", "Chuva"];
  if (code <= 77) return ["❄️", "Neve"];
  if (code <= 82) return ["🌧️", "Pancadas de chuva"];
  if (code <= 86) return ["🌨️", "Neve"];
  return ["⛈️", "Tempestade"];
}

export function Weather() {
  const [now, setNow] = useState<Now | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = () => fetchNow()
      .then((n) => { if (alive) { setNow(n); setError(false); } })
      .catch(() => alive && setError(true));
    load();
    const t = window.setInterval(load, REFRESH_MS);
    return () => { alive = false; window.clearInterval(t); };
  }, []);

  const allow = () => {
    setError(false);
    fetchNow(true)
      .then((n) => { setNow(n); setError(false); })
      .catch(() => setError(true));
  };

  if (!now) {
    if (error) {
      return (
        <button type="button" className="tb-weather muted" style={{ cursor: "pointer", background: "none", border: 0 }}
          onClick={allow} data-tooltip="Clima indisponível — clique para permitir o acesso à localização">
          📍 Permitir clima
        </button>
      );
    }
    return <span className="tb-weather muted" data-tooltip="Carregando clima…">…</span>;
  }
  const [icon, label] = describe(now.code, now.day);
  return (
    <span className="tb-weather" data-tooltip={`${label}${now.city ? ` · ${now.city}` : ""} · atualiza a cada 15 min`}>
      <span className="tb-weather-icon">{icon}</span>
      {Math.round(now.temp)}°C
    </span>
  );
}
