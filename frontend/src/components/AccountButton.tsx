import { useEffect, useState } from "react";
import { api } from "../api";
import { loadSession, Session, SWITCH_KEY } from "../session";
import { AnimatedIcon } from "./AnimatedIcon";
import { IconButton } from "./IconButton";
import { AccountModal } from "./AccountModal";

interface Props {
  connectionCount: number;
  onSettings: () => void;
}

/** Settings + profile icon buttons for the top-right of the top bar. */
export function AccountButton({ connectionCount, onSettings }: Props) {
  const [session, setSession] = useState<Session>({ github: null, google: null });
  const [open, setOpen] = useState(false);

  const refresh = () => loadSession().then(setSession);

  useEffect(() => {
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);

  /** Back to the login screen to sign in with another account. */
  function switchAccount() {
    sessionStorage.setItem(SWITCH_KEY, "1");
    window.location.reload();
  }

  async function logout() {
    const gh = session.github ? " O gh CLI também será desconectado." : "";
    if (!confirm(`Sair da conta neste computador?${gh}`)) return;
    try {
      if (session.google) await api.googleLogout();
      if (session.github) await api.githubLogout();
    } catch (e) {
      alert(String(e));
    }
    window.location.reload(); // back to the login screen
  }

  const avatar = session.github?.avatarUrl ?? session.google?.picture ?? null;
  const label = session.github ? `@${session.github.login}` : session.google?.email ?? "Minha conta";

  return (
    <div className="account">
      <IconButton label="Configurações" icon="settings" size={18} onClick={onSettings} />
      <IconButton
        label="Minha conta"
        title={label}
        className={open ? "is-open" : ""}
        onClick={() => { refresh(); setOpen(true); }}
      >
        {avatar ? <img className="avatar ai-user-head" src={avatar} alt="" referrerPolicy="no-referrer" /> : <AnimatedIcon name="user" size={18} />}
      </IconButton>

      {open && (
        <AccountModal
          session={session}
          connectionCount={connectionCount}
          onClose={() => setOpen(false)}
          onSwitch={switchAccount}
          onLogout={logout}
        />
      )}
    </div>
  );
}
