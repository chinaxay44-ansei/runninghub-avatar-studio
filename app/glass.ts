import { useEffect, useRef } from "react";

// Only the control under the pointer needs a light source. Don't re-render the board.
const controls = ".segmented, button.glass, a.glass, .tileTools";

export function useGlassLight() {
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    const surface = root.current;
    if (!surface) return;
    const motion = window.matchMedia(
      "(prefers-reduced-motion: no-preference) and (any-hover: hover)",
    );
    let frame = 0;
    let x = 0;
    let y = 0;
    let active: HTMLElement | null = null;
    function light() {
      frame = 0;
      if (!active?.isConnected) return;
      const box = active.getBoundingClientRect();
      if (!box.width || !box.height) return;
      active.style.setProperty(
        "--light-x",
        (((x - box.left) * 100) / box.width).toFixed(1) + "%",
      );
      active.style.setProperty(
        "--light-y",
        (((y - box.top) * 100) / box.height).toFixed(1) + "%",
      );
    }
    function move(event: PointerEvent) {
      if (
        !motion.matches ||
        event.pointerType === "touch" ||
        !(event.target instanceof Element)
      )
        return;
      active = event.target.closest<HTMLElement>(controls);
      if (!active || active.matches(":disabled")) return;
      x = event.clientX;
      y = event.clientY;
      if (!frame) frame = window.requestAnimationFrame(light);
    }
    function clear() {
      active = null;
      window.cancelAnimationFrame(frame);
      frame = 0;
    }
    surface.addEventListener("pointermove", move, { passive: true });
    surface.addEventListener("pointerleave", clear);
    return () => {
      clear();
      surface.removeEventListener("pointermove", move);
      surface.removeEventListener("pointerleave", clear);
    };
  }, []);
  return root;
}
