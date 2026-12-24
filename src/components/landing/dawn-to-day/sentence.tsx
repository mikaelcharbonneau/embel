"use client";

import { useEffect, useId, useRef, useState } from "react";
import styles from "./dawn-to-day.module.css";
import { ArrowTile, Chevron } from "./glyphs";
import { useStart } from "./start";
import { SUGGESTIONS, type BlankName } from "./words";

/** The main button of the page: a sentence with three blanks, already filled in. */
export function Sentence() {
  const { startWithSentence } = useStart();
  return (
    <form
      className={styles.sentenceForm}
      onSubmit={(event) => {
        event.preventDefault();
        startWithSentence();
      }}
    >
      <div className={styles.sentence}>
        <span>
          I&rsquo;m starting <Blank name="what" /> for <Blank name="who" end="." />
        </span>{" "}
        <span>
          It should feel <Blank name="feel" end="." />
        </span>
      </div>
      <div className={styles.go}>
        <button type="submit" className={styles.button}>
          Start my brand
          <ArrowTile />
        </button>
        <p className={styles.promise}>Free to start. Your idea stays yours, and it never trains AI.</p>
      </div>
    </form>
  );
}

/** The same button, further down the page. */
export function StartButton({ className = "" }: { className?: string }) {
  const { start } = useStart();
  return (
    <button type="button" className={`${styles.button} ${className}`} onClick={start}>
      Start my brand
      <ArrowTile />
    </button>
  );
}

/** One blank: type anything, or open the list and pick. */
function Blank({ name, end = "" }: { name: BlankName; end?: string }) {
  const { words, setWord } = useStart();
  const { label, options } = SUGGESTIONS[name];
  const value = words[name];
  const id = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);

  // The list is a popover, so it opens above the flowers. It follows its blank while the page scrolls.
  useEffect(() => {
    const menu = list.current;
    if (!open || !menu) return;
    const place = () => {
      const box = input.current?.getBoundingClientRect();
      if (!box) return;
      const left = Math.max(16, Math.min(box.left, document.documentElement.clientWidth - menu.offsetWidth - 16));
      const below = box.bottom + 8;
      const fits = below + menu.offsetHeight <= window.innerHeight - 8;
      menu.style.left = `${left}px`;
      menu.style.top = `${fits ? below : Math.max(8, box.top - menu.offsetHeight - 8)}px`;
    };
    menu.showPopover?.();
    place();
    window.addEventListener("scroll", place, { passive: true });
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place);
      window.removeEventListener("resize", place);
      menu.hidePopover?.();
    };
  }, [open]);

  const show = () => {
    setActive(options.indexOf(value));
    setOpen(true);
  };
  const choose = (option: string) => {
    setWord(name, option);
    setOpen(false);
  };

  return (
    <span className={styles.blankAndEnd}>
      <span className={styles.blank} data-value={value || " "}>
        <input
          ref={input}
          role="combobox"
          aria-label={label}
          aria-expanded={open}
          aria-controls={id}
          aria-autocomplete="none"
          aria-activedescendant={open && active >= 0 ? `${id}-${active}` : undefined}
          autoComplete="off"
          autoCapitalize="none"
          maxLength={90}
          size={1}
          value={value}
          onChange={(event) => {
            setWord(name, event.target.value);
            setOpen(false);
          }}
          onFocus={(event) => event.target.select()}
          onClick={() => (open ? setOpen(false) : show())}
          onBlur={() => setOpen(false)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              if (!open) return show();
              const step = event.key === "ArrowDown" ? 1 : -1;
              setActive((current) =>
                current < 0 && step < 0 ? options.length - 1 : (current + step + options.length) % options.length,
              );
            } else if (event.key === "Escape" && open) {
              event.preventDefault();
              setOpen(false);
            } else if (event.key === "Enter" && open) {
              // Enter closes the list; a second Enter sends the sentence.
              event.preventDefault();
              if (active >= 0) choose(options[active]!);
              else setOpen(false);
            }
          }}
        />
        <Chevron />
      </span>
      {end}
      <ul ref={list} id={id} role="listbox" aria-label={label} popover="manual" className={styles.menu}>
        {options.map((option, index) => (
          <li
            key={option}
            id={`${id}-${index}`}
            role="option"
            aria-selected={option === value}
            data-active={index === active || undefined}
            // Keeps the caret in the blank.
            onPointerDown={(event) => event.preventDefault()}
            onPointerMove={() => setActive(index)}
            onClick={() => choose(option)}
          >
            {option}
          </li>
        ))}
      </ul>
    </span>
  );
}
