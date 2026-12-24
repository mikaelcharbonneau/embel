"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent } from "react";
import { Arrow } from "./parts";
import s from "./hero.module.css";

/**
 * One changeable word of a sentence: the word itself is the button, its menu lists other words and takes typed ones.
 * The menu opens under the word, inside the sentence's block, and closes on Escape, on a choice, or when focus or a
 * press goes elsewhere.
 */
export function SentenceMenu({
  label,
  value,
  options,
  open,
  onOpen,
  onClose,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly string[];
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const word = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [typed, setTyped] = useState("");
  const [place, setPlace] = useState({ left: 0, above: false });

  // Keeps the menu inside the sentence's block and on the screen: under its word, or above it when there is no room.
  useLayoutEffect(() => {
    if (!open || !word.current || !menu.current) return;
    const block = word.current.parentElement!.parentElement!.getBoundingClientRect();
    const at = word.current.getBoundingClientRect();
    const height = menu.current.offsetHeight + 24;
    const below = window.innerHeight - at.bottom;
    setPlace({
      left: Math.min(0, block.right - at.left - menu.current.offsetWidth),
      above: below < height && at.top > below,
    });
  }, [open, value]);

  useEffect(() => {
    if (!open) return;
    const picked = menu.current?.querySelector<HTMLElement>("[aria-pressed='true']");
    (picked ?? menu.current?.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true });
    const press = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menu.current?.contains(target) && !word.current?.contains(target)) onClose();
    };
    document.addEventListener("pointerdown", press);
    return () => document.removeEventListener("pointerdown", press);
    // The menu takes focus once, when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const choose = (next: string) => {
    word.current?.focus({ preventScroll: true });
    setTyped("");
    if (next === value) onClose();
    else onChange(next);
  };
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      word.current?.focus({ preventScroll: true });
      onClose();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const stops = [...menu.current!.querySelectorAll<HTMLElement>("[data-option], input")];
    const at = stops.indexOf(document.activeElement as HTMLElement);
    stops[(at + (event.key === "ArrowDown" ? 1 : -1) + stops.length) % stops.length]!.focus();
  };
  const leave = (event: FocusEvent<HTMLSpanElement>) => {
    if (open && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) onClose();
  };

  return (
    <span className={s.slot} onBlur={leave}>
      <button
        ref={word}
        type="button"
        className={s.word}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={`${value}. ${label} Change it`}
        onClick={() => (open ? onClose() : onOpen())}
      >
        {value}
      </button>
      {open && (
        <div
          ref={menu}
          id={id}
          className={s.menu}
          role="dialog"
          aria-label={label}
          data-above={place.above || undefined}
          style={{ left: place.left }}
          onKeyDown={keys}
        >
          <p className={s.menuTitle}>{label}</p>
          <ul>
            {options.map((option) => (
              <li key={option}>
                <button
                  type="button"
                  className={s.option}
                  data-option
                  aria-pressed={option === value}
                  onClick={() => choose(option)}
                >
                  {option}
                </button>
              </li>
            ))}
          </ul>
          <form
            className={s.own}
            onSubmit={(event) => {
              event.preventDefault();
              if (typed.trim()) choose(typed.trim());
            }}
          >
            <label htmlFor={`${id}-own`}>Or type your own</label>
            <span className={s.ownField}>
              <input
                id={`${id}-own`}
                value={typed}
                maxLength={80}
                autoComplete="off"
                enterKeyHint="done"
                onChange={(event) => setTyped(event.target.value)}
              />
              <button type="submit" aria-label="Use these words" disabled={!typed.trim()}>
                <Arrow />
              </button>
            </span>
          </form>
        </div>
      )}
    </span>
  );
}
