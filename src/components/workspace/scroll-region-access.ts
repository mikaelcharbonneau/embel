"use client";

import { useEffect, type RefObject } from "react";

const SCROLLER = ".reply-question__body";
const FOCUSABLE =
  "a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex='-1'])";

/**
 * A question's options scroll inside the reply box. When they overflow and nothing inside can take focus (every
 * option is disabled while a save is checked, say), a keyboard can't scroll them. Such a list becomes one tab stop,
 * named after its question, so the arrow keys scroll it. Lists with focusable options stay as they are: tabbing
 * through the options scrolls them into view.
 */
export function useKeyboardScrollableQuestions(container: RefObject<HTMLElement | null>, active: boolean) {
  useEffect(() => {
    const host = container.current;
    if (!active || !host || typeof ResizeObserver === "undefined") return;
    const marked = new Set<HTMLElement>();
    let frame = 0;
    const resize = new ResizeObserver(() => schedule());
    const observed = new Set<HTMLElement>();
    function update() {
      frame = 0;
      for (const body of host!.querySelectorAll<HTMLElement>(SCROLLER)) {
        if (!observed.has(body)) {
          observed.add(body);
          resize.observe(body);
        }
        // querySelector looks only at the options inside, never at the list's own tab stop.
        const needsStop = body.scrollHeight - body.clientHeight > 1 && !body.querySelector(FOCUSABLE);
        if (needsStop && !marked.has(body)) {
          body.tabIndex = 0;
          body.setAttribute("role", "region");
          const title = body.parentElement?.querySelector<HTMLElement>(".reply-question__title");
          if (title?.id) body.setAttribute("aria-labelledby", title.id);
          else body.setAttribute("aria-label", "Options");
          marked.add(body);
        } else if (!needsStop && marked.has(body)) unmark(body);
      }
      for (const body of marked) if (!host!.contains(body)) marked.delete(body);
    }
    function unmark(body: HTMLElement) {
      // Keep focus on the page if the list loses its tab stop while focused.
      if (document.activeElement === body) host!.focus({ preventScroll: true });
      body.removeAttribute("tabindex");
      body.removeAttribute("role");
      body.removeAttribute("aria-labelledby");
      body.removeAttribute("aria-label");
      marked.delete(body);
    }
    function schedule() {
      if (!frame) frame = window.requestAnimationFrame(update);
    }
    const mutations = new MutationObserver(schedule);
    mutations.observe(host, { subtree: true, childList: true, attributes: true, attributeFilter: ["disabled"] });
    schedule();
    return () => {
      window.cancelAnimationFrame(frame);
      mutations.disconnect();
      resize.disconnect();
      for (const body of [...marked]) unmark(body);
    };
  }, [container, active]);
}
