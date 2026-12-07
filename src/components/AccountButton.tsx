import { useEffect, useState } from "react";
import { Account, api } from "../api";
import { openTerminal } from "../terminalBus";
import { AnimatedIcon } from "./AnimatedIcon";
import { IconButton } from "./IconButton";
import { AccountModal } from "./AccountModal";

interface Props {
  connectionCount: number;
  onSettings: () => void;
}

/** Settings + profile icon buttons for the top-right of the top bar. */
export function AccountButton({ connectionCount, onSettings }: Props) {
  const [account, setAccount] = useState<Account | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);

  const refresh = () =>
    api.githubAccount()
      .then((a) => { setAccount(a); setError(""); })
      .catch((e) => setError(String(e)));

  useEffect(() => {
    refresh();
    // Re-check when the window regains focus (e.g. after `gh auth login`).
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);

  function login() {
    setOpen(false);
    openTerminal({
      title: "Login GitHub",
      program: "gh",
      args: ["auth", "login", "--web", "--hostname", "github.com", "--git-protocol", "https"],
    });
  }

  async function logout() {
    if (!confirm("Sair da conta do GitHub neste computador? O gh CLI também será desconectado.")) return;
    try { await api.githubLogout(); } catch (e) { setError(String(e)); }
    refresh();
  }

  return (
    <div className="account">
      <IconButton label="Configurações" icon="settings" size={18} onClick={onSettings} />
      <IconButton
        label="Minha conta"
        title={account ? `@${account.login}` : "Minha conta"}
        className={open ? "is-open" : ""}
        onClick={() => { refresh(); setOpen(true); }}
      >
        {account ? <img className="avatar ai-user-head" src={account.avatarUrl} alt="" /> : <AnimatedIcon name="user" size={18} />}
      </IconButton>

      {open && (
        <AccountModal
          account={account}
          error={error}
          connectionCount={connectionCount}
          onClose={() => setOpen(false)}
          onLogin={login}
          onLogout={logout}
        />
      )}
    </div>
  );
}
