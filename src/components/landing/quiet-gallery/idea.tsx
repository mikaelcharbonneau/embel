"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { keepPromptForSignIn } from "@/components/auth/signed-out-actions";
import { useAccountSession } from "@/components/workspace/account-session";
import { beforePromptSignInEvent } from "@/components/workspace/prompt-recovery";
import { Arrow } from "./arrow";
import { keepIdea } from "./keep-idea";
import styles from "./quiet-gallery.module.css";
import { begin, field, openEmbel, signIn } from "./words";

const IdeaContext = createContext<{ idea: string; setIdea: (idea: string) => void } | null>(null);

/** One idea for the whole page: what is typed in the first field is already in the last one. */
export function IdeaProvider({ children }: { children: ReactNode }) {
  const [idea, setIdea] = useState("");
  // Sign in and Create account links tell the page before they leave (signed-out-actions.tsx), as they tell Home.
  useEffect(() => {
    const keep = () => void (idea.trim() && keepIdea(idea));
    window.addEventListener(beforePromptSignInEvent, keep);
    return () => window.removeEventListener(beforePromptSignInEvent, keep);
  }, [idea]);
  return <IdeaContext value={{ idea, setIdea }}>{children}</IdeaContext>;
}

/**
 * The page's main button: a one-line field with Begin inside. Beginning keeps the idea in this browser and opens
 * sign-up over the page; the idea is then waiting on Home. Nothing is sent to an AI model from here.
 */
export function IdeaField({ id }: { id: string }) {
  const context = useContext(IdeaContext);
  if (!context) throw new Error("IdeaField needs an IdeaProvider.");
  const { idea, setIdea } = context;
  const { session } = useAccountSession();
  const router = useRouter();
  const messageId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<string | null>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!idea.trim()) {
      setMessage(field.empty);
      input.current?.focus();
      return;
    }
    // A browser that can't keep the idea says so once, then lets the person through.
    if (!keepIdea(idea) && message !== field.notKept) {
      setMessage(field.notKept);
      return;
    }
    setMessage(null);
    router.push(session.status === "ready" ? "/" : "/sign-up");
  }

  return (
    <form className={styles.field} action="/sign-up" onSubmit={submit}>
      <label className="sr-only" htmlFor={id}>
        {field.label}
      </label>
      <input
        ref={input}
        id={id}
        type="text"
        value={idea}
        maxLength={12_000}
        placeholder={field.placeholder}
        autoComplete="off"
        enterKeyHint="go"
        aria-invalid={message ? true : undefined}
        aria-describedby={message ? messageId : undefined}
        onChange={(event) => {
          setIdea(event.target.value);
          setMessage(null);
        }}
      />
      <button type="submit" className={styles.button}>
        <span>
          {begin}
          <Arrow />
        </span>
      </button>
      <p id={messageId} className={styles.fieldMessage} role="status">
        {message}
      </p>
    </form>
  );
}

/** The way back in for people who already have an account; it keeps what they typed first. */
export function SignInLink() {
  const { session } = useAccountSession();
  return session.status === "ready" ? (
    <Link href="/">{openEmbel}</Link>
  ) : (
    <Link href="/sign-in" onClick={keepPromptForSignIn}>
      {signIn}
    </Link>
  );
}
