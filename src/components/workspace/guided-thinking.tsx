"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { ShimmerText } from "./chat-motion";
import { Workspace } from "./workspace-layout";
import { WorkspaceReplyBox } from "./workspace-reply";

/** Embel is composing a reply: one plain sentence that shimmers while it works. Stopping is in the reply box. */
export function GuidedThinking({ label = "Thinking…", action }: { label?: string; action?: ReactNode }) {
  return (
    <div className="e-thinking" role="status" aria-label={label === "Thinking…" ? "Embel is thinking" : label}>
      <ShimmerText>{label}</ShimmerText>
      {action}
    </div>
  );
}

/** Keeps the submitted prompt visible while its account project is being saved, in the shape of the conversation
 * it opens into, so nothing jumps when it opens: the brief and Embel's status in the messages, an empty reply box
 * that cannot be used yet, and no question attached to it (the competitors appear once they are found). */
export function OpeningGuidedConversation({
  prompt,
  status = "Saving your project…",
  href,
}: {
  prompt: string;
  status?: string;
  href?: string | null;
}) {
  return (
    <div className="guided-interview guided-interview-opening">
      <Workspace
        log={
          <>
            <div className="e-turn e-turn--user e-turn--settled">
              <div className="e-turn__bubble">
                <p className="e-turn__text">{prompt}</p>
                {/* The place of the brief's Edit button, which arrives with the saved project: the bubble keeps its
                    width, so the prompt does not move. */}
                <div className="guided-brief-editor" aria-hidden="true">
                  <span className="e-icon-button e-icon-button--sm brief-edit-trigger" />
                </div>
              </div>
            </div>
            <article className="e-turn e-turn--settled" aria-label="Embel status">
              <div className="e-turn__main">
                <GuidedThinking
                  label={status}
                  action={
                    href && (
                      <Link className="e-link" href={href}>
                        Open saved project
                      </Link>
                    )
                  }
                />
              </div>
            </article>
          </>
        }
        reply={
          <section className="conversation-reply" aria-label="Strategy composer">
            <WorkspaceReplyBox value="" onChange={() => undefined} action={null} readOnly textDisabled />
          </section>
        }
      />
    </div>
  );
}
