"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { createLocalDraft } from "@/components/workspace/local-drafts";
import { rememberPromptForSignIn } from "@/components/workspace/prompt-recovery";
import { FIRST_WORDS, sentence, type BlankName, type Words } from "./words";

type Start = {
  words: Words;
  setWord: (name: BlankName, value: string) => void;
  /** Opens Embel with the sentence already in the prompt box. */
  startWithSentence: () => void;
  /** The same from further down the page: a sentence nobody touched is left out. */
  start: () => void;
};

const StartContext = createContext<Start | null>(null);

export function StartProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [words, setWords] = useState<Words>(FIRST_WORDS);
  const [touched, setTouched] = useState(false);

  const setWord = useCallback((name: BlankName, value: string) => {
    setTouched(true);
    setWords((current) => ({ ...current, [name]: value }));
  }, []);

  const value = useMemo<Start>(() => {
    const open = (description: string) => {
      if (description) {
        // Home picks up a remembered prompt, signed in or not. Without storage it opens empty.
        const draft = createLocalDraft({
          title: "",
          scope: "complete_brand",
          description,
          suppliedName: "",
          namingNotes: "",
          identityNotes: "",
          example: false,
        });
        if (draft) rememberPromptForSignIn(draft);
      }
      router.push("/");
    };
    return {
      words,
      setWord,
      startWithSentence: () => open(sentence(words)),
      start: () => open(touched ? sentence(words) : ""),
    };
  }, [words, touched, setWord, router]);

  return <StartContext value={value}>{children}</StartContext>;
}

export function useStart(): Start {
  const start = useContext(StartContext);
  if (!start) throw new Error("useStart needs a StartProvider around it");
  return start;
}
