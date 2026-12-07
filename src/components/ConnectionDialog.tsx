import { useEffect, useState } from "react";
import { api, Profile } from "../api";
import { AnimatedIcon } from "./AnimatedIcon";
import { IconButton } from "./IconButton";

const empty: Profile = {
  id: "",
  name: "",
  host: "localhost",
  port: 5432,
  database: "postgres",
  user: "postgres",
  production: false,
  savePassword: true,
  remarks: "",
};

type Tab = "general" | "advanced" | "remarks";
type TestState =
  | { kind: "idle" }
  | { kind: "testing" }
  | { kind: "ok"; version: string; ms: number }
  | { kind: "fail"; error: string };

interface Props {
  defaultProduction?: boolean;
  initial?: Profile;
  onClose: () => void;
  onSaved: (p: Profile) => void;
}

export function ConnectionDialog({ initial, defaultProduction = false, onClose, onSaved }: Props) {
  const [p, setP] = useState<Profile>(initial ? { ...empty, ...initial } : { ...empty, production: defaultProduction });
  const [password, setPassword] = useState("");
  const [tab, setTab] = useState<Tab>("general");
  const [test, setTest] = useState<TestState>({ kind: "idle" });
  const [error, setError] = useState("");
  const [uriOpen, setUriOpen] = useState(false);
  const [uri, setUri] = useState("");
  const editing = !!initial;

  const set = <K extends keyof Profile>(k: K, v: Profile[K]) => {
    setP((prev) => ({ ...prev, [k]: v }));
    if (test.kind !== "testing") setTest({ kind: "idle" });
  };

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  // Editing with an empty password field keeps (and tests with) the stored one.
  const typedPassword = () => (editing && !password ? undefined : password);

  async function runTest() {
    setTest({ kind: "testing" });
    try {
      const r = await api.testConnection(p, typedPassword());
      setTest({ kind: "ok", version: r.version.split(",")[0], ms: r.elapsedMs });
    } catch (e) {
      setTest({ kind: "fail", error: String(e) });
    }
  }

  async function save() {
    try {
      const saved = await api.saveProfile(
        { ...p, name: p.name.trim() || `${p.user}@${p.host}/${p.database}` },
        typedPassword(),
      );
      onSaved(saved);
    } catch (e) {
      setError(String(e));
    }
  }

  function applyUri() {
    try {
      const u = new URL(uri.trim().replace(/^postgres(ql)?:/, "http:"));
      setP((prev) => ({
        ...prev,
        host: decodeURIComponent(u.hostname) || prev.host,
        port: Number(u.port) || 5432,
        database: decodeURIComponent(u.pathname.replace(/^\//, "")) || prev.database,
        user: decodeURIComponent(u.username) || prev.user,
      }));
      if (u.password) setPassword(decodeURIComponent(u.password));
      setUriOpen(false);
      setUri("");
      setError("");
      setTest({ kind: "idle" });
    } catch {
      setError("URI inválida. Formato: postgresql://usuario:senha@host:5432/banco");
    }
  }

  const status = test.kind === "testing" ? "testing" : test.kind === "ok" ? "ok" : test.kind === "fail" ? "fail" : "";

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal conn-dialog" role="dialog" aria-label="Nova conexão" onClick={(e) => e.stopPropagation()}>
        <header className="cd-title">
          <span>{editing ? `Editar conexão — ${initial!.name}` : "Nova conexão (PostgreSQL)"}</span>
          <IconButton label="Fechar" icon="x" size={15} onClick={onClose} />
        </header>

        <nav className="cd-tabs" role="tablist">
          {([["general", "Geral"], ["advanced", "Avançado"], ["remarks", "Observações"]] as const).map(([id, label]) => (
            <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? "active" : ""} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </nav>

        <div className="cd-body">
          <div className={`cd-diagram ${status}`} aria-live="polite">
            <div className="cd-node">
              <img src="/kavry.svg" alt="" />
              <span>Kavry</span>
            </div>
            <div className="cd-link"><i /></div>
            <div className="cd-node">
              <svg width="46" height="46" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <ellipse cx="12" cy="5" rx="9" ry="3" /><path d="M3 5v14a9 3 0 0 0 18 0V5" /><path d="M3 12a9 3 0 0 0 18 0" />
              </svg>
              <span>Banco de dados</span>
            </div>
          </div>

          {tab === "general" && (
            <div className="cd-form">
              <label htmlFor="cd-name">Nome da conexão:</label>
              <input id="cd-name" autoFocus value={p.name} onChange={(e) => set("name", e.target.value)} placeholder={`${p.user}@${p.host}/${p.database}`} />
              <span className="cd-gap" />

              <label htmlFor="cd-host">Host:</label>
              <input id="cd-host" value={p.host} onChange={(e) => set("host", e.target.value)} />

              <label htmlFor="cd-port">Porta:</label>
              <input id="cd-port" className="cd-port" inputMode="numeric" value={p.port}
                onChange={(e) => set("port", Number(e.target.value.replace(/\D/g, "")) || 0)} />

              <label htmlFor="cd-db">Banco inicial:</label>
              <input id="cd-db" value={p.database} onChange={(e) => set("database", e.target.value)} />

              <label htmlFor="cd-user">Usuário:</label>
              <input id="cd-user" className="cd-half" value={p.user} onChange={(e) => set("user", e.target.value)} />

              <label htmlFor="cd-pass">Senha:</label>
              <input id="cd-pass" className="cd-half" type="password" value={password}
                onChange={(e) => { setPassword(e.target.value); setTest({ kind: "idle" }); }}
                placeholder={editing && p.savePassword ? "••••••  (mantida)" : ""} />

              <span />
              <label className="cd-check">
                <input type="checkbox" checked={p.savePassword} onChange={(e) => set("savePassword", e.target.checked)} />
                Salvar senha
              </label>
            </div>
          )}

          {tab === "advanced" && (
            <div className="cd-form">
              <span />
              <label className="cd-check">
                <input type="checkbox" checked={p.production} onChange={(e) => set("production", e.target.checked)} />
                Conexão de produção (só consultas de leitura)
              </label>
              <span />
              <p className="muted cd-hint">
                Em produção o Kavry bloqueia INSERT, UPDATE, DELETE e DDL vindos do editor e marca a conexão em vermelho.
              </p>
            </div>
          )}

          {tab === "remarks" && (
            <div className="cd-remarks">
              <textarea value={p.remarks} onChange={(e) => set("remarks", e.target.value)}
                placeholder="Anotações sobre esta conexão (cliente, ambiente, cuidados…)" />
            </div>
          )}

          {test.kind === "ok" && (
            <div className="cd-result ok"><AnimatedIcon name="check" size={16} />Conexão bem-sucedida em {test.ms} ms · {test.version}</div>
          )}
          {test.kind === "fail" && <div className="cd-result fail">Falha na conexão: {test.error}</div>}
          {error && <div className="cd-result fail">{error}</div>}

          {uriOpen && (
            <div className="cd-uri">
              <input autoFocus value={uri} onChange={(e) => setUri(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && applyUri()}
                placeholder="postgresql://usuario:senha@host:5432/banco" />
              <button onClick={applyUri}>Aplicar</button>
              <button onClick={() => { setUriOpen(false); setUri(""); }}>Cancelar</button>
            </div>
          )}
        </div>

        <footer className="cd-foot">
          <button onClick={runTest} disabled={test.kind === "testing"}>
            {test.kind === "testing" ? "Testando…" : "Testar conexão"}
          </button>
          <button onClick={() => setUriOpen((v) => !v)}>URI…</button>
          <span className="spacer" />
          <button className="primary" onClick={save}>OK</button>
          <button onClick={onClose}>Cancelar</button>
        </footer>
      </div>
    </div>
  );
}
