import { randomBytes } from "node:crypto";
import { appAttestConfiguration } from "@/server/app/attest/config";
import { supabaseAppAttestStore } from "@/server/app/attest/store";
import { appAccessToken } from "@/server/auth/app-token";
import { getVerifiedAccountContext } from "@/server/auth/context";
import { ApiError, errorResponse, privateJson } from "@/server/http/errors";

export const dynamic = "force-dynamic";

/**
 * A one-time challenge for the iPhone app to attest a new App Attest key with (docs/iphone-app-access.md).
 * App only (Bearer token). Lasts five minutes; at most 20 an hour per account. Answers 503 while App
 * Attest is switched off (`EMBEL_APP_ATTEST`), and the app then carries on without a key.
 */
export async function POST(request: Request) {
  try {
    if (!appAccessToken(request.headers)) throw new ApiError("unauthenticated");
    if (appAttestConfiguration().mode === "off") throw new ApiError("integration_unavailable");
    const { user } = await getVerifiedAccountContext(request.signal);
    const challenge = randomBytes(32).toString("base64url");
    const issued = await supabaseAppAttestStore().issueChallenge(user.id, challenge);
    if (issued === "rate_limited") throw new ApiError("auth_rate_limited");
    return privateJson({ challenge }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
