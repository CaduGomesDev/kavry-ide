import { useEffect, useState, type ReactNode } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { version as bundledVersion } from "../../package.json";

const localClock = new Intl.DateTimeFormat("pt-BR", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const utcClock = new Intl.DateTimeFormat("pt-BR", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
});

export function AppFooter({ children }: { children: ReactNode }) {
  const [now, setNow] = useState(() => new Date());
  const [version, setVersion] = useState(bundledVersion);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    void getVersion().then(setVersion, () => {});
    return () => window.clearInterval(timer);
  }, []);

  const offset = -now.getTimezoneOffset();
  const hours = Math.floor(Math.abs(offset) / 60);
  const minutes = Math.abs(offset) % 60;
  const zone = offset === 0
    ? "GMT"
    : `GMT${offset < 0 ? "-" : "+"}${hours}${minutes ? `:${String(minutes).padStart(2, "0")}` : ""}`;

  return (
    <footer className="app-footer">
      <span>Kavry LTDA © {now.getFullYear()}</span>
      <div className="app-footer-clocks">
        <span>Você <time>{localClock.format(now)}</time> {zone}</span>
        <span className="app-footer-offset" aria-label={`Diferença de ${hours} horas e ${minutes} minutos`}>
          <span aria-hidden="true">{hours}h{minutes ? ` ${minutes}min` : ""}</span>
          <span aria-hidden="true">⟵┼┼⟶</span>
        </span>
        <span data-tooltip="Horário UTC calculado pelo relógio do dispositivo">
          Servidor <time>{utcClock.format(now)}</time> UTC
        </span>
      </div>
      <div className="app-footer-meta">
        {children}
        <code>v{version}</code>
      </div>
    </footer>
  );
}
