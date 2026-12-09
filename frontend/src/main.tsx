import React, { useEffect, useState } from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { AppDialogHost } from "./components/AppDialog";
import { TooltipHost } from "./components/TooltipHost";
import { api } from "./api";
import { LoginScreen } from "./components/LoginScreen";
import { applyThemeEarly, loadSession, signedIn, SWITCH_KEY } from "./session";
import "./motion.css";

function Root() {
  const [state, setState] = useState<"loading" | "out" | "in">("loading");
  useEffect(() => {
    (async () => {
      applyThemeEarly(await api.getSettings().catch(() => null));
      const switching = sessionStorage.getItem(SWITCH_KEY) === "1";
      setState(!switching && signedIn(await loadSession()) ? "in" : "out");
    })();
  }, []);
  if (state === "loading") return null;
  if (state === "out") {
    return <LoginScreen onLoggedIn={() => { sessionStorage.removeItem(SWITCH_KEY); setState("in"); }} />;
  }
  return <App />;
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <Root />
    <AppDialogHost />
    <TooltipHost />
  </React.StrictMode>,
);
