import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { check, Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { CHANGELOG } from "../changelog";
import { AnimatedIcon } from "./AnimatedIcon";

type State =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "latest" }
  | { kind: "available"; update: Update }
  | { kind: "downloading"; pct: number | null }
  | { kind: "ready" }
  | { kind: "error"; message: string };

export function VersionsPanel() {
  const [version, setVersion] = useState("");
  const [state, setState] = useState<State>({ kind: "idle" });

  useEffect(() => {
    getVersion().then(setVersion).catch(() => {});
    verify();
  }, []);

  async function verify() {
    setState({ kind: "checking" });
    try {
      const update = await check();
      setState(update ? { kind: "available", update } : { kind: "latest" });
    } catch (e) {
      setState({ kind: "error", message: String(e) });
    }
  }

  async function install(update: Update) {
    let total = 0;
    let done = 0;
    setState({ kind: "downloading", pct: null });
    try {
      await update.downloadAndInstall((ev) => {
        if (ev.event === "Started") total = ev.data.contentLength ?? 0;
        if (ev.event === "Progress") {
          done += ev.data.chunkLength;
          setState({ kind: "downloading", pct: total ? Math.round((done / total) * 100) : null });
        }
      });
      setState({ kind: "ready" });
      await relaunch();
    } catch (e) {
      setState({ kind: "error", message: String(e) });
    }
  }

  return (
    <div className="versions">
      <div className="versions-current">
        <div>
          <span className="muted">Versão instalada</span>
          <strong>v{version || "…"}</strong>
        </div>
        <span className="spacer" />
        {state.kind === "checking" && <span className="muted">Verificando…</span>}
        {state.kind === "latest" && <span className="versions-ok"><AnimatedIcon name="check" size={14} />Você está na versão mais recente</span>}
        {state.kind === "downloading" && <span className="muted">Baixando{state.pct !== null ? ` ${state.pct}%` : "…"}</span>}
        {state.kind === "ready" && <span className="muted">Reiniciando…</span>}
        {(state.kind === "idle" || state.kind === "latest" || state.kind === "error") && (
          <button className="ai-hover" onClick={verify}><AnimatedIcon name="refresh" size={14} />Verificar atualizações</button>
        )}
      </div>

      {state.kind === "available" && (
        <div className="versions-new">
          <div>
            <strong>Nova versão disponível: v{state.update.version}</strong>
            {state.update.body && <p className="muted">{state.update.body}</p>}
          </div>
          <button className="primary" onClick={() => install(state.update)}>
            <AnimatedIcon name="download" size={14} />Atualizar e reiniciar
          </button>
        </div>
      )}

      {state.kind === "downloading" && (
        <div className="versions-bar"><i style={{ width: `${state.pct ?? 30}%` }} /></div>
      )}

      {state.kind === "error" && (
        <div className="cd-result fail">Não foi possível verificar atualizações: {state.message}</div>
      )}

      <div className="versions-history">
        {CHANGELOG.map((v) => (
          <div key={v.version} className="versions-item">
            <div className="versions-item-head">
              <strong>v{v.version}</strong>
              {v.version === version && <span className="versions-tag">instalada</span>}
              <span className="spacer" />
              <span className="muted">{new Date(v.date + "T12:00:00").toLocaleDateString("pt-BR")}</span>
            </div>
            <ul>{v.notes.map((n) => <li key={n}>{n}</li>)}</ul>
          </div>
        ))}
      </div>
    </div>
  );
}
