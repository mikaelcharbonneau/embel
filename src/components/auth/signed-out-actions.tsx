"use client";

import Link from "next/link";
import { SidebarLink } from "@/components/journey/app-sidebar";
import { preparePromptForSignIn } from "@/components/workspace/prompt-recovery";

/** The two ways in for a signed-out visitor. At the bottom of the sidebar, Create account is the filled action under
 * Sign in; on a page that asks someone to sign in, Sign in leads. Both keep an unsent Home prompt for after sign-in. */
export function SignedOutActions({ placement }: { placement: "sidebar" | "page" }) {
  const keepPrompt = (event: React.MouseEvent) => {
    if (!preparePromptForSignIn()) event.preventDefault();
  };
  if (placement === "sidebar")
    return (
      <>
        <SidebarLink href="/sign-in" icon="arrow-right" label="Sign in" onClick={keepPrompt} />
        <SidebarLink href="/sign-up" icon="user" label="Create account" primary onClick={keepPrompt} />
      </>
    );
  return (
    <div className="e-cluster">
      <Link className="e-button e-button--primary" href="/sign-in" onClick={keepPrompt}>
        Sign in
      </Link>
      <Link className="e-button e-button--secondary" href="/sign-up" onClick={keepPrompt}>
        Create account
      </Link>
    </div>
  );
}
