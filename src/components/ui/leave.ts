import { useLayoutEffect, useRef, type RefObject } from "react";

/**
 * The leaving motion of something that closes at once (docs/motion.md).
 *
 * Dialogs and toasts are rendered only while they are open, so when one closes there is nothing left to animate.
 * `leave` is called while the element is still showing: from a layout effect's cleanup (`useLeave`), or just
 * before a dialog that stays in the page is closed. If the element is then really gone, a copy of it is left where
 * it was; the copy fades out from the element's opacity and transform at that moment, so closing something that is
 * still opening continues from where it is, and then removes itself.
 *
 * The state has already changed when this runs: the copy only shows it. It takes no clicks and no focus (a press
 * on the page behind it goes through at once) and assistive technology does not see it.
 */

/** Exits are a little quicker than entrances: the person has moved on. The `--menu-duration` token, when it is set. */
export const LEAVE_MS = 150;
const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";

export type LeaveMotion = {
  /** Where the copy moves to as it fades: "scale" shrinks slightly (dialogs, popovers), "sink" moves down (sheets,
   * toasts), "fade" stays where it is (a dimmed layer). */
  to: "scale" | "sink" | "fade";
  /** Take as long as a drawer does (`--duration-slow`), for what leaves together with one. */
  slow?: boolean;
  /** How far "sink" moves, in multiples of the `--enter-shift` token. */
  distance?: number;
  /** A dimmed layer behind the element (a modal dialog's backdrop) that fades with it. */
  scrim?: boolean;
  /** Leave the copy in the element's own parent, for an element whose look depends on where it sits (a toast in
   * its dark region, a form styled by its page). Otherwise the copy goes at the end of the page. */
  inPlace?: boolean;
  /** Keep the element's own place in the stacking order (a dimmed layer under its drawer). Otherwise the copy is
   * above everything. */
  keepLayer?: boolean;
};

/** How a dialog leaves. The shared dialog is a bottom sheet below 640 px and sinks there; elsewhere it shrinks. */
export function dialogLeave({ sheet = false, scrim = true, inPlace = false } = {}): LeaveMotion {
  const narrow = sheet && typeof window.matchMedia === "function" && window.matchMedia("(max-width: 639px)").matches;
  return narrow ? { to: "sink", distance: 12, scrim, inPlace } : { to: "scale", scrim, inPlace };
}

/** Leaves a copy behind when the component is removed. `motion` is read at that moment; null means no motion. */
export function useLeave<T extends HTMLElement>(
  ref: RefObject<T | null>,
  motion: LeaveMotion | ((element: T) => LeaveMotion | null),
) {
  const latest = useRef(motion);
  useLayoutEffect(() => {
    latest.current = motion;
  });
  useLayoutEffect(() => {
    const element = ref.current;
    return () => {
      if (!element) return;
      const now = typeof latest.current === "function" ? latest.current(element) : latest.current;
      if (now) leave(element, now);
    };
  }, [ref]);
}

/**
 * `gone` says, a moment later, whether the element really went: by default that it left the page. A dialog that
 * stays in the page passes `() => !dialog.open` and calls this just before `close()`.
 */
export function leave(element: HTMLElement, motion: LeaveMotion, gone: () => boolean = () => !element.isConnected) {
  if (typeof element.animate !== "function" || !element.isConnected) return;
  const style = window.getComputedStyle(element);
  if (style.display === "none" || style.visibility === "hidden") return;
  if (!element.offsetWidth || !element.offsetHeight) return;

  // Everything that needs the element in the page is read now; the copy is made only once it is known to be gone.
  const rect = element.getBoundingClientRect();
  const from = { opacity: style.opacity, transform: style.transform };
  // The box before its own transform: an entrance that is still running has moved or scaled it about its centre.
  // Sizes keep their fractions; rounded to whole pixels, the copy's text can sit a pixel away from the original's.
  const matrix = from.transform === "none" ? null : new DOMMatrixReadOnly(from.transform);
  const width = rect.width / (matrix?.a || 1);
  const height = rect.height / (matrix?.d || 1);
  const left = rect.left + rect.width / 2 - (matrix?.e ?? 0) - width / 2;
  const top = rect.top + rect.height / 2 - (matrix?.f ?? 0) - height / 2;
  const display = style.display;
  // What the element inherits from where it sits, which the copy would lose at the end of the page.
  const inherited = {
    font: style.font,
    lineHeight: style.lineHeight,
    letterSpacing: style.letterSpacing,
    color: style.color,
    textAlign: style.textAlign,
  };
  const scale = Number.parseFloat(style.getPropertyValue("--enter-scale")) || 1;
  const shift = Number.parseFloat(style.getPropertyValue("--enter-shift")) || 0;
  const scrim = motion.scrim ? style.getPropertyValue("--color-bg-scrim").trim() : "";
  // The backdrop fades in by itself, so it has its own opacity while the dialog is still opening.
  const scrimOpacity = (scrim && window.getComputedStyle(element, "::backdrop").opacity) || "1";
  const time = milliseconds(style.getPropertyValue(motion.slow ? "--duration-slow" : "--menu-duration")) ?? LEAVE_MS;
  // Where the copy goes: beside the element when asked, and otherwise inside the dialog the element was opened
  // from, because nothing in the page can show above an open modal dialog.
  const parent = motion.inPlace ? element.parentElement : (element.parentElement?.closest("dialog") ?? null);
  const scrolled = [element, ...element.querySelectorAll<HTMLElement>("*")].map((node) => [
    node.scrollTop,
    node.scrollLeft,
  ]);

  queueMicrotask(() => {
    // Still showing: the cleanup was not a removal (React's development double run), so there is nothing to show.
    if (!gone()) return;
    const copy = element.cloneNode(true) as HTMLElement;
    copy.removeAttribute("id");
    for (const node of copy.querySelectorAll("[id], [name]")) {
      node.removeAttribute("id");
      // A copied radio button with the same name would take the checked state from a live one.
      node.removeAttribute("name");
    }
    copy.inert = true;
    copy.setAttribute("aria-hidden", "true");
    copy.setAttribute("data-leaving", "");
    Object.assign(copy.style, {
      position: "fixed",
      inset: "auto",
      left: `${left}px`,
      top: `${top}px`,
      width: `${width}px`,
      height: `${height}px`,
      boxSizing: "border-box",
      maxWidth: "none",
      maxHeight: "none",
      margin: "0",
      display,
      pointerEvents: "none",
      animation: "none",
      transition: "none",
    });
    if (!motion.keepLayer) copy.style.zIndex = "2147483647";
    if (!motion.inPlace) Object.assign(copy.style, inherited);

    const layers: HTMLElement[] = [];
    let backdrop: HTMLElement | null = null;
    if (scrim) {
      backdrop = document.createElement("div");
      backdrop.setAttribute("aria-hidden", "true");
      backdrop.setAttribute("data-leaving", "");
      Object.assign(backdrop.style, {
        position: "fixed",
        inset: "0",
        background: scrim,
        pointerEvents: "none",
        zIndex: "2147483646",
      });
      layers.push(backdrop);
    }
    layers.push(copy);
    const host =
      parent?.isConnected && (!(parent instanceof HTMLDialogElement) || parent.open) ? parent : document.body;
    host.append(...layers);
    [copy, ...copy.querySelectorAll<HTMLElement>("*")].forEach((node, index) => {
      const [scrollTop, scrollLeft] = scrolled[index] ?? [0, 0];
      if (scrollTop) node.scrollTop = scrollTop;
      if (scrollLeft) node.scrollLeft = scrollLeft;
    });

    const end =
      motion.to === "scale" && scale !== 1
        ? `scale(${scale})`
        : motion.to === "sink" && shift !== 0
          ? `translateY(${shift * (motion.distance ?? 1)}px)`
          : "none";
    const options: KeyframeAnimationOptions = { duration: time, easing: EASE_OUT, fill: "forwards" };
    const done = () => layers.forEach((layer) => layer.remove());
    const fade = copy.animate(
      [
        { opacity: from.opacity, transform: from.transform },
        { opacity: 0, transform: end },
      ],
      options,
    );
    backdrop?.animate([{ opacity: scrimOpacity }, { opacity: 0 }], options);
    fade.finished.then(done, done);
  });
}

/** A CSS time ("150ms", "0.3s") in milliseconds. */
function milliseconds(value: string) {
  const number = Number.parseFloat(value);
  if (!Number.isFinite(number)) return null;
  return value.trim().endsWith("ms") ? number : number * 1000;
}
