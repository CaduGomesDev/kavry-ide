import { lazy, Suspense } from "react";
import { IDockviewPanelProps } from "dockview-react";
import type { DiagramParams } from "./diagramEvents";

export { DIAGRAM_CHANGED } from "./diagramEvents";
export type { DiagramParams } from "./diagramEvents";

// Excalidraw is big: it is only downloaded when a diagram is opened.
const Board = lazy(() => import("./DiagramPanel").then((m) => ({ default: m.DiagramPanel })));

export function DiagramPanel(props: IDockviewPanelProps<DiagramParams>) {
  return (
    <Suspense fallback={<div className="er"><div className="grid-msg">Carregando…</div></div>}>
      <Board {...props} />
    </Suspense>
  );
}
