/** Lets any part of the UI open a tab in the agent panel. */
export interface OpenTerminal {
  title: string;
  program: string;
  args?: string[];
}

const EVENT = "kavry:open-terminal";

export const openTerminal = (detail: OpenTerminal) =>
  window.dispatchEvent(new CustomEvent<OpenTerminal>(EVENT, { detail }));

export function onOpenTerminal(handler: (t: OpenTerminal) => void) {
  const listener = (e: Event) => handler((e as CustomEvent<OpenTerminal>).detail);
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}
