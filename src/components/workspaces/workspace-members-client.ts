import type { z } from "zod";
import {
  acceptInvitationResponseSchema,
  invitationErrorCodes,
  invitationPreviewResponseSchema,
  inviteByEmailResponseSchema,
  inviteLinkResponseSchema,
  removeMemberResponseSchema,
  revokeInvitationResponseSchema,
  workspaceMembersResponseSchema,
  type InvitationErrorCode,
} from "@/domain/workspace-members";
import { workspacesResponseSchema } from "@/domain/workspaces";

/**
 * The browser side of members and invitations: same-origin requests to the routes under
 * `/api/workspaces/[workspaceId]/members|invitations` and `/api/invitations/*`. Writes carry the person fence
 * (`X-Embel-Account`). Only known error codes are kept; server messages are never shown as they are.
 */

const KNOWN_CODES = [
  ...invitationErrorCodes,
  "not_found",
  "unauthenticated",
  "invalid_input",
  "bot_detected",
  "forbidden_origin",
  "integration_unavailable",
  "workspace_unavailable",
] as const;
export type MembersErrorCode = InvitationErrorCode | (typeof KNOWN_CODES)[number];

export class MembersRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code?: MembersErrorCode,
  ) {
    super("The workspace request could not be completed.");
    this.name = "MembersRequestError";
  }
}

async function errorCode(response: Response): Promise<MembersErrorCode | undefined> {
  if (response.headers.get("content-type")?.split(";", 1)[0]?.trim() !== "application/json") return undefined;
  if (Number(response.headers.get("content-length")) > 4096) return undefined;
  try {
    const text = await response.text();
    if (text.length > 4096) return undefined;
    const body = JSON.parse(text) as { error?: { code?: unknown } } | null;
    const code = body?.error?.code;
    return KNOWN_CODES.find((known) => known === code);
  } catch {
    return undefined;
  }
}

async function request<T>(
  path: string,
  schema: z.ZodType<T>,
  options: { signal?: AbortSignal; method?: "GET" | "POST" | "DELETE"; body?: unknown; accountId?: string },
): Promise<T> {
  const body = options.body === undefined ? undefined : JSON.stringify(options.body);
  let response: Response;
  try {
    response = await fetch(path, {
      method: options.method ?? "GET",
      credentials: "same-origin",
      mode: "same-origin",
      cache: "no-store",
      signal: options.signal,
      headers: {
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(options.accountId ? { "X-Embel-Account": options.accountId } : {}),
      },
      ...(body === undefined ? {} : { body }),
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new MembersRequestError(0);
  }
  if (!response.ok) throw new MembersRequestError(response.status, await errorCode(response));
  const parsed = schema.safeParse(await response.json().catch(() => undefined));
  if (!parsed.success) throw new MembersRequestError(502);
  return parsed.data;
}

const base = (workspaceId: string) => `/api/workspaces/${encodeURIComponent(workspaceId)}`;

export const workspaceMembersApi = {
  /** The person's workspaces as the server now sees them. It names no workspace, so one just left isn't refused:
   * the answer's `workspaceId` is where the person is now. */
  workspaces: (signal?: AbortSignal) => request("/api/workspaces", workspacesResponseSchema, { signal }),
  list: (workspaceId: string, signal?: AbortSignal) =>
    request(`${base(workspaceId)}/members`, workspaceMembersResponseSchema, { signal }),
  invite: (workspaceId: string, email: string, accountId: string, signal?: AbortSignal) =>
    request(`${base(workspaceId)}/invitations`, inviteByEmailResponseSchema, {
      method: "POST",
      body: { email },
      accountId,
      signal,
    }),
  createLink: (workspaceId: string, accountId: string, signal?: AbortSignal) =>
    request(`${base(workspaceId)}/invitations/link`, inviteLinkResponseSchema, {
      method: "POST",
      body: {},
      accountId,
      signal,
    }),
  revoke: (workspaceId: string, invitationId: string, accountId: string, signal?: AbortSignal) =>
    request(`${base(workspaceId)}/invitations/${encodeURIComponent(invitationId)}`, revokeInvitationResponseSchema, {
      method: "DELETE",
      accountId,
      signal,
    }),
  /** The owner removes someone; naming yourself leaves the workspace. */
  remove: (workspaceId: string, userId: string, accountId: string, signal?: AbortSignal) =>
    request(`${base(workspaceId)}/members/${encodeURIComponent(userId)}`, removeMemberResponseSchema, {
      method: "DELETE",
      accountId,
      signal,
    }),
  preview: (token: string, signal?: AbortSignal) =>
    request("/api/invitations/preview", invitationPreviewResponseSchema, {
      method: "POST",
      body: { token },
      signal,
    }),
  accept: (token: string, accountId: string, signal?: AbortSignal) =>
    request("/api/invitations/accept", acceptInvitationResponseSchema, {
      method: "POST",
      body: { token },
      accountId,
      signal,
    }),
};

/** Plain words for a failed request, by what the person was doing. */
export function membersErrorMessage(
  error: unknown,
  action: "load" | "invite" | "link" | "revoke" | "remove" | "leave",
) {
  const code = error instanceof MembersRequestError ? error.code : undefined;
  const status = error instanceof MembersRequestError ? error.status : undefined;
  switch (code) {
    case "workspace_full":
      return "Every place on this workspace’s plan is taken, counting pending invitations. Remove someone or cancel an invitation first.";
    case "invitation_limit":
      return "This workspace has sent as many invitations as it can today. Try again tomorrow.";
    case "already_member":
      return "This person is already in the workspace.";
    case "owner_cannot_leave":
      return "The owner can’t leave the workspace. Transfer it to someone else first.";
    case "last_workspace":
      return "You can’t leave your only workspace. Create another workspace first, or ask the owner to remove you.";
    case "invalid_input":
      return action === "invite"
        ? "Enter a valid email address, like name@example.com."
        : "Check the details and try again.";
    case "not_found":
    case "workspace_unavailable":
      return "This workspace isn’t available to you anymore.";
    case "unauthenticated":
      return "Your session has ended. Sign in again to continue.";
    case "bot_detected":
      return "This request couldn’t be verified. Refresh the page and try again.";
  }
  if (status === 429) return "Too many requests. Wait a little before trying again.";
  if (status === 0) return "Embel couldn’t be reached. Check your connection and try again.";
  switch (action) {
    case "load":
      return "Members couldn’t be loaded. Try again.";
    case "invite":
      return "The invitation couldn’t be created. Try again.";
    case "link":
      return "The invite link couldn’t be changed. Try again.";
    case "revoke":
      return "The invitation couldn’t be cancelled. Try again.";
    case "remove":
      return "This person couldn’t be removed. Try again.";
    case "leave":
      return "You couldn’t leave the workspace. Try again.";
  }
}
