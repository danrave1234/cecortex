"use client";

import { useLayoutEffect, useRef } from "react";

/** Move only the painted selection, never the focus or pointer target. */
export function useSelectionMotion(selection: string) {
  const nav = useRef<HTMLElement>(null);
  const previous = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    const from = previous.current;
    const to = nav.current?.querySelector<HTMLButtonElement>('button[data-active="true"], button[aria-current="page"]');
    previous.current = to ?? null;
    if (!to || !from?.isConnected || from === to || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const start = from.getBoundingClientRect();
    const end = to.getBoundingClientRect();
    if (!start.width || !end.width) return;
    to.style.setProperty("--selection-start",
      `translate(${start.x - end.x}px, ${start.y - end.y}px) scaleX(${start.width / end.width})`);
    return () => { to.style.removeProperty("--selection-start"); };
  }, [selection]);
  return nav;
}
