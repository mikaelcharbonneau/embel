"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

/**
 * Dictation with the browser's own speech-to-text (Web Speech API). Where the browser has none, `supported` is
 * false and the mic is not shown. Finished phrases are handed to `onText`; nothing is sent anywhere by Embel.
 */

type RecognitionResult = { isFinal: boolean; 0: { transcript: string } };
type RecognitionEvent = { resultIndex: number; results: ArrayLike<RecognitionResult> };
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: RecognitionEvent) => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type RecognitionConstructor = new () => Recognition;

function recognitionConstructor(): RecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const scope = window as unknown as {
    SpeechRecognition?: RecognitionConstructor;
    webkitSpeechRecognition?: RecognitionConstructor;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

const noSubscribe = () => () => {};

export function useDictation(onText: (text: string) => void) {
  const supported = useSyncExternalStore(
    noSubscribe,
    () => recognitionConstructor() !== null,
    () => false,
  );
  const [listening, setListening] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const recognition = useRef<Recognition | null>(null);
  const handler = useRef(onText);
  useEffect(() => {
    handler.current = onText;
  });
  useEffect(() => () => recognition.current?.abort(), []);

  function start() {
    const Constructor = recognitionConstructor();
    if (!Constructor || recognition.current) return;
    const next = new Constructor();
    next.lang = navigator.language || "en-US";
    next.continuous = true;
    next.interimResults = false;
    next.onresult = (event) => {
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (result?.isFinal) handler.current(result[0].transcript.trim());
      }
    };
    next.onerror = (event) => {
      if (event.error === "not-allowed" || event.error === "service-not-allowed") setBlocked(true);
    };
    next.onend = () => {
      recognition.current = null;
      setListening(false);
    };
    recognition.current = next;
    setBlocked(false);
    try {
      next.start();
      setListening(true);
    } catch {
      recognition.current = null;
    }
  }

  function stop() {
    recognition.current?.stop();
  }

  return { supported, listening, blocked, toggle: listening ? stop : start, stop };
}
