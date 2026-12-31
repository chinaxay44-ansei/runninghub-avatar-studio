import { useEffect, useRef } from "react";

// Only the control under the pointer needs a light source. Don't re-render the board.
const controls = "button.glass";

export function useStudioSurface() {
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    const surface = root.current;
    if (!surface) return;
    const motion = window.matchMedia(
      "(prefers-reduced-motion: no-preference) and (any-hover: hover)",
    );
    // Only one card should own the actions, even when focus and the pointer differ.
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === "Tab") surface.toggleAttribute("data-tabbing", true);
    };
    const pointer = () => {
      if (surface.hasAttribute("data-tabbing"))
        surface.removeAttribute("data-tabbing");
    };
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
      pointer();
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
    surface.addEventListener("keydown", keyboard, true);
    surface.addEventListener("pointerdown", pointer, true);
    surface.addEventListener("pointermove", move, { passive: true });
    surface.addEventListener("pointerleave", clear);
    return () => {
      clear();
      surface.removeEventListener("keydown", keyboard, true);
      surface.removeEventListener("pointerdown", pointer, true);
      surface.removeEventListener("pointermove", move);
      surface.removeEventListener("pointerleave", clear);
    };
  }, []);
  return root;
}
