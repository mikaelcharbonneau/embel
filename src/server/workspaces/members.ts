import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import {
  INVITATION_FRAGMENT_KEY,
  invitationPreviewSchema,
  workspaceMembersResponseSchema,
  type AcceptInvitationResponse,
  type InvitationPreview,
  type InviteByEmailResponse,
  type InviteLinkResponse,
  type WorkspaceMembersOverview,
} from "@/domain/workspace-members";
import { getApplicationOrigin } from "../config";
import { invitationEmail } from "../email/invitation-email";
import { sendEmail, type EmailResult } from "../email/send";
import { ApiError, logServerError, type ApiErrorCode } from "../http/errors";

/**
 * Members and invitations of a workspace (docs/workspace-invitations.md). Every rule (owner only, seats, daily cap,
 * expiry, single use, matching confirmed email) is enforced by the database functions; this module makes tokens,
 * sends the email and turns database answers into API answers.
 *
 * Tokens: 32 random bytes, base64url. Only their SHA-256 is stored or sent to the database. A token is never logged
 * and travels only in a URL fragment (`/invite#t=…`) and request bodies.
 */

export function hashInvitationToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function newInvitationToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashInvitationToken(token) };
}

export function invitationUrl(token: string, origin: string = getApplicationOrigin()): string {
  return `${origin}/invite#${INVITATION_FRAGMENT_KEY}=${token}`;
}

/** "jane.doe@example.co.uk" → "j•••@e•••.uk": enough to recognise an address, not to learn one. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 1) return "•••";
  const local = [...email.slice(0, at)];
  const domain = email.slice(at + 1);
  const dot = domain.lastIndexOf(".");
  const top = dot > 0 ? domain.slice(dot + 1) : "";
  const host = [...(dot > 0 ? domain.slice(0, dot) : domain)];
  const masked = `${local[0]}•••@${host[0] ?? ""}•••${top && top.length <= 24 ? `.${top}` : ""}`;
  return masked.slice(0, 80);
}

const failures: Record<string, ApiErrorCode> = {
  unauthenticated: "unauthenticated",
  email_unconfirmed: "unauthenticated",
  not_found: "not_found",
  invalid_input: "invalid_input",
  workspace_full: "workspace_full",
  invitation_limit: "invitation_limit",
  already_member: "already_member",
  owner_cannot_leave: "owner_cannot_leave",
  last_workspace: "last_workspace",
  invitation_expired: "invitation_expired",
  invitation_revoked: "invitation_revoked",
  invitation_used: "invitation_used",
  invitation_wrong_email: "invitation_wrong_email",
};

/** Turns a database refusal into the API's answer. Anything unexpected is "unavailable", never its message. */
function databaseFailure(error: { message?: unknown; code?: unknown } | null): void {
  if (!error) return;
  const message = typeof error.message === "string" ? error.message : "";
  const mapped = failures[message];
  if (mapped) throw new ApiError(mapped);
  if (error.code === "P0002" || error.code === "PGRST116") throw new ApiError("not_found");
  if (error.code === "22023" || error.code === "22P02") throw new ApiError("invalid_input");
  throw new ApiError("integration_unavailable");
}

function onlyRow<T>(schema: z.ZodType<T>, data: unknown): T {
  const rows = z.array(z.unknown()).safeParse(data);
  const list = rows.success ? rows.data : [data];
  if (list.length !== 1) throw new ApiError("integration_unavailable");
  const parsed = schema.safeParse(list[0]);
  if (!parsed.success) throw new ApiError("integration_unavailable");
  return parsed.data;
}

const id = (value: string) => {
  const parsed = z.uuid().safeParse(value);
  if (!parsed.success) throw new ApiError("not_found");
  return parsed.data.toLowerCase();
};
const timestamp = z.string().transform((value, context) => {
  const time = Date.parse(value);
  if (Number.isNaN(time)) {
    context.addIssue({ code: "custom", message: "invalid date" });
    return z.NEVER;
  }
  return new Date(time).toISOString();
});
const expired = (expiresAt: string) => Date.parse(expiresAt) <= Date.now();

const membersAnswer = workspaceMembersResponseSchema
  .omit({ invitations: true, link: true, workspace: true })
  .extend({ workspace: z.strictObject({ id: z.uuid(), name: z.string().min(1).max(80) }) });
const invitationsAnswer = workspaceMembersResponseSchema.pick({ invitations: true, link: true }).extend({
  invitations: workspaceMembersResponseSchema.shape.invitations.unwrap(),
});

/** The members (any member), and for the owner the pending invitations and the invite link. The person's role
 * comes from the member list; the database checks it again for the invitations. */
export async function readWorkspaceMembers(
  client: SupabaseClient,
  workspaceId: string,
  me: string,
): Promise<WorkspaceMembersOverview> {
  const workspace = id(workspaceId);
  const listed = await client.rpc("list_workspace_members", { p_workspace_id: workspace });
  databaseFailure(listed.error);
  const members = membersAnswer.safeParse(listed.data);
  if (!members.success) throw new ApiError("integration_unavailable");
  const role = members.data.members.find((member) => member.userId.toLowerCase() === me.toLowerCase())?.role;
  if (!role) throw new ApiError("not_found");
  let owned: z.infer<typeof invitationsAnswer> | null = null;
  if (role === "owner") {
    const invited = await client.rpc("list_workspace_invitations", { p_workspace_id: workspace });
    // Ownership moved meanwhile: answered as for a member.
    if (invited.error?.code !== "P0002") {
      databaseFailure(invited.error);
      const parsed = invitationsAnswer.safeParse(invited.data);
      if (!parsed.success) throw new ApiError("integration_unavailable");
      owned = parsed.data;
    }
  }
  const answer = workspaceMembersResponseSchema.safeParse({
    ...members.data,
    workspace: { ...members.data.workspace, role: owned ? "owner" : "member" },
    invitations: owned?.invitations ?? null,
    link: owned?.link ?? null,
  });
  if (!answer.success) throw new ApiError("integration_unavailable");
  return answer.data;
}

const invitedRow = z.object({
  invitation_id: z.uuid(),
  email: z.string().min(3).max(254),
  created_at: timestamp,
  expires_at: timestamp,
  workspace_name: z.string().min(1).max(80),
  inviter_name: z.string().nullable(),
});

/**
 * Invites an address. The answer is the same whether or not the address has an Embel account. When the email
 * could not be sent (no email service here, or it failed), the answer carries the invitation's own link so the
 * owner can pass it on; that link works only for the invited address.
 */
export async function inviteByEmail(
  client: SupabaseClient,
  workspaceId: string,
  email: string,
  deps: { send?: typeof sendEmail; origin?: string } = {},
): Promise<InviteByEmailResponse> {
  const { token, hash } = newInvitationToken();
  const { data, error } = await client.rpc("invite_workspace_member", {
    p_workspace_id: id(workspaceId),
    p_email: email,
    p_token_hash: hash,
  });
  databaseFailure(error);
  const row = onlyRow(invitedRow, data);
  const url = invitationUrl(token, deps.origin ?? getApplicationOrigin());
  let result: EmailResult;
  try {
    result = await (deps.send ?? sendEmail)(
      invitationEmail({
        invitationId: row.invitation_id,
        to: row.email,
        workspaceName: row.workspace_name,
        inviterName: row.inviter_name,
        url,
      }),
    );
  } catch (cause) {
    logServerError("invitation_email_failed", cause);
    result = { status: "failed", retryable: true };
  }
  if (result.status === "rejected" || result.status === "failed")
    logServerError("invitation_email_not_sent", new Error(result.status));
  const invitation = {
    id: row.invitation_id,
    email: row.email,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    expired: expired(row.expires_at),
  };
  if (result.status === "sent") return { invitation, delivery: "sent" };
  return { invitation, delivery: result.status === "unavailable" ? "unavailable" : "failed", url };
}

const linkRow = z.object({ invitation_id: z.uuid(), created_at: timestamp, expires_at: timestamp });

/** Makes the workspace's invite link, replacing (and so revoking) the one before. The link is shown once. */
export async function createInviteLink(
  client: SupabaseClient,
  workspaceId: string,
  origin: string = getApplicationOrigin(),
): Promise<InviteLinkResponse> {
  const { token, hash } = newInvitationToken();
  const { data, error } = await client.rpc("create_workspace_invite_link", {
    p_workspace_id: id(workspaceId),
    p_token_hash: hash,
  });
  databaseFailure(error);
  const row = onlyRow(linkRow, data);
  return {
    link: {
      id: row.invitation_id,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      expired: expired(row.expires_at),
    },
    url: invitationUrl(token, origin),
  };
}

export async function revokeInvitation(client: SupabaseClient, workspaceId: string, invitationId: string) {
  const { data, error } = await client.rpc("revoke_workspace_invitation", {
    p_workspace_id: id(workspaceId),
    p_invitation_id: id(invitationId),
  });
  databaseFailure(error);
  const revoked = z.uuid().safeParse(data);
  if (!revoked.success) throw new ApiError("integration_unavailable");
  return { revoked: revoked.data.toLowerCase() };
}

/** Removes a member (the owner) or, when the person names themselves, leaves the workspace. */
export async function removeMember(client: SupabaseClient, workspaceId: string, userId: string, me: string) {
  const person = id(userId);
  const leaving = person === me.toLowerCase();
  const { data, error } = leaving
    ? await client.rpc("leave_workspace", { p_workspace_id: id(workspaceId) })
    : await client.rpc("remove_workspace_member", { p_workspace_id: id(workspaceId), p_user_id: person });
  databaseFailure(error);
  const removed = z.uuid().safeParse(data);
  if (!removed.success || removed.data.toLowerCase() !== person) throw new ApiError("integration_unavailable");
  return { removed: person, left: leaving };
}

const previewRow = z.object({
  kind: z.enum(["email", "link"]),
  state: z.enum(["open", "expired", "revoked", "used", "full"]),
  workspace_name: z.string().min(1).max(80),
  inviter_name: z.string().nullable(),
  email: z.string().nullable(),
  expires_at: timestamp,
});

/** What the accept page shows. Server only, with the service role: anonymous database calls never see invitations. */
export async function previewInvitation(admin: SupabaseClient, token: string): Promise<InvitationPreview> {
  const { data, error } = await admin.rpc("workspace_invitation_preview", { p_token_hash: hashInvitationToken(token) });
  databaseFailure(error);
  const rows = z.array(z.unknown()).safeParse(data);
  if (rows.success && rows.data.length === 0) throw new ApiError("not_found");
  const row = onlyRow(previewRow, data);
  const preview = invitationPreviewSchema.safeParse({
    kind: row.kind,
    state: row.state,
    workspaceName: row.workspace_name,
    inviterName: row.inviter_name?.trim().slice(0, 100) || null,
    sentTo: row.kind === "email" && row.email ? maskEmail(row.email) : null,
    expiresAt: row.expires_at,
  });
  if (!preview.success) throw new ApiError("integration_unavailable");
  return preview.data;
}

const acceptedRow = z.object({
  workspace_id: z.uuid(),
  workspace_name: z.string().min(1).max(80),
  already_member: z.boolean(),
});

/** Joins the workspace with the signed-in person's own login: the database checks everything under the
 * workspace's member lock. */
export async function acceptInvitation(client: SupabaseClient, token: string): Promise<AcceptInvitationResponse> {
  const { data, error } = await client.rpc("accept_workspace_invitation", {
    p_token_hash: hashInvitationToken(token),
  });
  databaseFailure(error);
  const row = onlyRow(acceptedRow, data);
  return {
    workspace: { id: row.workspace_id.toLowerCase(), name: row.workspace_name },
    alreadyMember: row.already_member,
  };
}
