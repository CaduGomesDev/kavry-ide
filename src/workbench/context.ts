import { createContext, useContext } from "react";
import { Profile, Settings } from "../api";

export interface Workbench {
  profiles: Profile[];
  activeId: string | null;
  connected: Record<string, boolean>;
  settings: Settings;
  /** The effective theme is a light one (Ocre, Siena, or Sistema in light mode). */
  light: boolean;
  /** Opens the active connection if needed; resolves false on failure. */
  ensureConnected: () => Promise<boolean>;
  openQueryForConnection: (conn: string) => void;
  openDesigner: (conn: string, schema: string, table?: string) => void;
}

export const WorkbenchContext = createContext<Workbench | null>(null);

export function useWorkbench(): Workbench {
  const wb = useContext(WorkbenchContext);
  if (!wb) throw new Error("WorkbenchContext missing");
  return wb;
}
