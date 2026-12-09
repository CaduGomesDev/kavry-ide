import { appDialog } from "./AppDialog";
import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";
import { api, Profile } from "../api";

interface Props {
  profile: Profile;
  mode: "backup" | "restore";
  onClose: () => void;
  /** Called after a restore, to refresh the tree. */
  onRestored: () => void;
}

interface Progress { step: string; done: number; total: number }

const fmtBytes = (n: number) => (n > 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);

/** Backup to a .sql file (pg_dump plain format) or restore one, with progress. */
export function BackupDialog({ profile, mode, onClose, onRestored }: Props) {
  const [schemas, setSchemas] = useState<string[]>([]);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [withData, setWithData] = useState(true);
  const [file, setFile] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [result, setResult] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (mode !== "backup") return;
    api.listSchemas(profile.id).then((s) => {
      setSchemas(s);
      setChosen(new Set(s.filter((x) => x === "public" || s.length <= 3)));
    }).catch((e) => setError(String(e)));
  }, [profile.id, mode]);

  useEffect(() => {
    const un = listen<Progress>("backup://progress", (e) => setProgress(e.payload));
    return () => { un.then((f) => f()); };
  }, []);

  async function pick() {
    const stamp = new Date().toISOString().slice(0, 16).replace(/[T:]/g, "-");
    const p = mode === "backup"
      ? await save({ defaultPath: `${profile.database}-${stamp}.sql`, filters: [{ name: "SQL", extensions: ["sql"] }] })
      : await open({ multiple: false, filters: [{ name: "SQL", extensions: ["sql"] }] });
    if (typeof p === "string") setFile(p);
  }

  async function run() {
    setError(""); setResult(""); setProgress(null);
    if (!file) return setError("Escolha o arquivo.");
    if (mode === "restore" && !(await appDialog.confirm(`Restaurar ${file} em "${profile.name}"?\n\nOs objetos do arquivo serão criados neste banco. Se algum já existir, nada é aplicado.`))) return;
    setBusy(true);
    try {
      if (mode === "backup") {
        const s = await api.backupDatabase(profile.id, [...chosen], file, withData);
        setResult(`Backup concluído: ${s.tables} tabela(s), ${s.rows} linha(s), ${fmtBytes(s.bytes)}.`);
      } else {
        const n = await api.restoreDatabase(profile.id, file);
        setResult(`Restauração concluída: ${n} comando(s) aplicados.`);
        onRestored();
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  const pct = progress && progress.total ? Math.round((progress.done / progress.total) * 100) : 0;

  return (
    <div className="modal-backdrop" onClick={() => !busy && onClose()}>
      <div className="modal bk" role="dialog" aria-label={mode === "backup" ? "Backup" : "Restaurar"} onClick={(e) => e.stopPropagation()}>
        <h2>{mode === "backup" ? "Backup" : "Restaurar"} · {profile.name}</h2>
        <p className="muted">
          {mode === "backup"
            ? "Gera um arquivo .sql com a estrutura e os dados (formato do pg_dump: também roda com psql -f)."
            : "Aplica um arquivo .sql do Kavry ou do pg_dump (formato texto) numa transação: tudo ou nada."}
        </p>
        {mode === "backup" && (
          <>
            <div className="bk-schemas">
              {schemas.map((s) => (
                <label key={s} className="cd-check">
                  <input type="checkbox" checked={chosen.has(s)} onChange={(e) => {
                    const n = new Set(chosen); if (e.target.checked) n.add(s); else n.delete(s); setChosen(n);
                  }} />{s}
                </label>
              ))}
            </div>
            <label className="cd-check"><input type="checkbox" checked={withData} onChange={(e) => setWithData(e.target.checked)} />Incluir os dados (sem isso, só a estrutura)</label>
          </>
        )}
        <div className="bk-file">
          <input readOnly value={file} placeholder={mode === "backup" ? "Onde salvar…" : "Arquivo .sql…"} onClick={pick} />
          <button onClick={pick} disabled={busy}>Escolher…</button>
        </div>
        {(busy || progress) && (
          <div className="bk-progress">
            <div className="plan-bar"><i style={{ width: `${pct}%` }} /></div>
            <small className="muted">{progress?.step ?? "começando…"} {progress?.total ? `(${progress.done}/${progress.total})` : ""}</small>
          </div>
        )}
        {error && <div className="cd-result fail">{error}</div>}
        {result && <div className="cd-result ok">{result}</div>}
        <div className="actions">
          <button onClick={onClose} disabled={busy}>{result ? "Fechar" : "Cancelar"}</button>
          <button className="primary" onClick={run} disabled={busy || !file || (mode === "backup" && chosen.size === 0) || profile.production && mode === "restore"}
            data-tooltip={profile.production && mode === "restore" ? "Conexão de produção: restauração bloqueada" : undefined}>
            {busy ? "Trabalhando…" : mode === "backup" ? "Fazer backup" : "Restaurar"}
          </button>
        </div>
      </div>
    </div>
  );
}
