export type SurfaceMode = "daylight" | "evening";

interface ViewTransitionLike {
  ready: Promise<void>;
}

type DocumentWithVT = Document & {
  startViewTransition?: (cb: () => void) => ViewTransitionLike;
};

/**
 * Triggers a smooth radial clip-path View Transition expanding from the exact
 * pointer click origin. Automatically falls back when reduced motion is enabled
 * or the browser lacks the View Transitions API.
 */
export function runRadialViewTransition(applyState: () => void, originX?: number, originY?: number): void {
  if (typeof window === "undefined" || typeof document === "undefined") {
    applyState();
    return;
  }

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const doc = document as DocumentWithVT;

  if (!doc.startViewTransition || reducedMotion) {
    applyState();
    return;
  }

  const x = originX ?? window.innerWidth / 2;
  const y = originY ?? window.innerHeight / 2;
  const maxRadius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));

  try {
    const vt = doc.startViewTransition(() => {
      applyState();
    });

    vt.ready
      .then(() => {
        document.documentElement.animate(
          {
            clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${maxRadius}px at ${x}px ${y}px)`],
          },
          {
            duration: 500,
            easing: "cubic-bezier(0.22, 1, 0.36, 1)",
            pseudoElement: "::view-transition-new(root)",
          },
        );
      })
      .catch(() => {
        // Transition interrupted; state already applied.
      });
  } catch {
    applyState();
  }
}
