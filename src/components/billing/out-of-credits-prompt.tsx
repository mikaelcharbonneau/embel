"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useAccountSession } from "@/components/workspace/account-session";
import { sessionWorkspace } from "./billing-workspace";
import { onOutOfCredits } from "./out-of-credits";
import "@/styles/plans.css";

/** Shown wherever a step was refused for lack of credits. The credits are the workspace's, so the prompt names
 * it. The step's own message still says when the credits renew and what is kept; this offers the plans. Never a
 * cost estimate. */
export function OutOfCreditsPrompt({ pathname }: { pathname: string }) {
  const { session } = useAccountSession();
  const workspaceName = session.status === "ready" ? sessionWorkspace(session).name : null;
  const [open, setOpen] = useState(false);
  useEffect(() => onOutOfCredits(() => setOpen(true)), []);
  // Reaching the Plans page answers the prompt.
  if (open && pathname === "/plans") setOpen(false);
  if (!open || pathname === "/plans") return null;
  return (
    <aside className="out-of-credits-prompt" role="status" aria-live="polite" aria-label="Out of credits">
      <strong className="out-of-credits-title">
        {workspaceName ? (
          <>
            {/* The name in bold: "Out of credits in My workspace" must not read as the person speaking. */}
            Out of credits in <b className="out-of-credits-workspace">{workspaceName}</b> for this month
          </>
        ) : (
          "You’re out of credits for this month"
        )}
      </strong>
      <div className="out-of-credits-actions">
        <button type="button" className="button secondary small" onClick={() => setOpen(false)}>
          Not now
        </button>
        <Link className="button primary small" href="/plans" onClick={() => setOpen(false)}>
          See plans
        </Link>
      </div>
    </aside>
  );
}
