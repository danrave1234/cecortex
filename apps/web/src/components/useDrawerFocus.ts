import { useEffect, useRef } from "react";

/** Keep keyboard navigation inside a workspace drawer until it closes. */
export function useDrawerFocus(open: boolean, close: () => void) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const drawer = ref.current;
    if (!open || !drawer) return;
    const previous = document.activeElement;
    const controls = () => Array.from(drawer.querySelectorAll<HTMLElement>(
      'button, summary, a[href], input, select, textarea, [tabindex]',
    )).filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && el.getClientRects().length);
    const focusFirst = () => (controls()[0] ?? drawer).focus({ preventScroll: true });
    focusFirst();
    const handleKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = controls();
      const first = items[0] ?? drawer;
      const last = items.at(-1) ?? drawer;
      const current = document.activeElement;
      if (!drawer.contains(current) || current === drawer || current === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('keydown', handleKey);
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [open, close]);
  return ref;
}
