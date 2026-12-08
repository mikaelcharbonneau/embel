import "server-only";
import { checkBotId } from "botid/server";
import { checkAppAssertion } from "../app/attest/request";
import { appAttestConfiguration } from "../app/attest/config";
import { accessTokenSubject, appAccessToken } from "../auth/app-token";
import { ApiError, logServerError } from "./errors";

/** How long a route waits for BotID's verdict before letting the request through. */
const BOT_CHECK_TIMEOUT_MS = 3000;

/**
 * Blocks requests that Vercel BotID classifies as automated (403 `bot_detected`) before they
 * can start paid AI work. Call it first in the handler of every route that starts a run.
 *
 * Fails open: if BotID is unreachable, errors, or is slower than the timeout, the request
 * continues (and the failure is logged), so a BotID outage cannot stop generation. The
 * database's credits, daily limits and cost cap still apply to every request.
 * Outside Vercel (local development, CI) there is no BotID service, so the check is skipped.
 */
export async function assertNotBot(): Promise<void> {
  if (process.env.VERCEL !== "1") return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let verdict: Awaited<ReturnType<typeof checkBotId>>;
  try {
    verdict = await Promise.race([
      checkBotId(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("botid_timeout")), BOT_CHECK_TIMEOUT_MS);
      }),
    ]);
  } catch (error) {
    logServerError("botid_check_failed", error);
    return;
  } finally {
    clearTimeout(timer);
  }
  if (verdict.isBot) throw new ApiError("bot_detected");
}

/**
 * `assertNotBot` for the routes that start AI work. A request from the iPhone app can't carry BotID's
 * browser challenge, so it is checked by what the app can prove instead (docs/iphone-app-access.md):
 *
 * - Always: its Bearer token. These routes verify it with the Auth server before anything else, so a
 *   made-up token gets 401 and starts nothing, and credits, daily limits, the cost caps and the WAF rate
 *   limits still apply (owner's decision, December 7, 2026).
 * - With `EMBEL_APP_ATTEST=report` or `enforce`: its Apple App Attest assertion, which only the genuine
 *   app on a genuine iPhone can make. `report` checks and logs it but lets the request through either
 *   way; `enforce` answers 403 `app_attest_required` when it is missing or wrong. If the check itself
 *   can't run (the database is unreachable), the request goes through and the failure is logged, as
 *   BotID fails open.
 *
 * Never use it on a route that works without an account (the account forms), where a Bearer header
 * proves nothing.
 */
export async function assertNotBotUnlessApp(request: Request): Promise<void> {
  const token = appAccessToken(request.headers);
  if (!token) return assertNotBot();
  const configuration = appAttestConfiguration();
  if (configuration.mode === "off") return;
  const outcome = await checkAppAssertion(request, accessTokenSubject(token), configuration);
  if (outcome !== "valid") {
    logServerError("app_attest_check", new Error("app_attest"), { outcome, mode: configuration.mode });
  }
  if (configuration.mode === "enforce" && outcome !== "valid" && outcome !== "unavailable") {
    throw new ApiError("app_attest_required");
  }
}
