import { Account, GoogleAccount, api, Settings } from "./api";

/** Who is signed in to Kavry: a GitHub account (via gh), a Google account, or both. */
export interface Session {
  github: Account | null;
  google: GoogleAccount | null;
}

export async function loadSession(): Promise<Session> {
  const [github, google] = await Promise.all([
    api.githubAccount().catch(() => null),
    api.googleAccount().catch(() => null),
  ]);
  return { github, google };
}

export const signedIn = (s: Session) => !!(s.github || s.google);

/** Set by "Trocar de conta": show the login screen once even though someone is signed in. */
export const SWITCH_KEY = "kavry.switchAccount";

/** Applies the saved theme to <html> so screens shown before the app (login) use it. */
export function applyThemeEarly(settings: Settings | null) {
  const v = settings?.appearance.theme ?? "umbra";
  const choice = v === "light" ? "ocre" : v === "dark" ? "umbra" : v;
  const palette = choice === "system"
    ? (window.matchMedia("(prefers-color-scheme: light)").matches ? "ocre" : "umbra")
    : ["ocre", "siena", "umbra"].includes(choice) ? choice : "umbra";
  document.documentElement.dataset.theme = palette;
  document.documentElement.dataset.light = String(palette !== "umbra");
}
