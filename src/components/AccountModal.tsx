import { useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { getVersion } from "@tauri-apps/api/app";
import { Account, api } from "../api";
import { AnimatedIcon } from "./AnimatedIcon";
import { IconButton } from "./IconButton";

interface Props {
  account: Account | null;
  error: string;
  connectionCount: number;
  onClose: () => void;
  onLogin: () => void;
  onLogout: () => void;
}

const initials = (s: string) =>
  s.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";

const date = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("pt-BR") : "—";

export function AccountModal({ account, error, connectionCount, onClose, onLogin, onLogout }: Props) {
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

  const displayName = account ? account.name || account.login : "";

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
          {account ? (
            <>
              <section className="am-card">
                <div className="am-avatar">
                  {imgOk && account.avatarUrl
                    ? <img src={account.avatarUrl} alt="" onError={() => setImgOk(false)} />
                    : initials(displayName)}
                </div>
                <div className="am-id">
                  <strong>{displayName}</strong>
                  <span>{account.email ?? `@${account.login}`}</span>
                  <div className="am-badges">
                    <span className="badge-pill"><AnimatedIcon name="github" size={11} />GitHub</span>
                    <span className="badge-pill ok"><i className="dot on" />Conectado</span>
                  </div>
                </div>
              </section>

              <h3 className="am-section">Conta</h3>
              <dl className="am-list">
                <dt>Usuário</dt><dd>@{account.login}</dd>
                <dt>Membro do GitHub desde</dt><dd>{date(account.createdAt)}</dd>
                <dt>Perfil</dt>
                <dd><a className="am-link" onClick={() => openUrl(account.htmlUrl)}>{account.htmlUrl.replace("https://", "")}</a></dd>
                <dt>Repositórios públicos</dt><dd>{account.publicRepos}</dd>
                <dt>Conexões</dt><dd>{connectionCount} nesta máquina</dd>
              </dl>

              <h3 className="am-section">Máquina</h3>
              <div className="am-machine">
                <AnimatedIcon name="monitor" size={18} className="accent" />
                <strong>{machine}</strong>
                <span className="badge-pill">esta</span>
                <span className="muted am-right">em uso agora</span>
              </div>

              <h3 className="am-section">Troca de conta</h3>
              <p className="muted am-note">
                O login é o mesmo do GitHub CLI (<code>gh</code>). Trocar de conta abre o login do GitHub para entrar
                com outra; sair também desconecta o <code>gh</code> neste computador.
              </p>
            </>
          ) : (
            <section className="am-empty">
              <div className="am-avatar">?</div>
              <strong>Você não está conectado</strong>
              <p className="muted">{error || "Entre com sua conta do GitHub para ver seu perfil e usar PRs e agentes com ela."}</p>
              <button className="primary ai-hover" onClick={onLogin}><AnimatedIcon name="github" size={14} />Entrar com GitHub</button>
            </section>
          )}

          <h3 className="am-section">Aplicativo</h3>
          <dl className="am-list">
            <dt>Versão</dt><dd>{version || "—"}</dd>
          </dl>
        </div>

        <footer className="am-foot">
          {account && (
            <button className="ai-hover" onClick={onLogin}><AnimatedIcon name="user" size={15} />Trocar de conta</button>
          )}
          <span className="spacer" />
          {account && <button className="danger-btn ai-hover" onClick={onLogout}><AnimatedIcon name="logout" size={15} />Sair da conta</button>}
          <button onClick={onClose}>Fechar</button>
        </footer>
      </div>
    </div>
  );
}
