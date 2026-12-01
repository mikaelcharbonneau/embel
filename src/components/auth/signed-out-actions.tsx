"use client";

import Link from "next/link";
import { preparePromptForSignIn } from "@/components/workspace/prompt-recovery";

/** Keeps an unsent Home prompt for after sign-in; cancels the navigation when it can't be kept. Every Sign in and
 * Create account link uses it, including the two at the bottom of the sidebar (src/components/workspace/app-shell.tsx). */
export function keepPromptForSignIn(event: React.MouseEvent) {
  if (!preparePromptForSignIn()) event.preventDefault();
}

/** The two ways in on a page that asks someone to sign in: Sign in leads. */
export function SignedOutActions({ placement }: { placement: "page" }) {
  return (
    <div className="e-cluster" data-placement={placement}>
      <Link className="e-button e-button--primary" href="/sign-in" onClick={keepPromptForSignIn}>
        Sign in
      </Link>
      <Link className="e-button e-button--secondary" href="/sign-up" onClick={keepPromptForSignIn}>
        Create account
      </Link>
    </div>
  );
}
