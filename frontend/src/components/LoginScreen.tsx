import { useEffect, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { api } from "../api";
import { AnimatedIcon } from "./AnimatedIcon";
import "../App.css";

interface Props {
  onLoggedIn: () => void;
}

const GoogleLogo = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
    <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8z" />
    <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0 0 12 24z" />
    <path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.3a12 12 0 0 0 0 10.8l4-3.1z" />
    <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1c.9-2.9 3.6-4.9 6.7-4.9z" />
  </svg>
);

// Query latency (ms) for the preview chart.
const SERIE = [88, 82, 85, 74, 78, 66, 70, 60, 63, 55, 58, 49, 52, 46, 48, 41, 44, 38];
const LINE = (() => {
  const w = 560, h = 150, max = 95;
  return SERIE.map((v, i) => `${i ? "L" : "M"}${((i / (SERIE.length - 1)) * w).toFixed(1)} ${(h - (v / max) * h).toFixed(1)}`).join(" ");
})();

/** Floating mock of the Kavry workbench shown beside the login form. */
function AppPreview() {
  const kpis = [
    { l: "Conexões", v: "3 ativas", d: "prod · staging · bi" },
    { l: "Queries hoje", v: "1.284", d: "+18%" },
    { l: "Tempo médio", v: "38 ms", d: "−42%" },
  ];
  return (
    <div className="lp-float" aria-hidden="true">
      <div className="lp-dots"><i /><i /><i /></div>
      <div className="lp-app">
        <aside className="lp-side">
          <b className="lp-side-brand"><img src="/kavry.svg" alt="" />kavry</b>
          {[["prod-postgres", true], ["staging-postgres", false], ["analytics", false]].map(([n, on]) => (
            <span key={n as string} className={on ? "lp-conn on" : "lp-conn"}><i />{n as string}</span>
          ))}
          <small>TABELAS</small>
          {["app_users", "pedidos", "pagamentos", "clientes", "ocorrencias"].map((t, i) => (
            <span key={t} className={i === 0 ? "lp-tbl on" : "lp-tbl"}>{t}</span>
          ))}
        </aside>
        <div className="lp-main">
          <div className="lp-head">
            <b>Visão geral</b>
            <span className="lp-search">Buscar tabelas, queries…</span>
          </div>
          <div className="lp-kpis">
            {kpis.map((k) => (
              <div key={k.l} className="lp-card">
                <span>{k.l}</span>
                <b>{k.v}</b>
                <em>{k.d}</em>
              </div>
            ))}
          </div>
          <div className="lp-row">
            <div className="lp-card">
              <span className="lp-card-title">Latência das queries<em>24 h</em></span>
              <svg viewBox="0 0 560 160" className="lp-chart">
                <defs>
                  <linearGradient id="lp-g" x1="0" x2="0" y1="0" y2="1">
                    <stop offset="0" stopColor="var(--accent)" stopOpacity=".3" />
                    <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
                  </linearGradient>
                </defs>
                {[0, 1, 2, 3].map((i) => <line key={i} x1="0" x2="560" y1={i * 50} y2={i * 50} stroke="var(--border)" />)}
                <path d={LINE + " L560 160 L0 160 Z"} fill="url(#lp-g)" />
                <path d={LINE} fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeLinejoin="round" className="lp-line" />
              </svg>
            </div>
            <div className="lp-card">
              <span className="lp-card-title">Últimas queries</span>
              {[["SELECT users", "12 ms"], ["UPDATE pedidos", "31 ms"], ["SELECT pagamentos", "8 ms"], ["JOIN clientes", "54 ms"]].map(([q, t], i) => (
                <span key={i} className="lp-q"><code>{q}</code><b>{t}</b></span>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

const LAST_KEY = "kavry.lastProvider";

/** Full-screen sign-in gate: Google or GitHub only, no sign-up or password reset. */
export function LoginScreen({ onLoggedIn }: Props) {
  const [code, setCode] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState<"github" | "google" | null>(null);
  const [error, setError] = useState("");
  const last = localStorage.getItem(LAST_KEY);
  const poll = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearInterval(poll.current), []);

  function copy(c: string) {
    navigator.clipboard?.writeText(c).then(() => setCopied(true)).catch(() => {});
  }

  async function github() {
    setError(""); setBusy("github"); setCopied(false);
    try {
      const c = await api.githubLogin();
      localStorage.setItem(LAST_KEY, "github");
      setCode(c);
      copy(c);
      // gh's own browser launch is unreliable without a terminal: open the code page ourselves.
      openUrl("https://github.com/login/device").catch(() => {});
      poll.current = window.setInterval(async () => {
        const a = await api.githubAccount().catch(() => null);
        if (a) { window.clearInterval(poll.current); onLoggedIn(); }
      }, 2000);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(null);
    }
  }

  function cancel() {
    window.clearInterval(poll.current);
    setCode("");
  }

  async function google() {
    setError("");
    if (!(await api.googleConfigured().catch(() => false))) {
      setError("Login com Google ainda não configurado neste build.");
      return;
    }
    setBusy("google");
    try {
      await api.googleLogin();
      localStorage.setItem(LAST_KEY, "google");
      onLoggedIn();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(null);
    }
  }

  const ghMissing = error.includes("gh) não encontrado");

  return (
    <div className="login-screen">
      <section className="lp-form">
        <div key={code ? "code" : "login"} className="lp-in">
          <span className="lp-brand"><img src="/kavry.svg" alt="" />kavry</span>

          {code ? (
            <>
              <h1>Confirme no navegador</h1>
              <p className="lp-sub">Digite este código na página do GitHub que abriu.</p>
              <button className="lp-code" data-tooltip="Copiar código" onClick={() => copy(code)}>{code}</button>
              <span className={copied ? "lp-hint ok" : "lp-hint"}>{copied ? "Código copiado ✓" : "Clique no código para copiar"}</span>
              <div className="lp-wait"><span className="login-spinner" />Aguardando confirmação do GitHub…</div>
              <div className="lp-links">
                <button className="link-btn" onClick={() => openUrl("https://github.com/login/device")}>Abrir página novamente</button>
                <button className="link-btn" onClick={cancel}>Cancelar</button>
              </div>
            </>
          ) : (
            <>
              <h1>Bem-vindo de volta</h1>
              <p className="lp-sub">Entre para abrir seu workspace.</p>
              <div className="lp-buttons">
                <button className="lp-btn primary" onClick={github} disabled={!!busy}>
                  {busy === "github" ? <span className="login-spinner" /> : <AnimatedIcon name="github" size={18} />}
                  {busy === "github" ? "Abrindo GitHub…" : "Continuar com GitHub"}
                  {last === "github" && !busy && <em>último usado</em>}
                </button>
                <div className="lp-or"><span />OU<span /></div>
                <button className="lp-btn" onClick={google} disabled={!!busy}>
                  {busy === "google" ? <span className="login-spinner" /> : <GoogleLogo />}{busy === "google" ? "Termine o login no navegador…" : "Continuar com Google"}
                  {last === "google" && <em>último usado</em>}
                </button>
              </div>
              {error && (
                <p className="login-error" role="alert">
                  {ghMissing ? "Para entrar com GitHub, instale o GitHub CLI (gh) e tente de novo." : error}
                  {ghMissing && <><br /><button className="link-btn" onClick={() => openUrl("https://cli.github.com")}>Baixar GitHub CLI</button></>}
                </p>
              )}
              <p className="lp-foot">Sem cadastro e sem senha: você entra com a conta do provedor.</p>
            </>
          )}
        </div>
      </section>

      <section className="lp-hero">
        <div className="lp-glow" />
        <div className="lp-grid" />
        <div className="lp-in lp-copy">
          <h2>Seus bancos, suas queries, um só lugar.</h2>
          <p>Conecte, consulte e edite tabelas com a velocidade de um IDE, e leve PRs e agentes junto.</p>
        </div>
        <div className="lp-float-wrap"><AppPreview /></div>
      </section>
    </div>
  );
}
