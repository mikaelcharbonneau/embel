import type { Metadata } from "next";
import { InvitationPage } from "@/components/invitations/invitation-page";

export const metadata: Metadata = { title: "Invitation", referrer: "no-referrer" };

/** A workspace invitation. The token is in the address's fragment (`#t=…`), which browsers never send to the
 * server; the page reads it in the browser (docs/workspace-invitations.md). */
export default function InvitePage() {
  return <InvitationPage />;
}
