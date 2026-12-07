import { useEffect, useState } from "react";

/** Current weather in the title bar. Free APIs, no key:
 *  ipwho.is (approximate location from the IP) + Open-Meteo (forecast). */

interface Now { temp: number; code: number; day: boolean; city: string }

const CACHE = "kavry.weather.loc";
const REFRESH_MS = 15 * 60 * 1000;

async function location(): Promise<{ lat: number; lon: number; city: string }> {
  const saved = localStorage.getItem(CACHE);
  if (saved) return JSON.parse(saved);
  const r = await fetch("https://ipwho.is/?fields=success,latitude,longitude,city");
  const j = await r.json();
  if (!j.success) throw new Error("sem localização");
  const loc = { lat: j.latitude, lon: j.longitude, city: j.city ?? "" };
  localStorage.setItem(CACHE, JSON.stringify(loc));
  return loc;
}

async function fetchNow(): Promise<Now> {
  const { lat, lon, city } = await location();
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

  if (!now) {
    return <span className="tb-weather muted" title={error ? "Clima indisponível" : "Carregando clima…"}>{error ? "—" : "…"}</span>;
  }
  const [icon, label] = describe(now.code, now.day);
  return (
    <span className="tb-weather" title={`${label}${now.city ? ` · ${now.city}` : ""} · atualiza a cada 15 min`}>
      <span className="tb-weather-icon">{icon}</span>
      {Math.round(now.temp)}°C
    </span>
  );
}
