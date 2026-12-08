import { describe, expect, it } from "vitest";
import { AccountRequestError, safeAccountErrorCode } from "@/components/workspace/account-api";
import { strategyErrorMessage } from "@/components/workspace/account-strategy-client";

// The words a refused Strategy start shows in the brand conversation. Found by the browser journey
// (tests/journey/recovery.spec.ts): today's limit used to read as a vague capacity problem.

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("strategyErrorMessage", () => {
  it("says today's limit plainly, and when to come back", () => {
    expect(strategyErrorMessage(new AccountRequestError(429, "daily_limit"))).toBe(
      "You’ve reached today’s limit for this step. Try again tomorrow. Your conversation is saved.",
    );
  });

  it("treats a 429 without a code (a rate limit in front of the app) as a short wait", () => {
    expect(strategyErrorMessage(new AccountRequestError(429))).toBe(
      "Too many requests right now. Your conversation is saved. Wait a moment, then try again.",
    );
  });
});

describe("safeAccountErrorCode", () => {
  it("keeps the daily_limit code of a 429", async () => {
    expect(await safeAccountErrorCode(json(429, { error: { code: "daily_limit", message: "x" } }))).toBe("daily_limit");
  });

  it("drops any other 429 code", async () => {
    expect(await safeAccountErrorCode(json(429, { error: { code: "auth_rate_limited" } }))).toBeUndefined();
  });
});
