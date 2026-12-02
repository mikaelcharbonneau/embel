import { z } from "zod";

/**
 * Members and invitations of a workspace (docs/workspace-invitations.md). Shared by the routes and the
 * browser. The database enforces every rule; these schemas only check what crosses the wire.
 */

/** Invitations expire after this many days (the database's default). */
export const INVITATION_DAYS = 7;

/** A token is 32 random bytes, base64url without padding. It travels only in a URL fragment and request bodies. */
export const INVITATION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
export const invitationTokenSchema = z.string().regex(INVITATION_TOKEN_PATTERN);

/** Where the token sits in an invitation link: `/invite#t=<token>`. */
export const INVITATION_FRAGMENT_KEY = "t";

/** One email address, as people type it: trimmed, then checked loosely (the database lower-cases it). */
export const invitationEmailSchema = z
  .string()
  .trim()
  .min(3)
  .max(254)
  .regex(/^[^\s@<>()",;:\\[\]]+@[^\s@<>()",;:\\[\]]+\.[^\s@<>()",;:\\[\]]+$/u);

export const inviteByEmailInputSchema = z.strictObject({ email: invitationEmailSchema });
export const invitationTokenInputSchema = z.strictObject({ token: invitationTokenSchema });

const isoDate = z.iso.datetime({ offset: true });
const role = z.enum(["owner", "member"]);

export const workspaceMemberSchema = z.strictObject({
  userId: z.uuid(),
  /** The profile's full name; null when the person has not set one. */
  name: z.string().max(100).nullable(),
  email: z.string().max(320).nullable(),
  role,
  joinedAt: isoDate,
});
export type WorkspaceMember = z.infer<typeof workspaceMemberSchema>;

/** A pending (or expired) email invitation, as the owner sees it. Accepted and revoked ones are not listed. */
export const emailInvitationSchema = z.strictObject({
  id: z.uuid(),
  email: z.string().max(254),
  createdAt: isoDate,
  expiresAt: isoDate,
  expired: z.boolean(),
});
export type EmailInvitation = z.infer<typeof emailInvitationSchema>;

/** The workspace's invite link. Its token is shown once, when it is made; only its dates are kept. */
export const inviteLinkSchema = z.strictObject({
  id: z.uuid(),
  createdAt: isoDate,
  expiresAt: isoDate,
  expired: z.boolean(),
});
export type InviteLink = z.infer<typeof inviteLinkSchema>;

/** `GET /api/workspaces/[workspaceId]/members`. `invitations` and `link` are null for a member (owner only). */
export const workspaceMembersResponseSchema = z.strictObject({
  workspace: z.strictObject({ id: z.uuid(), name: z.string().min(1).max(80), role }),
  plan: z.strictObject({ id: z.string().min(1).max(40), name: z.string().min(1).max(40) }),
  /** People counting toward the plan's limit: members plus pending email invitations. */
  seats: z.strictObject({
    members: z.number().int().nonnegative(),
    pending: z.number().int().nonnegative(),
    limit: z.number().int().positive(),
  }),
  members: z.array(workspaceMemberSchema).max(1000),
  invitations: z.array(emailInvitationSchema).max(1000).nullable(),
  link: inviteLinkSchema.nullable(),
});
export type WorkspaceMembersOverview = z.infer<typeof workspaceMembersResponseSchema>;

/** How the invitation email went. `url` is the invitation's own link, given only when the email was not sent,
 * so the owner can pass it on themselves; it works only for the invited address. */
export const inviteByEmailResponseSchema = z.strictObject({
  invitation: emailInvitationSchema,
  delivery: z.enum(["sent", "unavailable", "failed"]),
  url: z.url().optional(),
});
export type InviteByEmailResponse = z.infer<typeof inviteByEmailResponseSchema>;

export const inviteLinkResponseSchema = z.strictObject({ link: inviteLinkSchema, url: z.url() });
export type InviteLinkResponse = z.infer<typeof inviteLinkResponseSchema>;

export const revokeInvitationResponseSchema = z.strictObject({ revoked: z.uuid() });
export const removeMemberResponseSchema = z.strictObject({ removed: z.uuid(), left: z.boolean() });

/** What the accept page shows before anyone signs in. `sentTo` is masked (j•••@e•••.com), email invitations only. */
export const invitationStates = ["open", "expired", "revoked", "used", "full"] as const;
export type InvitationState = (typeof invitationStates)[number];
export const invitationPreviewSchema = z.strictObject({
  kind: z.enum(["email", "link"]),
  state: z.enum(invitationStates),
  workspaceName: z.string().min(1).max(80),
  inviterName: z.string().min(1).max(100).nullable(),
  sentTo: z.string().max(80).nullable(),
  expiresAt: isoDate,
});
export type InvitationPreview = z.infer<typeof invitationPreviewSchema>;
export const invitationPreviewResponseSchema = z.strictObject({ invitation: invitationPreviewSchema });

export const acceptInvitationResponseSchema = z.strictObject({
  workspace: z.strictObject({ id: z.uuid(), name: z.string().min(1).max(80) }),
  alreadyMember: z.boolean(),
});
export type AcceptInvitationResponse = z.infer<typeof acceptInvitationResponseSchema>;

/** The `error.code` values these routes answer with, beyond the generic ones. */
export const invitationErrorCodes = [
  "workspace_full",
  "invitation_limit",
  "already_member",
  "owner_cannot_leave",
  "last_workspace",
  "invitation_expired",
  "invitation_revoked",
  "invitation_used",
  "invitation_wrong_email",
] as const;
export type InvitationErrorCode = (typeof invitationErrorCodes)[number];
