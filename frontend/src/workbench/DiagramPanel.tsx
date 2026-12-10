import { appDialog } from "../components/AppDialog";
import { useCallback, useEffect, useRef, useState } from "react";
import { IDockviewPanelProps } from "dockview-react";
import { listen } from "@tauri-apps/api/event";
import { save } from "@tauri-apps/plugin-dialog";
import { CaptureUpdateAction, convertToExcalidrawElements, Excalidraw, exportToSvg, MainMenu } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import "@excalidraw/excalidraw/index.css";
import { api } from "../api";
import { AnimatedIcon } from "../components/AnimatedIcon";
import { IconButton } from "../components/IconButton";
import { useWorkbench } from "./context";
import { DIAGRAM_CHANGED, DiagramParams } from "./diagramEvents";

// The fonts are shipped with the app (copied by vite.config.ts), so boards work offline.
(window as unknown as { EXCALIDRAW_ASSET_PATH: string }).EXCALIDRAW_ASSET_PATH = "/excalidraw/";

type Loaded = { title: string; raw: unknown[]; skeleton: boolean };

/** Elements written by an agent come without Excalidraw's internal fields (version, seed…). */
const isFull = (e: unknown) => (e as { version?: number }).version !== undefined;

/**
 * Text is measured when it is converted, so the board's font must be loaded first: measured with the fallback
 * font, labels come out narrower than they are drawn and get cropped. Excalidraw registers its fonts when it mounts.
 */
async function loadBoardFonts() {
  for (let i = 0; i < 40 && ![...document.fonts].some((f) => f.family.includes("Excalifont")); i++) {
    await new Promise((r) => setTimeout(r, 50));
  }
  await Promise.all([...document.fonts].filter((f) => f.family.includes("Excalifont")).map((f) => f.load().catch(() => f)));
}

async function toElements(raw: unknown[], skeleton: boolean): Promise<ExcalidrawElement[]> {
  if (!skeleton) return raw as ExcalidrawElement[];
  await loadBoardFonts();
  const bare = raw.filter((e) => !isFull(e));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return [...(raw.filter(isFull) as ExcalidrawElement[]), ...convertToExcalidrawElements(bare as any, { regenerateIds: false })];
}

/** Centers all the content, leaving room for Excalidraw's toolbar. */
const fitBoard = (a: ExcalidrawImperativeAPI | null, animate = false) =>
  a?.scrollToContent(undefined, { fitToViewport: true, viewportZoomFactor: 0.8, animate });

const signature = (els: readonly ExcalidrawElement[]) => els.map((e) => `${e.id}:${e.version}`).join(",");

/** An Excalidraw board that the user and MCP agents both edit. */
export function DiagramPanel({ api: panel, params }: IDockviewPanelProps<DiagramParams>) {
  const { id } = params;
  const wb = useWorkbench();
  const [loaded, setLoadedState] = useState<Loaded | null>(null);
  const setLoaded = (b: Loaded) => { loadedRef.current = b; setLoadedState(b); };
  const [title, setTitle] = useState("");
  const [error, setError] = useState("");
  const [flash, setFlash] = useState("");
  const excal = useRef<ExcalidrawImperativeAPI | null>(null);
  const saveTimer = useRef<number | undefined>(undefined);
  const latest = useRef<{ title: string; elements: readonly ExcalidrawElement[] }>({ title: "", elements: [] });
  const lastSig = useRef("");
  const loadedRef = useRef<Loaded | null>(null);

  const persist = useCallback(async () => {
    window.clearTimeout(saveTimer.current);
    saveTimer.current = undefined;
    const { title, elements } = latest.current;
    try {
      await api.diagramSave({ id, title, elements: elements.filter((e) => !e.isDeleted), skeleton: false, updatedAt: 0 });
    } catch (e) {
      setError(String(e));
    }
  }, [id]);

  const scheduleSave = useCallback(() => {
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(persist, 500);
  }, [persist]);

  /** Reads the board from disk; the elements an agent wrote are converted by `materialize`. */
  const fetchBoard = useCallback(async (): Promise<Loaded> => {
    const d = await api.diagramGet(id);
    latest.current.title = d.title;
    panel.setTitle(d.title || "Diagrama");
    setTitle(d.title);
    setError("");
    return { title: d.title, raw: d.elements, skeleton: d.skeleton };
  }, [id, panel]);

  /** Converts agent-written elements, shows them and saves them back as full ones. */
  const materialize = useCallback(async (b: Loaded, mode: "open" | "update") => {
    const elements = await toElements(b.raw, b.skeleton);
    latest.current.elements = elements;
    lastSig.current = signature(elements);
    const a = excal.current;
    if (!a) return;
    if (b.skeleton || mode === "update") {
      a.updateScene({ elements, captureUpdate: mode === "update" ? CaptureUpdateAction.IMMEDIATELY : CaptureUpdateAction.NEVER });
    }
    if (elements.length && (mode === "open" || b.skeleton)) fitBoard(a);
    if (b.skeleton) await persist();
  }, [persist]);

  useEffect(() => {
    fetchBoard().then(setLoaded).catch((e) => setError(String(e)));
  }, [fetchBoard]);

  // The board is mounted: now the agent's elements can be converted.
  const onApi = useCallback((a: ExcalidrawImperativeAPI) => {
    excal.current = a;
    if (!loadedRef.current) return;
    materialize(loadedRef.current, "open").catch((e) => setError(String(e)));
  }, [materialize]);

  // Live: redraw when the agent changes this diagram.
  useEffect(() => {
    const un = listen<{ id: string }>(DIAGRAM_CHANGED, async (e) => {
      if (e.payload.id !== id || !excal.current) return;
      window.clearTimeout(saveTimer.current);
      saveTimer.current = undefined;
      try {
        const wasEmpty = excal.current.getSceneElements().length === 0;
        const b = await fetchBoard();
        await materialize({ ...b, skeleton: true }, "update");
        if (wasEmpty) fitBoard(excal.current);
        setFlash("Atualizado pelo agente");
        window.setTimeout(() => setFlash(""), 2500);
      } catch (err) {
        setError(String(err));
      }
    });
    return () => { un.then((f) => f()); };
  }, [id, fetchBoard, materialize]);

  // Flush a pending save when the panel closes.
  useEffect(() => () => { if (saveTimer.current !== undefined) void persist(); }, [persist]);

  function rename(t: string) {
    setTitle(t);
    latest.current.title = t;
    panel.setTitle(t || "Diagrama");
    scheduleSave();
  }

  async function exportSvg() {
    const els = latest.current.elements.filter((e) => !e.isDeleted);
    if (!els.length) return;
    const path = await save({ defaultPath: `${title || "diagrama"}.svg`, filters: [{ name: "SVG", extensions: ["svg"] }] });
    if (!path) return;
    try {
      const svg = await exportToSvg({
        elements: els,
        appState: { exportBackground: true, exportWithDarkMode: false, viewBackgroundColor: "#ffffff" },
        files: null,
      });
      svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      await api.writeTextFile(path, svg.outerHTML);
    } catch (e) {
      setError(String(e));
    }
  }

  async function deleteDiagram() {
    if (!(await appDialog.confirm(`Excluir o diagrama "${title}"?`))) return;
    window.clearTimeout(saveTimer.current);
    saveTimer.current = undefined;
    await api.diagramDelete(id).catch((e) => setError(String(e)));
    panel.close();
  }

  if (!loaded) {
    return <div className="er">{error ? <div className="te-banner te-error">{error}</div> : <div className="grid-msg">Carregando…</div>}</div>;
  }

  return (
    <div className="er dg">
      <div className="te-toolbar">
        <input className="dg-title" value={title} aria-label="Título do diagrama" onChange={(e) => rename(e.target.value)} />
        <span className="spacer" />
        {flash && <span className="dg-flash">{flash}</span>}
        <button onClick={() => fitBoard(excal.current, true)}>Ajustar à tela</button>
        <button className="ai-hover" onClick={exportSvg}><AnimatedIcon name="download" size={14} />SVG</button>
        <IconButton label="Excluir diagrama" icon="x" onClick={deleteDiagram} />
      </div>
      {error && <div className="te-banner te-error">{error}</div>}
      <div className="dg-stage">
        <div className="dg-excal">
          <Excalidraw
            excalidrawAPI={onApi}
            initialData={{ elements: loaded.skeleton ? (loaded.raw.filter(isFull) as ExcalidrawElement[]) : (loaded.raw as ExcalidrawElement[]) }}
                        theme={wb.light ? "light" : "dark"}
            langCode="pt-BR"
            aiEnabled={false}
            UIOptions={{
              tools: { image: false }, // images live in a separate `files` map that boards do not store
              canvasActions: { loadScene: false, saveToActiveFile: false, export: false, saveAsImage: false, toggleTheme: false },
            }}
            onChange={(elements) => {
              latest.current.elements = elements;
              const sig = signature(elements);
              if (sig === lastSig.current) return;
              lastSig.current = sig;
              scheduleSave();
            }}
          >
            <MainMenu>
              <MainMenu.DefaultItems.ClearCanvas />
              <MainMenu.DefaultItems.ChangeCanvasBackground />
              <MainMenu.DefaultItems.Help />
            </MainMenu>
          </Excalidraw>
        </div>
      </div>
      <div className="te-status">
        <span>Desenhe com as ferramentas do Excalidraw, ou peça ao Claude Code: “desenhe no Kavry um diagrama do fluxo de pedidos”.</span>
      </div>
    </div>
  );
}
