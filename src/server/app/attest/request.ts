import "server-only";
import { readBoundedBytes } from "@/server/http/request";
import { ApiError } from "@/server/http/errors";
import type { AppAttestConfiguration } from "./config";
import { supabaseAppAttestStore, type AppAttestStore } from "./store";
import { AppAttestError, assertionClientData, verifyAssertion } from "./verify";

/** The headers the iPhone app sends with a request it signed with its attested key. */
export const APP_ATTEST_KEY_HEADER = "x-embel-attest-key";
export const APP_ATTEST_ASSERTION_HEADER = "x-embel-attest-assertion";

const KEY_ID = /^[A-Za-z0-9+/]{43}=$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
/** An assertion is about 150 bytes; this leaves room and bounds the work. */
const MAX_ASSERTION_LENGTH = 2048;
/** The largest body of the routes that check assertions (the identity batch route allows the least). */
const MAX_SIGNED_BODY = 65_536;

export type AppAssertionOutcome =
  "valid" | "missing" | "malformed" | "unknown_key" | "signature" | "app" | "counter" | "replayed" | "unavailable";

/**
 * Checks the App Attest assertion on a request from the iPhone app: the key it names belongs to the account
 * its token names and is not revoked, it signed this exact method, path and body, for our app, and its
 * counter is above the last one recorded (which then becomes the new one).
 *
 * The account comes from the token's claim. The route verifies the token with the Auth server right after,
 * so a made-up token still gets 401 and starts nothing. Reads a copy of the body, so the route can still
 * read the request. Never throws: the caller decides what an outcome means.
 */
export async function checkAppAssertion(
  request: Request,
  userId: string | null,
  configuration: AppAttestConfiguration,
  store: AppAttestStore = supabaseAppAttestStore(),
): Promise<AppAssertionOutcome> {
  const keyId = request.headers.get(APP_ATTEST_KEY_HEADER)?.trim();
  const assertion = request.headers.get(APP_ATTEST_ASSERTION_HEADER)?.trim();
  if (!keyId && !assertion) return "missing";
  if (
    !userId ||
    !keyId ||
    !assertion ||
    !KEY_ID.test(keyId) ||
    assertion.length > MAX_ASSERTION_LENGTH ||
    !BASE64.test(assertion)
  ) {
    return "malformed";
  }

  let body: Uint8Array;
  try {
    const copy = request.clone();
    body = copy.body ? await readBoundedBytes(copy, MAX_SIGNED_BODY) : new Uint8Array();
  } catch (error) {
    if (error instanceof ApiError) return "malformed";
    return "unavailable";
  }

  let stored: Awaited<ReturnType<AppAttestStore["key"]>>;
  try {
    stored = await store.key(userId, keyId);
  } catch {
    return "unavailable";
  }
  if (!stored) return "unknown_key";

  let counter: number;
  try {
    ({ counter } = verifyAssertion({
      assertion: Buffer.from(assertion, "base64"),
      clientData: assertionClientData(request.method, new URL(request.url).pathname, body),
      publicKey: stored.publicKey,
      appIds: configuration.appIds,
    }));
  } catch (error) {
    if (error instanceof AppAttestError) {
      if (error.reason === "signature" || error.reason === "app" || error.reason === "counter") return error.reason;
      return "malformed";
    }
    return "malformed";
  }
  if (counter <= stored.counter) return "replayed";

  try {
    return (await store.recordCounter(userId, keyId, counter)) ? "valid" : "replayed";
  } catch {
    return "unavailable";
  }
}
