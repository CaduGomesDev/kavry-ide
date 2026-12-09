import { useEffect, useState } from "react";
import { api, defaultSsh, Profile, SshConfig } from "../api";
import { AnimatedIcon } from "./AnimatedIcon";
import { IconButton } from "./IconButton";
import { DbIcon, DB_ENGINES } from "./DbIcons";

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
  ssh: defaultSsh,
  sslMode: "prefer",
};

type Tab = "general" | "advanced" | "ssh" | "remarks";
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
  const [p, setP] = useState<Profile>(
    initial ? { ...empty, ...initial, ssh: { ...defaultSsh, ...initial.ssh } } : { ...empty, production: defaultProduction },
  );
  const [password, setPassword] = useState("");
  const [sshSecret, setSshSecret] = useState("");
  const [tab, setTab] = useState<Tab>("general");
  const [test, setTest] = useState<TestState>({ kind: "idle" });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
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

  const setSsh = <K extends keyof SshConfig>(k: K, v: SshConfig[K]) => {
    setP((prev) => ({ ...prev, ssh: { ...prev.ssh, [k]: v } }));
    if (test.kind !== "testing") setTest({ kind: "idle" });
  };

  // Editing with an empty field keeps (and tests with) the stored secret.
  const typedPassword = () => (editing && !password ? undefined : password);
  const typedSshSecret = () => (editing && !sshSecret ? undefined : sshSecret);

  async function runTest() {
    setTest({ kind: "testing" });
    try {
      const r = await api.testConnection(p, typedPassword(), typedSshSecret());
      // Pin the SSH server key seen in the test (trust on first use).
      if (r.sshHostKey && !p.ssh.hostKey) setP((prev) => ({ ...prev, ssh: { ...prev.ssh, hostKey: r.sshHostKey! } }));
      setTest({ kind: "ok", version: r.version.split(",")[0], ms: r.elapsedMs });
    } catch (e) {
      setTest({ kind: "fail", error: String(e) });
    }
  }

  async function save() {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      const saved = await api.saveProfile(
        { ...p, name: p.name.trim() || `${p.user}@${p.host}/${p.database}`, savePassword: true, ssh: { ...p.ssh, saveSecret: true } },
        typedPassword(),
        typedSshSecret(),
      );
      if (Boolean(saved.allowProductionWrites) !== Boolean(p.allowProductionWrites)) {
        setError("O Kavry em execução não confirmou a permissão de edição. Abra a versão atualizada e tente novamente.");
        return;
      }
      onSaved(saved);
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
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
        sslMode: u.searchParams.get("sslmode")?.replace("verify-ca", "verify-full") || prev.sslMode,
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
          <span>{editing ? `Editar conexão — ${initial!.name}` : "Nova conexão"}</span>
          <IconButton label="Fechar" icon="x" size={15} onClick={onClose} />
        </header>

        <nav className="cd-tabs" role="tablist">
          {([["general", "Geral"], ["advanced", "Avançado"], ["ssh", p.ssh.enabled ? "SSH ●" : "SSH"], ["remarks", "Observações"]] as const).map(([id, label]) => (
            <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? "active" : ""} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </nav>

        <div className="cd-body">
          {!editing && (
            <div className="cd-engines" role="radiogroup" aria-label="Banco de dados">
              {DB_ENGINES.map((e) => (
                <button key={e.id} type="button" role="radio" aria-checked={e.id === "postgres"} disabled={!e.ready}
                  className={e.id === "postgres" ? "active" : ""} title={e.ready ? e.label : `${e.label}: em breve`}>
                  <DbIcon engine={e.id} />
                  <span>{e.label}</span>
                  {!e.ready && <small>em breve</small>}
                </button>
              ))}
            </div>
          )}
          <div className={`cd-diagram ${status}`} aria-live="polite">
            <div className="cd-node">
              <img src="/kavry.svg" alt="" />
              <span>kavry</span>
            </div>
            <div className="cd-link"><i /></div>
            {p.ssh.enabled && (
              <>
                <div className="cd-node cd-ssh">
                  <span className="cd-ssh-badge">SSH</span>
                  <span>{p.ssh.host || "servidor"}</span>
                </div>
                <div className="cd-link"><i /></div>
              </>
            )}
            <div className="cd-node">
              <DbIcon engine="postgres" size={46} />
              <span>PostgreSQL</span>
            </div>
          </div>

          {tab === "general" && (
            <div className="cd-form">
              <label htmlFor="cd-name">Nome da conexão:</label>
              <input id="cd-name" autoFocus value={p.name} onChange={(e) => set("name", e.target.value)} placeholder={`${p.user}@${p.host}/${p.database}`} />
              <label htmlFor="connection-environment">Ambiente:</label>
              <select
                id="connection-environment"
                value={p.production ? "prod" : p.local ? "local" : "none"}
                onChange={(e) => {
                  const environment = e.target.value;
                  setP((prev) => ({
                    ...prev,
                    production: environment === "prod",
                    allowProductionWrites: false,
                    local: environment === "local",
                  }));
                }}
              >
                <option value="none">Nenhum</option>
                <option value="local">Local (Dev)</option>
                <option value="prod">Produção (Prod)</option>
              </select>
              {p.production && <>
                <span />
                <label className="cd-check">
                  <input type="checkbox" checked={p.allowProductionWrites ?? false}
                    onChange={(e) => set("allowProductionWrites", e.target.checked)} />
                  Permitir edição nesta conexão PROD
                </label>
              </>}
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

              <label htmlFor="cd-pass">Senha do banco:</label>
              <input id="cd-pass" className="cd-half" type="password" value={password}
                onChange={(e) => { setPassword(e.target.value); setTest({ kind: "idle" }); }}
                placeholder={editing ? "••••••  (mantida)" : ""} />

            </div>
          )}

          {tab === "advanced" && (
            <div className="cd-form">
              <label htmlFor="cd-ssl">SSL:</label>
              <select id="cd-ssl" value={p.sslMode || "prefer"} onChange={(e) => set("sslMode", e.target.value)}>
                <option value="prefer">Preferir (usa SSL se o servidor oferecer)</option>
                <option value="require">Exigir (criptografa, sem checar certificado)</option>
                <option value="verify-full">Exigir e verificar certificado</option>
                <option value="disable">Desativado</option>
              </select>
              <span />
              <p className="muted cd-hint">Supabase, Neon, RDS e Azure exigem SSL: use "Exigir" ou "Exigir e verificar".</p>
            </div>
          )}

          {tab === "ssh" && (
            <div className="cd-form">
              <span />
              <label className="cd-check cd-switch">
                <button type="button" role="switch" aria-checked={p.ssh.enabled} className={`toggle ${p.ssh.enabled ? "on" : ""}`}
                  onClick={() => setSsh("enabled", !p.ssh.enabled)}><i /></button>
                Usar túnel SSH
              </label>
              <fieldset className="cd-fieldset" disabled={!p.ssh.enabled}>
                <label htmlFor="ssh-host">Host:</label>
                <input id="ssh-host" value={p.ssh.host} placeholder="servidor.exemplo.com"
                  onChange={(e) => setSsh("host", e.target.value)} />

                <label htmlFor="ssh-port">Porta:</label>
                <input id="ssh-port" className="cd-port" inputMode="numeric" value={p.ssh.port}
                  onChange={(e) => setSsh("port", Number(e.target.value.replace(/\D/g, "")) || 0)} />

                <label htmlFor="ssh-user">Usuário:</label>
                <input id="ssh-user" className="cd-half" value={p.ssh.user} onChange={(e) => setSsh("user", e.target.value)} />

                <label>Autenticação:</label>
                <div className="segmented">
                  <button type="button" className={p.ssh.auth === "password" ? "active" : ""} onClick={() => setSsh("auth", "password")}>Senha</button>
                  <button type="button" className={p.ssh.auth === "key" ? "active" : ""} onClick={() => setSsh("auth", "key")}>Chave pública</button>
                </div>

                {p.ssh.auth === "key" && (
                  <>
                    <label htmlFor="ssh-key">Chave privada:</label>
                    <input id="ssh-key" value={p.ssh.keyPath} placeholder="C:\Users\voce\.ssh\id_ed25519"
                      onChange={(e) => setSsh("keyPath", e.target.value)} />
                  </>
                )}

                <label htmlFor="ssh-secret">{p.ssh.auth === "key" ? "Senha da chave:" : "Senha:"}</label>
                <input id="ssh-secret" className="cd-half" type="password" value={sshSecret}
                  onChange={(e) => { setSshSecret(e.target.value); setTest({ kind: "idle" }); }}
                  placeholder={editing && p.ssh.enabled ? "••••••  (mantida)" : p.ssh.auth === "key" ? "se a chave tiver senha" : ""} />


                <label>Chave do servidor:</label>
                <div className="cd-hostkey">
                  {p.ssh.hostKey ? (
                    <>
                      <code title={p.ssh.hostKey}>{p.ssh.hostKey}</code>
                      <button type="button" onClick={() => setSsh("hostKey", "")}>Esquecer</button>
                    </>
                  ) : (
                    <span className="muted">fixada no primeiro teste ou conexão</span>
                  )}
                </div>

                <span />
                <p className="muted cd-hint">
                  O Host/Porta da aba Geral são vistos <strong>a partir do servidor SSH</strong> — normalmente
                  <code> localhost</code> e <code>5432</code>.
                </p>
              </fieldset>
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

        {error && <div className="cd-result fail cd-save-error" role="alert">{error}</div>}
        <footer className="cd-foot">
          <button onClick={runTest} disabled={test.kind === "testing"}>
            {test.kind === "testing" ? "Testando…" : "Testar conexão"}
          </button>
          <button onClick={() => setUriOpen((v) => !v)}>URI…</button>
          <span className="spacer" />
          <button className="primary" onClick={save} disabled={saving}>{saving ? "Salvando…" : "OK"}</button>
          <button onClick={onClose}>Cancelar</button>
        </footer>
      </div>
    </div>
  );
}
