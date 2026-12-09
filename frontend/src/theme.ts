import { useEffect, useState } from "react";
import { Settings } from "./api";

export type ThemeChoice = "system" | "ocre" | "siena" | "umbra";
export type Palette = "ocre" | "siena" | "umbra";

/** Normalizes older values ("dark"/"light") to the current names. */
export function themeChoice(v: string): ThemeChoice {
  if (v === "light") return "ocre";
  if (v === "dark") return "umbra";
  return (["system", "ocre", "siena", "umbra"] as const).includes(v as ThemeChoice) ? (v as ThemeChoice) : "umbra";
}

const media = () => window.matchMedia("(prefers-color-scheme: light)");

/** The palette in effect and whether it is a light one. */
export function useResolvedTheme(settings: Settings): { palette: Palette; light: boolean } {
  const choice = themeChoice(settings.appearance.theme);
  const [systemLight, setSystemLight] = useState(() => media().matches);
  useEffect(() => {
    const m = media();
    const on = () => setSystemLight(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  const palette: Palette = choice === "system" ? (systemLight ? "ocre" : "umbra") : choice;
  return { palette, light: palette !== "umbra" };
}
