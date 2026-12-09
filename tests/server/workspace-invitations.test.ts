import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { createHash } from "node:crypto";
import { sendEmail, type EmailMessage, type EmailResult } from "@/server/email/send";
import { cleanName, invitationEmail } from "@/server/email/invitation-email";
import {
  acceptInvitation,
  createInviteLink,
  hashInvitationToken,
  invitationUrl,
  inviteByEmail,
  maskEmail,
  newInvitationToken,
  previewInvitation,
  removeMember,
} from "@/server/workspaces/members";
import { ApiError } from "@/server/http/errors";
import { INVITATION_TOKEN_PATTERN } from "@/domain/workspace-members";
import type { SupabaseClient } from "@supabase/supabase-js";

// Workspaces, part 5 (docs/workspace-invitations.md). Synthetic ids and addresses only; no network, no database.
const WORKSPACE = "3f1c2b8e-5d4a-4c6b-9e7f-0a1b2c3d4e5f";
const INVITATION = "7a6b5c4d-3e2f-4a1b-8c9d-0e1f2a3b4c5d";
const ME = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const ORIGIN = "https://embel.example.test";

type Rpc = ReturnType<typeof vi.fn<(name: string, args: Record<string, unknown>) => Promise<unknown>>>;
const clientWith = (rpc: Rpc) => ({ rpc }) as unknown as SupabaseClient;
const answer = (data: unknown, error: unknown = null) => vi.fn(async () => ({ data, error })) as unknown as Rpc;

// The clock stands still on the day these invitations were made, so their seven days never run out under the tests.
const NOW = new Date("2026-12-02T10:00:00Z");

let logged: string[];
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  logged = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const)
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(" ")));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("invitation tokens", () => {
  it("are 32 random bytes in base64url, and only their SHA-256 is kept", () => {
    const first = newInvitationToken();
    const second = newInvitationToken();
    expect(first.token).toMatch(INVITATION_TOKEN_PATTERN);
    expect(Buffer.from(first.token, "base64url")).toHaveLength(32);
    expect(first.token).not.toBe(second.token);
    expect(first.hash).toBe(createHash("sha256").update(first.token).digest("hex"));
    expect(hashInvitationToken(first.token)).toBe(first.hash);
  });

  it("travel in the link's fragment, which browsers never send to a server", () => {
    const { token } = newInvitationToken();
    const url = new URL(invitationUrl(token, ORIGIN));
    expect(url.origin).toBe(ORIGIN);
    expect(url.pathname).toBe("/invite");
    expect(url.search).toBe("");
    expect(url.hash).toBe(`#t=${token}`);
  });
});

describe("masked addresses", () => {
  it.each([
    ["jane.doe@example.com", "j•••@e•••.com"],
    ["a@b.io", "a•••@b•••.io"],
    ["Person@Mail.Example.co.uk", "P•••@M•••.uk"],
    ["nodomain", "•••"],
  ])("%s → %s", (email, masked) => expect(maskEmail(email)).toBe(masked));
});

describe("the invitation email", () => {
  const message = (over: Partial<Parameters<typeof invitationEmail>[0]> = {}) =>
    invitationEmail({
      invitationId: INVITATION,
      to: "invitee@example.test",
      workspaceName: "Studio North",
      inviterName: "Ada Lovelace",
      url: `${ORIGIN}/invite#t=${"A".repeat(43)}`,
      ...over,
    });

  it("names the inviter and the workspace, links the invitation, speaks of credits only", () => {
    const email = message();
    expect(email.subject).toBe("Ada Lovelace invited you to “Studio North” on Embel");
    expect(email.text).toContain("Ada Lovelace invited you to join the workspace “Studio North” on Embel.");
    expect(email.text).toContain(`${ORIGIN}/invite#t=${"A".repeat(43)}`);
    expect(email.text).toContain("share its monthly credits");
    expect(email.text).toContain("expires in 7 days");
    expect(email.html).toContain(`href="${ORIGIN}/invite#t=${"A".repeat(43)}"`);
    for (const money of ["$", "USD", "price", "€"]) {
      expect(email.text).not.toContain(money);
      expect(email.html).not.toContain(money);
    }
    // Repeating the send for one invitation sends one email.
    expect(email.idempotencyKey).toBe(`workspace-invitation-${INVITATION}`);
  });

  it("works without an inviter name", () => {
    const email = message({ inviterName: null });
    expect(email.subject).toBe("You’re invited to “Studio North” on Embel");
    expect(email.text.startsWith("You’re invited to join the workspace “Studio North” on Embel.")).toBe(true);
  });

  it("escapes names in the HTML and strips anything that could break a header", () => {
    const email = message({
      workspaceName: `<script>alert("x")</script> & Co`,
      inviterName: "Eve\r\nBcc: victim@example.test",
    });
    expect(email.html).not.toContain("<script>");
    expect(email.html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; Co");
    expect(email.subject).not.toMatch(/[\r\n]/u);
    expect(cleanName("  a\u0000b‮c  ")).toBe("a b c");
    expect(cleanName("   ")).toBeNull();
    expect([...cleanName("x".repeat(200))!]).toHaveLength(80);
  });

  it("is well formed for the email module (it is not rejected)", async () => {
    const fetcher = vi.fn(async () => Response.json({ ID: "mailpit-1" }));
    const result = await sendEmail(message(), {
      env: { EMBEL_LOCAL_MAILPIT_URL: "http://127.0.0.1:54324" },
      fetch: fetcher as unknown as typeof fetch,
    });
    expect(result).toEqual({ status: "sent", id: "mailpit-1" });
  });
});

const invitedRow = {
  invitation_id: INVITATION,
  email: "invitee@example.test",
  created_at: "2026-12-02T10:00:00+00:00",
  expires_at: "2026-12-09T10:00:00+00:00",
  workspace_name: "Studio North",
  inviter_name: "Ada Lovelace",
};

describe("inviting by email", () => {
  const send = (result: EmailResult | Error) =>
    vi.fn<(message: EmailMessage) => Promise<EmailResult>>(async () => {
      if (result instanceof Error) throw result;
      return result;
    });

  it("stores only the token's hash and emails the link that carries the token", async () => {
    const rpc = answer([invitedRow]);
    const mailer = send({ status: "sent", id: "email-1" });
    const result = await inviteByEmail(clientWith(rpc), WORKSPACE, "Invitee@Example.test", {
      send: mailer,
      origin: ORIGIN,
    });
    expect(rpc).toHaveBeenCalledTimes(1);
    const [name, args] = rpc.mock.calls[0]!;
    expect(name).toBe("invite_workspace_member");
    expect(args).toMatchObject({ p_workspace_id: WORKSPACE, p_email: "Invitee@Example.test" });
    expect(args.p_token_hash).toMatch(/^[0-9a-f]{64}$/u);
    const email = mailer.mock.calls[0]![0];
    const token = /#t=([A-Za-z0-9_-]{43})/u.exec(email.text)![1]!;
    expect(hashInvitationToken(token)).toBe(args.p_token_hash);
    expect(email.to).toBe("invitee@example.test");
    expect(result).toEqual({
      invitation: {
        id: INVITATION,
        email: "invitee@example.test",
        createdAt: "2026-12-02T10:00:00.000Z",
        expiresAt: "2026-12-09T10:00:00.000Z",
        expired: false,
      },
      delivery: "sent",
    });
    // The owner never receives a sent invitation's token.
    expect(JSON.stringify(result)).not.toContain(token);
    expect(logged.join("\n")).not.toContain(token);
  });

  it.each([
    [{ status: "unavailable" } as EmailResult, "unavailable"],
    [{ status: "failed", retryable: true } as EmailResult, "failed"],
    [{ status: "rejected" } as EmailResult, "failed"],
    [new Error("network down"), "failed"],
  ])("offers the invitation's own link when the email isn't sent (%o)", async (outcome, delivery) => {
    const mailer = send(outcome);
    const result = await inviteByEmail(clientWith(answer([invitedRow])), WORKSPACE, "invitee@example.test", {
      send: mailer,
      origin: ORIGIN,
    });
    expect(result.delivery).toBe(delivery);
    const token = /#t=([A-Za-z0-9_-]{43})/u.exec(result.url!)![1]!;
    expect(result.url).toBe(`${ORIGIN}/invite#t=${token}`);
    expect(logged.join("\n")).not.toContain(token);
    expect(logged.join("\n")).not.toContain("invitee@example.test");
  });

  it.each([
    ["workspace_full", "workspace_full", 409],
    ["invitation_limit", "invitation_limit", 429],
    ["already_member", "already_member", 409],
    ["not_found", "not_found", 404],
    ["invalid_input", "invalid_input", 422],
    ["something the database said", "integration_unavailable", 503],
  ])("turns the database's %s into %s without sending anything", async (message, code, status) => {
    const mailer = send({ status: "sent", id: "never" });
    const failure = await inviteByEmail(
      clientWith(answer(null, { message, code: "P0001" })),
      WORKSPACE,
      "invitee@example.test",
      { send: mailer, origin: ORIGIN },
    ).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiError);
    expect(failure).toMatchObject({ code, status });
    expect(mailer).not.toHaveBeenCalled();
  });

  it("refuses a workspace id that is not an id before asking the database", async () => {
    const rpc = answer([invitedRow]);
    await expect(inviteByEmail(clientWith(rpc), "nope", "invitee@example.test")).rejects.toMatchObject({
      code: "not_found",
    });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("the invite link", () => {
  it("is made with a fresh token whose hash alone reaches the database", async () => {
    const rpc = answer([
      { invitation_id: INVITATION, created_at: "2026-12-02T10:00:00Z", expires_at: "2026-12-09T10:00:00Z" },
    ]);
    const result = await createInviteLink(clientWith(rpc), WORKSPACE, ORIGIN);
    const token = /#t=([A-Za-z0-9_-]{43})$/u.exec(result.url)![1]!;
    expect(rpc).toHaveBeenCalledWith("create_workspace_invite_link", {
      p_workspace_id: WORKSPACE,
      p_token_hash: hashInvitationToken(token),
    });
    expect(result.link).toEqual({
      id: INVITATION,
      createdAt: "2026-12-02T10:00:00.000Z",
      expiresAt: "2026-12-09T10:00:00.000Z",
      expired: false,
    });
  });
});

describe("the accept page's preview", () => {
  const token = "B".repeat(43);
  it("looks the invitation up by hash and masks the address it was sent to", async () => {
    const rpc = answer([
      {
        kind: "email",
        state: "open",
        workspace_name: "Studio North",
        inviter_name: "Ada Lovelace",
        email: "invitee@example.test",
        expires_at: "2026-12-09T10:00:00Z",
      },
    ]);
    expect(await previewInvitation(clientWith(rpc), token)).toEqual({
      kind: "email",
      state: "open",
      workspaceName: "Studio North",
      inviterName: "Ada Lovelace",
      sentTo: "i•••@e•••.test",
      expiresAt: "2026-12-09T10:00:00.000Z",
    });
    expect(rpc).toHaveBeenCalledWith("workspace_invitation_preview", { p_token_hash: hashInvitationToken(token) });
  });

  it("is not found for an unknown token, and a link shows no address", async () => {
    await expect(previewInvitation(clientWith(answer([])), token)).rejects.toMatchObject({ code: "not_found" });
    const link = await previewInvitation(
      clientWith(
        answer([
          {
            kind: "link",
            state: "full",
            workspace_name: "Studio North",
            inviter_name: null,
            email: null,
            expires_at: "2026-12-09T10:00:00Z",
          },
        ]),
      ),
      token,
    );
    expect(link).toMatchObject({ kind: "link", state: "full", sentTo: null, inviterName: null });
  });
});

describe("accepting", () => {
  const token = "C".repeat(43);
  it("joins with the person's own login and answers the workspace", async () => {
    const rpc = answer([
      { workspace_id: WORKSPACE.toUpperCase(), workspace_name: "Studio North", already_member: false },
    ]);
    expect(await acceptInvitation(clientWith(rpc), token)).toEqual({
      workspace: { id: WORKSPACE, name: "Studio North" },
      alreadyMember: false,
    });
    expect(rpc).toHaveBeenCalledWith("accept_workspace_invitation", { p_token_hash: hashInvitationToken(token) });
  });

  it.each([
    ["invitation_expired", 410],
    ["invitation_revoked", 410],
    ["invitation_used", 409],
    ["invitation_wrong_email", 403],
    ["workspace_full", 409],
  ])("answers %s as %i", async (message, status) => {
    await expect(acceptInvitation(clientWith(answer(null, { message, code: "PT409" })), token)).rejects.toMatchObject({
      code: message,
      status,
    });
  });

  it("asks an unconfirmed account to sign in again", async () => {
    await expect(
      acceptInvitation(clientWith(answer(null, { message: "email_unconfirmed", code: "PT403" })), token),
    ).rejects.toMatchObject({ code: "unauthenticated" });
  });
});

describe("removing and leaving", () => {
  it("removes someone else, and leaves when the person names themselves", async () => {
    const remove = answer(OTHER);
    expect(await removeMember(clientWith(remove), WORKSPACE, OTHER, ME)).toEqual({ removed: OTHER, left: false });
    expect(remove).toHaveBeenCalledWith("remove_workspace_member", { p_workspace_id: WORKSPACE, p_user_id: OTHER });
    const leave = answer(ME);
    expect(await removeMember(clientWith(leave), WORKSPACE, ME.toUpperCase(), ME)).toEqual({ removed: ME, left: true });
    expect(leave).toHaveBeenCalledWith("leave_workspace", { p_workspace_id: WORKSPACE });
  });

  it("explains that the owner can't leave", async () => {
    await expect(
      removeMember(clientWith(answer(null, { message: "owner_cannot_leave", code: "PT409" })), WORKSPACE, ME, ME),
    ).rejects.toMatchObject({ code: "owner_cannot_leave", status: 409 });
  });
});
