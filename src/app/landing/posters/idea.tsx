"use client";

import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { AppLink } from "./app-link";
import { fitIdea, type IdeaFit } from "./fit-idea";
import { startBrand } from "./start-brand";
import styles from "./posters.module.css";

type Idea = { idea: string; setIdea: (idea: string) => void; start: () => void };

const IdeaContext = createContext<Idea | null>(null);

/** Holds what the visitor typed in the first poster, so every Start on the page takes it along. */
export function IdeaProvider({ children }: { children: React.ReactNode }) {
  const [idea, setIdea] = useState("");
  const start = useCallback(() => startBrand(idea), [idea]);
  const value = useMemo(() => ({ idea, setIdea, start }), [idea, start]);
  return <IdeaContext value={value}>{children}</IdeaContext>;
}

export function useIdea() {
  const value = useContext(IdeaContext);
  if (!value) throw new Error("useIdea needs an IdeaProvider");
  return value;
}

/** A link to Embel's Home that takes a typed idea along. Opening it in a new tab still works. */
export function StartLink({ children, ...props }: Omit<ComponentProps<"a">, "href" | "onClick">) {
  const { start } = useIdea();
  return (
    <AppLink
      {...props}
      href="/"
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
        event.preventDefault();
        start();
      }}
    >
      {children}
    </AppLink>
  );
}

/** Sizes the idea to the slab while it is typed. Until something is typed the stylesheet sets the example. */
export function useIdeaFit(idea: string) {
  const [fit, setFit] = useState<IdeaFit | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const ruler = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const box = field.current;
    const probe = ruler.current;
    if (!box || !probe) return;
    const measure = () => {
      if (!idea) return setFit(null);
      const em = (width: number) => {
        probe.style.fontStretch = `${width}%`;
        return probe.getBoundingClientRect().width / 100;
      };
      const small = window.matchMedia("(max-width: 699px)").matches;
      const full = Number.parseFloat(getComputedStyle(box).getPropertyValue("--full")) || 80;
      const room = box.clientWidth - 4;
      setFit(fitIdea({ narrow: em(62), normal: em(100), wide: em(125) }, room, full, small ? [44, 34, 27] : [44, 34]));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box.parentElement ?? box);
    void document.fonts?.ready.then(measure);
    return () => observer.disconnect();
  }, [idea]);

  // A wrapped idea grows the slab; a single line keeps the height the stylesheet gives it.
  useLayoutEffect(() => {
    const box = field.current;
    if (!box) return;
    box.style.height = "";
    if (fit?.wrap) box.style.height = `${box.scrollHeight}px`;
  }, [fit, idea]);

  return {
    field,
    fit,
    ruler: (
      <span ref={ruler} className={styles.ruler} aria-hidden="true">
        {idea}
      </span>
    ),
  };
}
