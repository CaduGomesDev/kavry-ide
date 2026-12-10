export interface DiagramParams {
  id: string;
}

/** Fired by the backend when an agent (MCP) changes or opens a diagram. */
export const DIAGRAM_CHANGED = "diagram://changed";
