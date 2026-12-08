import "server-only";

/**
 * How App Attest is used, from the environment (docs/environment-variables.md):
 *
 * - `EMBEL_APP_ATTEST`: `off` (the default, and anything unknown), `report` or `enforce`.
 *   - `off`: the app's AI requests skip BotID on their Bearer token alone, as since December 7. The attest
 *     routes answer 503 and the app keeps working without a key.
 *   - `report`: the attest routes work and each app AI request's assertion is checked, and the outcome
 *     logged, but a missing or failed one still goes through. For trying it on real phones.
 *   - `enforce`: an app AI request needs a valid assertion (403 `app_attest_required` otherwise).
 * - `EMBEL_APP_ATTEST_APP_IDS`: the App IDs accepted, comma-separated, each `TEAMID.bundle.id`
 *   (for example `ABCDE12345.com.embel.ios`). Without one the mode is `off`.
 * - `EMBEL_APP_ATTEST_ALLOW_DEVELOPMENT`: `true` also accepts keys from App Attest's development
 *   environment (apps run from Xcode). Leave unset in production once the app is in the App Store.
 */
export type AppAttestMode = "off" | "report" | "enforce";

export type AppAttestConfiguration = {
  mode: AppAttestMode;
  appIds: readonly string[];
  allowDevelopment: boolean;
};

const APP_ID = /^[A-Z0-9]{10}\.[A-Za-z0-9.-]{1,200}$/;

export function appAttestConfiguration(env: Record<string, string | undefined> = process.env): AppAttestConfiguration {
  const appIds = (env.EMBEL_APP_ATTEST_APP_IDS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter((value) => APP_ID.test(value));
  const requested = env.EMBEL_APP_ATTEST?.trim().toLowerCase();
  const mode: AppAttestMode =
    appIds.length > 0 && (requested === "report" || requested === "enforce") ? requested : "off";
  return { mode, appIds, allowDevelopment: env.EMBEL_APP_ATTEST_ALLOW_DEVELOPMENT?.trim().toLowerCase() === "true" };
}
