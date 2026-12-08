import "server-only";
import { createHash, createPublicKey, timingSafeEqual, verify as verifySignature, X509Certificate } from "node:crypto";

/**
 * Apple App Attest, the server's half: checking the attestation an iPhone makes once for a new key, and
 * the assertion it then signs for each request. The steps and their order are Apple's ("Validating apps
 * that connect to your server"); a test runs them against the sample in Apple's "Attestation object
 * validation guide". Nothing here reads the database, the request or the environment.
 */

/** Why a check failed. Logged as is, never shown to the person. */
export type AppAttestFailure =
  | "missing"
  | "malformed"
  | "certificates"
  | "challenge"
  | "key"
  | "app"
  | "counter"
  | "environment"
  | "signature"
  | "unknown_key";

export class AppAttestError extends Error {
  constructor(readonly reason: AppAttestFailure) {
    super(`app_attest_${reason}`);
    this.name = "AppAttestError";
  }
}

export type AppAttestEnvironment = "production" | "development";

/** Apple App Attestation Root CA (valid until March 15, 2045), from
 * https://www.apple.com/certificateauthority/Apple_App_Attestation_Root_CA.pem. A test checks that it
 * signed the intermediate certificate in Apple's published sample. */
export const APPLE_APP_ATTESTATION_ROOT_CA = `-----BEGIN CERTIFICATE-----
MIICITCCAaegAwIBAgIQC/O+DvHN0uD7jG5yH2IXmDAKBggqhkjOPQQDAzBSMSYw
JAYDVQQDDB1BcHBsZSBBcHAgQXR0ZXN0YXRpb24gUm9vdCBDQTETMBEGA1UECgwK
QXBwbGUgSW5jLjETMBEGA1UECAwKQ2FsaWZvcm5pYTAeFw0yMDAzMTgxODMyNTNa
Fw00NTAzMTUwMDAwMDBaMFIxJjAkBgNVBAMMHUFwcGxlIEFwcCBBdHRlc3RhdGlv
biBSb290IENBMRMwEQYDVQQKDApBcHBsZSBJbmMuMRMwEQYDVQQIDApDYWxpZm9y
bmlhMHYwEAYHKoZIzj0CAQYFK4EEACIDYgAERTHhmLW07ATaFQIEVwTtT4dyctdh
NbJhFs/Ii2FdCgAHGbpphY3+d8qjuDngIN3WVhQUBHAoMeQ/cLiP1sOUtgjqK9au
Yen1mMEvRq9Sk3Jm5X8U62H+xTD3FE9TgS41o0IwQDAPBgNVHRMBAf8EBTADAQH/
MB0GA1UdDgQWBBSskRBTM72+aEH/pwyp5frq5eWKoTAOBgNVHQ8BAf8EBAMCAQYw
CgYIKoZIzj0EAwMDaAAwZQIwQgFGnByvsiVbpTKwSga0kP0e8EeDS4+sQmTvb7vn
53O5+FRXgeLhpJ06ysC5PrOyAjEAp5U4xDgEgllF7En3VcE3iexZZtKeYnpqtijV
oyFraWVIyd/dganmrduC1bmTBGwD
-----END CERTIFICATE-----
`;

const sha256 = (...parts: (Uint8Array | string)[]) => {
  const hash = createHash("sha256");
  for (const part of parts) hash.update(part);
  return hash.digest();
};

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && timingSafeEqual(a, b);

// --- CBOR -------------------------------------------------------------------------------------------
// The two objects App Attest produces are small maps of text keys to byte strings, arrays and maps.
// This reads exactly that subset (definite lengths; integers, byte and text strings, arrays, maps and
// the simple values) and refuses everything else, so no general-purpose decoder meets untrusted bytes.

type Cbor = number | Uint8Array | string | boolean | null | Cbor[] | { [key: string]: Cbor };
const MAX_DEPTH = 6;

function readCbor(bytes: Buffer, start: number, depth: number): { value: Cbor; end: number } {
  if (depth > MAX_DEPTH || start >= bytes.length) throw new AppAttestError("malformed");
  const head = bytes[start]!;
  const major = head >> 5;
  const info = head & 0x1f;
  let offset = start + 1;
  let argument: number;
  if (info < 24) argument = info;
  else if (info === 24 || info === 25 || info === 26) {
    const width = 1 << (info - 24);
    if (offset + width > bytes.length) throw new AppAttestError("malformed");
    argument = bytes.readUIntBE(offset, width);
    offset += width;
  } else throw new AppAttestError("malformed");

  if (major === 0) return { value: argument, end: offset };
  if (major === 1) return { value: -1 - argument, end: offset };
  if (major === 2 || major === 3) {
    const end = offset + argument;
    if (end > bytes.length) throw new AppAttestError("malformed");
    const slice = bytes.subarray(offset, end);
    return { value: major === 2 ? slice : slice.toString("utf8"), end };
  }
  if (major === 4) {
    if (argument > 16) throw new AppAttestError("malformed");
    const items: Cbor[] = [];
    for (let index = 0; index < argument; index += 1) {
      const item = readCbor(bytes, offset, depth + 1);
      items.push(item.value);
      offset = item.end;
    }
    return { value: items, end: offset };
  }
  if (major === 5) {
    if (argument > 16) throw new AppAttestError("malformed");
    const map: { [key: string]: Cbor } = Object.create(null);
    for (let index = 0; index < argument; index += 1) {
      const key = readCbor(bytes, offset, depth + 1);
      if (typeof key.value !== "string" || key.value in map) throw new AppAttestError("malformed");
      const value = readCbor(bytes, key.end, depth + 1);
      map[key.value] = value.value;
      offset = value.end;
    }
    return { value: map, end: offset };
  }
  if (major === 7 && (head === 0xf4 || head === 0xf5 || head === 0xf6)) {
    return { value: head === 0xf6 ? null : head === 0xf5, end: offset };
  }
  throw new AppAttestError("malformed");
}

/** One CBOR map that fills the whole input. */
function decodeMap(bytes: Uint8Array): { [key: string]: Cbor } {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const { value, end } = readCbor(buffer, 0, 0);
  if (end !== buffer.length || value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new AppAttestError("malformed");
  }
  if (value instanceof Uint8Array) throw new AppAttestError("malformed");
  return value;
}

const bytesOf = (value: Cbor | undefined): Buffer => {
  if (!(value instanceof Uint8Array)) throw new AppAttestError("malformed");
  return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
};

// --- The nonce in the credential certificate ---------------------------------------------------------

/** DER of OID 1.2.840.113635.100.8.2, the certificate extension that carries the nonce. */
const NONCE_EXTENSION_OID = Buffer.from("06092a864886f763640802", "hex");

function readDer(bytes: Buffer, start: number): { tag: number; from: number; to: number } {
  if (start + 2 > bytes.length) throw new AppAttestError("malformed");
  const tag = bytes[start]!;
  let length = bytes[start + 1]!;
  let from = start + 2;
  if (length & 0x80) {
    const width = length & 0x7f;
    if (width < 1 || width > 2 || from + width > bytes.length) throw new AppAttestError("malformed");
    length = bytes.readUIntBE(from, width);
    from += width;
  }
  if (from + length > bytes.length) throw new AppAttestError("malformed");
  return { tag, from, to: from + length };
}

/** The extension's value is an octet string holding `SEQUENCE { [1] { OCTET STRING nonce } }`. */
function certificateNonce(certificate: X509Certificate): Buffer {
  const raw = certificate.raw;
  const at = raw.indexOf(NONCE_EXTENSION_OID);
  if (at < 0 || raw.indexOf(NONCE_EXTENSION_OID, at + 1) >= 0) throw new AppAttestError("challenge");
  let next = readDer(raw, at + NONCE_EXTENSION_OID.length);
  // An optional "critical" flag sits between the OID and the value.
  if (next.tag === 0x01) next = readDer(raw, next.to);
  if (next.tag !== 0x04) throw new AppAttestError("challenge");
  const sequence = readDer(raw, next.from);
  if (sequence.tag !== 0x30 || sequence.to !== next.to) throw new AppAttestError("challenge");
  const tagged = readDer(raw, sequence.from);
  if (tagged.tag !== 0xa1 || tagged.to !== sequence.to) throw new AppAttestError("challenge");
  const nonce = readDer(raw, tagged.from);
  if (nonce.tag !== 0x04 || nonce.to !== tagged.to) throw new AppAttestError("challenge");
  return raw.subarray(nonce.from, nonce.to);
}

// --- Certificates -----------------------------------------------------------------------------------

/** A phone's clock and Apple's are not ours to the second. */
const CLOCK_SKEW_MS = 5 * 60_000;

function validAt(certificate: X509Certificate, now: Date): boolean {
  const from = Date.parse(certificate.validFrom);
  const to = Date.parse(certificate.validTo);
  return Number.isFinite(from) && Number.isFinite(to) && now.getTime() >= from - CLOCK_SKEW_MS && now.getTime() <= to;
}

function assertChain(leaf: X509Certificate, intermediate: X509Certificate, root: X509Certificate, now: Date): void {
  const ok =
    validAt(leaf, now) &&
    validAt(intermediate, now) &&
    validAt(root, now) &&
    intermediate.ca &&
    !leaf.ca &&
    intermediate.checkIssued(root) &&
    intermediate.verify(root.publicKey) &&
    leaf.checkIssued(intermediate) &&
    leaf.verify(intermediate.publicKey);
  if (!ok) throw new AppAttestError("certificates");
}

/** The key as an X9.62 uncompressed point: 0x04, then X and Y. Its SHA-256 is the key identifier. */
function uncompressedPoint(certificate: X509Certificate): Buffer {
  const jwk = certificate.publicKey.export({ format: "jwk" });
  if (jwk.kty !== "EC" || jwk.crv !== "P-256" || !jwk.x || !jwk.y) throw new AppAttestError("key");
  return Buffer.concat([Buffer.from([0x04]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]);
}

// --- Authenticator data -----------------------------------------------------------------------------

const AAGUID_PRODUCTION = Buffer.concat([Buffer.from("appattest"), Buffer.alloc(7)]);
const AAGUID_DEVELOPMENT = Buffer.from("appattestdevelop");

/** The app a hash of `TEAMID.bundle.id` names, among the ones this server accepts. */
function matchApp(rpIdHash: Buffer, appIds: readonly string[]): string {
  const appId = appIds.find((candidate) => same(sha256(candidate), rpIdHash));
  if (!appId) throw new AppAttestError("app");
  return appId;
}

// --- Attestation ------------------------------------------------------------------------------------

export type VerifiedAttestation = {
  /** The key's public half as PEM (SPKI). Assertions are checked against it. */
  publicKey: string;
  environment: AppAttestEnvironment;
  appId: string;
};

/**
 * Checks the attestation of a new key: that Apple certified it for one of our apps on a genuine device,
 * for the challenge this server just gave out. `keyId` and `attestation` are what the app got from
 * `generateKey()` and `attestKey(_:clientDataHash:)`; `clientDataHash` is what the app passed there,
 * which for Embel is `attestationClientDataHash(challenge)`.
 */
export function verifyAttestation(input: {
  keyId: string;
  attestation: Uint8Array;
  clientDataHash: Uint8Array;
  appIds: readonly string[];
  allowDevelopment: boolean;
  now?: Date;
  /** Tests only. */
  rootCertificate?: string;
}): VerifiedAttestation {
  const keyId = Buffer.from(input.keyId, "base64");
  if (keyId.length !== 32) throw new AppAttestError("malformed");

  const object = decodeMap(input.attestation);
  const statement = object.attStmt;
  if (object.fmt !== "apple-appattest" || statement === null || typeof statement !== "object") {
    throw new AppAttestError("malformed");
  }
  if (Array.isArray(statement) || statement instanceof Uint8Array) throw new AppAttestError("malformed");
  const chain = statement.x5c;
  if (!Array.isArray(chain) || chain.length !== 2) throw new AppAttestError("malformed");
  const authData = bytesOf(object.authData);
  if (authData.length < 55 + 32) throw new AppAttestError("malformed");

  // 1. The certificates lead to Apple's App Attest root.
  let leaf: X509Certificate;
  let intermediate: X509Certificate;
  let root: X509Certificate;
  try {
    leaf = new X509Certificate(bytesOf(chain[0]));
    intermediate = new X509Certificate(bytesOf(chain[1]));
    root = new X509Certificate(input.rootCertificate ?? APPLE_APP_ATTESTATION_ROOT_CA);
  } catch {
    throw new AppAttestError("certificates");
  }
  assertChain(leaf, intermediate, root, input.now ?? new Date());

  // 2 to 4. The certificate was issued for this authenticator data and this challenge.
  const nonce = sha256(authData, input.clientDataHash);
  if (!same(certificateNonce(leaf), nonce)) throw new AppAttestError("challenge");

  // 5. The key identifier is the hash of the certified key.
  if (!same(sha256(uncompressedPoint(leaf)), keyId)) throw new AppAttestError("key");

  // 6. It is our app.
  const appId = matchApp(authData.subarray(0, 32), input.appIds);

  // 7. A new key has signed nothing yet.
  if (authData.readUInt32BE(33) !== 0) throw new AppAttestError("counter");

  // 8. Which App Attest environment made the key.
  const aaguid = authData.subarray(37, 53);
  const environment: AppAttestEnvironment | null = same(aaguid, AAGUID_PRODUCTION)
    ? "production"
    : same(aaguid, AAGUID_DEVELOPMENT)
      ? "development"
      : null;
  if (!environment || (environment === "development" && !input.allowDevelopment)) {
    throw new AppAttestError("environment");
  }

  // 9. The credential the data describes is this key.
  if (authData.readUInt16BE(53) !== 32 || !same(authData.subarray(55, 87), keyId)) throw new AppAttestError("key");

  return { publicKey: leaf.publicKey.export({ type: "spki", format: "pem" }).toString(), environment, appId };
}

// --- Assertion --------------------------------------------------------------------------------------

/**
 * Checks the assertion sent with one request: the attested key signed exactly `clientData`, for our app.
 * Returns the key's new counter; the caller must store it and refuse any assertion whose counter is not
 * greater than the stored one, which is what stops a recorded request from being sent again.
 */
export function verifyAssertion(input: {
  assertion: Uint8Array;
  clientData: Uint8Array | string;
  publicKey: string;
  appIds: readonly string[];
}): { counter: number } {
  const object = decodeMap(input.assertion);
  const signature = bytesOf(object.signature);
  const authenticatorData = bytesOf(object.authenticatorData);
  if (authenticatorData.length < 37) throw new AppAttestError("malformed");

  const nonce = sha256(authenticatorData, sha256(input.clientData));
  let valid = false;
  try {
    valid = verifySignature("sha256", nonce, { key: createPublicKey(input.publicKey), dsaEncoding: "der" }, signature);
  } catch {
    valid = false;
  }
  if (!valid) throw new AppAttestError("signature");

  matchApp(authenticatorData.subarray(0, 32), input.appIds);
  const counter = authenticatorData.readUInt32BE(33);
  if (counter < 1) throw new AppAttestError("counter");
  return { counter };
}

/** What the app passes to `attestKey(_:clientDataHash:)`: the SHA-256 of the challenge text. */
export function attestationClientDataHash(challenge: string): Buffer {
  return sha256(challenge);
}

/**
 * What the app signs for a request: the method, the path and the hash of the exact body bytes, so an
 * assertion made for one request proves nothing about another. The iPhone app builds the same text
 * (`AppAttest.swift`); change both together and bump the first line.
 */
export function assertionClientData(method: string, pathname: string, body: Uint8Array): string {
  return `embel-app-attest-v1\n${method.toUpperCase()}\n${pathname}\n${sha256(body).toString("hex")}`;
}
