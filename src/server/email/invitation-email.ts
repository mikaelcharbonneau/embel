import "server-only";
import { INVITATION_DAYS } from "@/domain/workspace-members";
import type { EmailMessage } from "./send";

/**
 * The email that invites someone to a workspace (docs/workspace-invitations.md). Plain text plus a simple HTML
 * copy. The workspace and inviter names are chosen by people, so they are cleaned (no control characters, bounded)
 * and escaped in the HTML. Credits only, never money.
 */

/** Removes control and format characters (no header or layout tricks) and bounds the length. */
export function cleanName(value: string | null | undefined, max = 80): string | null {
  const clean = (value ?? "")
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  if (!clean) return null;
  const characters = [...clean];
  return characters.length > max ? `${characters.slice(0, max - 1).join("")}…` : clean;
}

const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/gu,
    (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!,
  );

export function invitationEmail(input: {
  invitationId: string;
  to: string;
  workspaceName: string;
  inviterName: string | null;
  url: string;
}): EmailMessage {
  const workspace = cleanName(input.workspaceName) ?? "a workspace";
  const inviter = cleanName(input.inviterName, 60);
  const subject = inviter
    ? `${inviter} invited you to “${workspace}” on Embel`
    : `You’re invited to “${workspace}” on Embel`;
  const opening = inviter
    ? `${inviter} invited you to join the workspace “${workspace}” on Embel.`
    : `You’re invited to join the workspace “${workspace}” on Embel.`;
  const about = "People in a workspace build its brands together and share its monthly credits.";
  const terms = `This invitation is for ${input.to} and expires in ${INVITATION_DAYS} days. Sign in or create an account with this email address to accept it. If you weren’t expecting it, you can ignore this email.`;
  const text = [opening, about, `Accept the invitation:\n${input.url}`, terms, "Embel"].join("\n\n");
  const html = `<!doctype html>
<html lang="en">
<body style="margin:0;padding:24px;background:#f7f7f5;color:#1a1a18;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:16px;line-height:1.5">
<div style="max-width:520px;margin:0 auto;padding:32px;background:#ffffff;border:1px solid #e4e4e0;border-radius:8px">
<p style="margin:0 0 16px">${escapeHtml(opening)}</p>
<p style="margin:0 0 24px">${escapeHtml(about)}</p>
<p style="margin:0 0 24px"><a href="${escapeHtml(input.url)}" style="display:inline-block;padding:10px 16px;background:#1a1a18;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600">Accept the invitation</a></p>
<p style="margin:0 0 16px;color:#5c5c57;font-size:14px">${escapeHtml(terms)}</p>
<p style="margin:0;color:#5c5c57;font-size:14px">Embel</p>
</div>
</body>
</html>`;
  return { to: input.to, subject, text, html, idempotencyKey: `workspace-invitation-${input.invitationId}` };
}
