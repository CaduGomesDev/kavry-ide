import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

interface Hint {
  anchor: Element;
  text: string;
}

export function TooltipHost() {
  const [hint, setHint] = useState<Hint | null>(null);
  const tooltip = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let timer: number | undefined;
    let target: Element | null = null;
    const selector = "[data-tooltip]:not([data-tooltip=''])";
    const anchorOf = (el: EventTarget | null) => el instanceof Element ? el.closest(selector) : null;

    function hide() {
      window.clearTimeout(timer);
      target = null;
      setHint(null);
    }

    function show(event: Event) {
      const anchor = anchorOf(event.target);
      if (!anchor || anchor === target) return;
      hide();
      target = anchor;
      timer = window.setTimeout(() => {
        const text = anchor.getAttribute("data-tooltip");
        if (text && anchor.isConnected && !document.querySelector("dialog[open]")) setHint({ anchor, text });
      }, event.type === "focusin" ? 0 : 450);
    }

    function leave(event: PointerEvent | FocusEvent) {
      if (target && anchorOf(event.relatedTarget) !== target) hide();
    }

    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") hide();
    }

    document.addEventListener("pointerover", show);
    document.addEventListener("pointerout", leave);
    document.addEventListener("focusin", show);
    document.addEventListener("focusout", leave);
    document.addEventListener("pointerdown", hide, true);
    document.addEventListener("scroll", hide, true);
    document.addEventListener("keydown", escape, true);
    window.addEventListener("resize", hide);
    window.addEventListener("blur", hide);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerover", show);
      document.removeEventListener("pointerout", leave);
      document.removeEventListener("focusin", show);
      document.removeEventListener("focusout", leave);
      document.removeEventListener("pointerdown", hide, true);
      document.removeEventListener("scroll", hide, true);
      document.removeEventListener("keydown", escape, true);
      window.removeEventListener("resize", hide);
      window.removeEventListener("blur", hide);
    };
  }, []);

  useLayoutEffect(() => {
    const el = tooltip.current;
    if (!hint || !el) return;
    const anchor = hint.anchor.getBoundingClientRect();
    const left = anchor.left + (anchor.width - el.offsetWidth) / 2;
    const top = anchor.bottom + 6;
    el.style.left = Math.max(8, Math.min(left, window.innerWidth - el.offsetWidth - 8)) + "px";
    el.style.top = (top + el.offsetHeight <= window.innerHeight - 8
      ? top
      : Math.max(8, anchor.top - el.offsetHeight - 6)) + "px";
  }, [hint]);

  return hint && createPortal(
    <div ref={tooltip} className="kavry-tooltip" role="tooltip">{hint.text}</div>,
    document.body,
  );
}
