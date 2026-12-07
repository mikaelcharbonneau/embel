import "server-only";
import { checkBotId } from "botid/server";
import { appAccessToken } from "../auth/app-token";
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
 * `assertNotBot` for the routes that start AI work (owner's decision, December 7, 2026). A request from the
 * iPhone app can't carry BotID's browser challenge, so it is checked by its Bearer token instead: these
 * routes verify that token with the Auth server before anything else, so a made-up token gets 401 and
 * starts nothing, and credits, daily limits, the cost caps and the WAF rate limits still apply. Apple App
 * Attest is to replace this before the app is public. Never use it on a route that works without an
 * account (the account forms), where a Bearer header proves nothing.
 */
export async function assertNotBotUnlessApp(request: Request): Promise<void> {
  if (appAccessToken(request.headers)) return;
  await assertNotBot();
}
