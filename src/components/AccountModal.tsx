import { useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { getVersion } from "@tauri-apps/api/app";
import { api } from "../api";
import { Session } from "../session";
import { AnimatedIcon } from "./AnimatedIcon";
import { IconButton } from "./IconButton";

interface Props {
  session: Session;
  connectionCount: number;
  onClose: () => void;
  onSwitch: () => void;
  onLogout: () => void;
}

const initials = (s: string) =>
  s.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";

const date = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("pt-BR") : "—";

export function AccountModal({ session, connectionCount, onClose, onSwitch, onLogout }: Props) {
  const { github, google } = session;
  const [machine, setMachine] = useState("");
  const [imgOk, setImgOk] = useState(true);
  const [version, setVersion] = useState("");
  useEffect(() => { getVersion().then(setVersion).catch(() => {}); }, []);
  useEffect(() => { api.machineName().then(setMachine).catch(() => setMachine("Este computador")); }, []);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  const displayName = github?.name || google?.name || github?.login || google?.email || "";
  const avatar = github?.avatarUrl ?? google?.picture ?? null;
  const email = github?.email ?? google?.email ?? (github ? `@${github.login}` : "");

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal account-modal" role="dialog" aria-label="Minha conta" onClick={(e) => e.stopPropagation()}>
        <header className="am-head">
          <span className="am-head-icon"><AnimatedIcon name="user" size={18} /></span>
          <div>
            <h2>Minha conta</h2>
            <small>Conta</small>
          </div>
          <IconButton className="am-close" label="Fechar" icon="x" onClick={onClose} />
        </header>

        <div className="am-body">
          <section className="am-card">
            <div className="am-avatar">
              {imgOk && avatar
                ? <img src={avatar} alt="" referrerPolicy="no-referrer" onError={() => setImgOk(false)} />
                : initials(displayName)}
            </div>
            <div className="am-id">
              <strong>{displayName}</strong>
              <span>{email}</span>
              <div className="am-badges">
                {github && <span className="badge-pill"><AnimatedIcon name="github" size={11} />GitHub</span>}
                {google && <span className="badge-pill">Google</span>}
                <span className="badge-pill ok"><i className="dot on" />Conectado</span>
              </div>
            </div>
          </section>

          {github && (
            <>
              <h3 className="am-section">GitHub</h3>
              <dl className="am-list">
                <dt>Usuário</dt><dd>@{github.login}</dd>
                <dt>Membro do GitHub desde</dt><dd>{date(github.createdAt)}</dd>
                <dt>Perfil</dt>
                <dd><a className="am-link" onClick={() => openUrl(github.htmlUrl)}>{github.htmlUrl.replace("https://", "")}</a></dd>
                <dt>Repositórios públicos</dt><dd>{github.publicRepos}</dd>
              </dl>
            </>
          )}

          {google && (
            <>
              <h3 className="am-section">Google</h3>
              <dl className="am-list">
                <dt>Nome</dt><dd>{google.name ?? "—"}</dd>
                <dt>E-mail</dt><dd>{google.email}</dd>
              </dl>
            </>
          )}

          {!github && (
            <p className="muted am-note">
              PRs e agentes usam o GitHub CLI (<code>gh</code>). Para usá-los, entre também com o GitHub em "Trocar de conta".
            </p>
          )}

          <h3 className="am-section">Máquina</h3>
          <div className="am-machine">
            <AnimatedIcon name="monitor" size={18} className="accent" />
            <strong>{machine}</strong>
            <span className="badge-pill">esta</span>
            <span className="muted am-right">em uso agora</span>
          </div>
          <dl className="am-list">
            <dt>Conexões</dt><dd>{connectionCount} nesta máquina</dd>
          </dl>

          <h3 className="am-section">Aplicativo</h3>
          <dl className="am-list">
            <dt>Versão</dt><dd>{version || "—"}</dd>
          </dl>
        </div>

        <footer className="am-foot">
          <button className="ai-hover" onClick={onSwitch}><AnimatedIcon name="user" size={15} />Trocar de conta</button>
          <span className="spacer" />
          <button className="danger-btn ai-hover" onClick={onLogout}><AnimatedIcon name="logout" size={15} />Sair da conta</button>
          <button onClick={onClose}>Fechar</button>
        </footer>
      </div>
    </div>
  );
}
