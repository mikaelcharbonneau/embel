"use client";

import { useEffect, useRef, useState, type RefObject } from "react";

/*
 * Smart scrolling and message motion for the brand conversation (docs/chat-feedback.md), the behaviour of
 * AI Elements' Conversation (use-stick-to-bottom) fitted to Embel's layout, whose scroller changes with the
 * layout (the page column, or the side chat beside the panel) and is reversed on wide screens so it keeps to
 * the end by itself:
 * - while the person is at the end, new content keeps them there;
 * - once they scroll up, nothing moves them and "Jump to latest" appears;
 * - messages and folded answers that arrive after the conversation opened slide in (`e-turn--enter`); those
 *   already there don't.
 */

const NEAR_END_PX = 48;
/** What slides in when it is added to the conversation: a message, and an answer folding into it. */
const ARRIVING = ".e-turn, .e-answer, .guided-choice-answer";

function scrollerOf(node: HTMLElement): HTMLElement | null {
  for (let element = node.parentElement; element; element = element.parentElement) {
    const overflow = getComputedStyle(element).overflowY;
    if ((overflow === "auto" || overflow === "scroll") && element.scrollHeight > element.clientHeight + 1)
      return element;
  }
  return null;
}
const reversed = (element: HTMLElement) => getComputedStyle(element).flexDirection === "column-reverse";
/** Distance from the newest content. A reversed scroller is at its end at 0 and goes negative upwards. */
const fromEnd = (element: HTMLElement) =>
  reversed(element) ? Math.abs(element.scrollTop) : element.scrollHeight - element.clientHeight - element.scrollTop;
const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
function toEnd(element: HTMLElement, smooth: boolean) {
  element.scrollTo({
    top: reversed(element) ? 0 : element.scrollHeight,
    behavior: smooth && !reducedMotion() ? "smooth" : "auto",
  });
}

export function useConversationFollow(log: RefObject<HTMLElement | null>) {
  const [away, setAway] = useState(false);
  const atEnd = useRef(true);
  useEffect(() => {
    const node = log.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const check = () => {
      const scroller = scrollerOf(node);
      atEnd.current = !scroller || fromEnd(scroller) < NEAR_END_PX;
      setAway(!atEnd.current);
    };
    // Scroll events don't bubble: listen while capturing, for whichever scroller holds the conversation now.
    const onScroll = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && target.contains(node)) check();
    };
    addEventListener("scroll", onScroll, { capture: true, passive: true });
    // New content: follow it when the person was at the end (a reversed scroller does that by itself).
    const resized = new ResizeObserver(() => {
      const scroller = scrollerOf(node);
      if (scroller && atEnd.current && !reversed(scroller)) toEnd(scroller, true);
      else check();
    });
    resized.observe(node);
    // Messages added from now on slide in.
    const added = new MutationObserver((records) => {
      for (const record of records)
        for (const child of record.addedNodes) {
          if (!(child instanceof HTMLElement)) continue;
          const turns = child.matches(ARRIVING) ? [child] : [...child.querySelectorAll<HTMLElement>(ARRIVING)];
          for (const turn of turns) turn.classList.add("e-turn--enter");
        }
    });
    added.observe(node, { childList: true, subtree: true });
    check();
    return () => {
      removeEventListener("scroll", onScroll, { capture: true });
      resized.disconnect();
      added.disconnect();
    };
  }, [log]);
  function jump() {
    const node = log.current;
    const scroller = node && scrollerOf(node);
    if (!scroller) return;
    atEnd.current = true;
    setAway(false);
    toEnd(scroller, true);
  }
  return { away, jump };
}
