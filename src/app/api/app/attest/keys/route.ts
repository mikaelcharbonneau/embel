import { z } from "zod";
import { appAttestConfiguration } from "@/server/app/attest/config";
import { supabaseAppAttestStore } from "@/server/app/attest/store";
import { AppAttestError, attestationClientDataHash, verifyAttestation } from "@/server/app/attest/verify";
import { appAccessToken } from "@/server/auth/app-token";
import { getVerifiedAccountContext } from "@/server/auth/context";
import { ApiError, errorResponse, logServerError, privateJson } from "@/server/http/errors";
import { readJson } from "@/server/http/request";

export const dynamic = "force-dynamic";

const keySchema = z.strictObject({
  // What DCAppAttestService.generateKey() returned: the base64 SHA-256 of the key.
  keyId: z.string().regex(/^[A-Za-z0-9+/]{43}=$/),
  // What attestKey(_:clientDataHash:) returned, in base64. Apple's are about 5 KB.
  attestation: z
    .string()
    .max(24_000)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/),
  challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});

/**
 * Registers a new App Attest key for the signed-in account (docs/iphone-app-access.md): checks Apple's
 * attestation against the challenge the account was just given, then keeps the key's public half. App only
 * (Bearer token). The app signs its AI requests with the key from then on.
 */
export async function POST(request: Request) {
  try {
    if (!appAccessToken(request.headers)) throw new ApiError("unauthenticated");
    const configuration = appAttestConfiguration();
    if (configuration.mode === "off") throw new ApiError("integration_unavailable");
    const { user } = await getVerifiedAccountContext(request.signal);
    const body = await readJson(request, keySchema, 32_768);

    let verified: ReturnType<typeof verifyAttestation>;
    try {
      verified = verifyAttestation({
        keyId: body.keyId,
        attestation: Buffer.from(body.attestation, "base64"),
        clientDataHash: attestationClientDataHash(body.challenge),
        appIds: configuration.appIds,
        allowDevelopment: configuration.allowDevelopment,
      });
    } catch (error) {
      if (!(error instanceof AppAttestError)) throw error;
      logServerError("app_attest_attestation_refused", error, { reason: error.reason });
      throw new ApiError("app_attest_invalid");
    }

    const saved = await supabaseAppAttestStore().registerKey({
      userId: user.id,
      challenge: body.challenge,
      keyId: body.keyId,
      publicKey: verified.publicKey,
      environment: verified.environment,
      appId: verified.appId,
    });
    if (saved === "challenge_invalid") throw new ApiError("app_attest_invalid");
    if (saved === "key_exists") throw new ApiError("conflict");
    return privateJson({ keyId: body.keyId, environment: verified.environment }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
