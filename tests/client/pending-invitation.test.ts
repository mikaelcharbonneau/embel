// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  afterSignInPath,
  forgetInvitation,
  pendingInvitationToken,
  rememberInvitation,
} from "@/components/invitations/pending-invitation";

// The invitation kept through sign-in (docs/workspace-invitations.md).
const TOKEN = "Kept_token_for_tests_only".padEnd(43, "k");
const HOUR = 60 * 60 * 1000;

beforeEach(() => window.localStorage.clear());

describe("a kept invitation", () => {
  it("lasts at most a day, and never past the invitation's own expiry", () => {
    const now = Date.parse("2026-12-02T10:00:00Z");
    rememberInvitation(TOKEN, "2026-12-09T10:00:00Z", now);
    expect(pendingInvitationToken(now + 23 * HOUR)).toBe(TOKEN);
    expect(pendingInvitationToken(now + 25 * HOUR)).toBeNull();
    // Reading an expired one removes it.
    expect(window.localStorage.length).toBe(0);
    rememberInvitation(TOKEN, "2026-12-02T12:00:00Z", now);
    expect(pendingInvitationToken(now + 3 * HOUR)).toBeNull();
  });

  it("keeps only well-formed tokens and ignores damaged storage", () => {
    rememberInvitation("short");
    expect(pendingInvitationToken()).toBeNull();
    window.localStorage.setItem("embel.invitation.v1", "{not json");
    expect(pendingInvitationToken()).toBeNull();
    window.localStorage.setItem("embel.invitation.v1", JSON.stringify({ token: "x".repeat(43) + "<", until: 9e15 }));
    expect(pendingInvitationToken()).toBeNull();
  });

  it("sends sign-in to /invite while kept, before a kept prompt", () => {
    expect(afterSignInPath(false)).toBe("/brands");
    expect(afterSignInPath(true)).toBe("/");
    rememberInvitation(TOKEN);
    expect(afterSignInPath(true)).toBe("/invite");
    forgetInvitation();
    expect(afterSignInPath(false)).toBe("/brands");
  });
});
