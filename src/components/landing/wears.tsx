"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { looks, type LookId } from "./looks";

/** What each section of the page wears right now, so the list of sections can show it for the one on screen. */
export const sections = [
  { id: "jobs", label: "What it does" },
  { id: "steps", label: "How it works" },
  { id: "names", label: "Names" },
  { id: "logo", label: "Logo changes" },
  { id: "kit", label: "Downloads" },
  { id: "care", label: "Guidelines" },
  { id: "examples", label: "Examples" },
  { id: "compare", label: "Before and after" },
  { id: "price", label: "Price" },
  { id: "questions", label: "Questions" },
] as const;
export type SectionId = "top" | (typeof sections)[number]["id"] | "start";
export type Wear = { bg: string; text: string };

const neutral: Wear = { bg: "#1A1A1A", text: "#FFFFFF" };
export const wearOf = (id: LookId): Wear => ({ bg: looks[id].field.bg, text: looks[id].field.text });

const initial: Record<SectionId, Wear> = {
  top: wearOf("t2"),
  jobs: neutral,
  steps: wearOf("o1"),
  names: neutral,
  logo: wearOf("k1"),
  kit: wearOf("t1"),
  care: wearOf("t3"),
  examples: neutral,
  compare: wearOf("o2"),
  price: wearOf("k2"),
  questions: { bg: looks.o3.panel.bg, text: looks.o3.panel.text },
  start: wearOf("k3"),
};

const Wears = createContext<{ wears: Record<SectionId, Wear>; report: (id: SectionId, wear: Wear) => void }>({
  wears: initial,
  report: () => {},
});

export function WearsProvider({ children }: { children: ReactNode }) {
  const [wears, setWears] = useState(initial);
  const report = useCallback((id: SectionId, wear: Wear) => {
    setWears((now) => (now[id].bg === wear.bg && now[id].text === wear.text ? now : { ...now, [id]: wear }));
  }, []);
  const value = useMemo(() => ({ wears, report }), [wears, report]);
  return <Wears.Provider value={value}>{children}</Wears.Provider>;
}

export const useWears = () => useContext(Wears).wears;

/** For the sections that change clothes: tells the list of sections what this one wears now. */
export function useReportWear(id: SectionId, bg: string, text: string) {
  const { report } = useContext(Wears);
  useEffect(() => report(id, { bg, text }), [report, id, bg, text]);
}
