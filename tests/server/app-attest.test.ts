import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import sample from "./fixtures/apple-app-attest-sample.json";

vi.mock("server-only", () => ({}));

import {
  AppAttestError,
  assertionClientData,
  attestationClientDataHash,
  verifyAssertion,
  verifyAttestation,
} from "../../src/server/app/attest/verify";
import { appAttestConfiguration } from "../../src/server/app/attest/config";

// Apple's published sample ("Attestation object validation guide"). Apple's sample passed the challenge's
// bytes as clientDataHash; the Embel app passes their SHA-256 (attestationClientDataHash).
const attestation = Buffer.from(sample.attestationObject, "base64");
const base = {
  keyId: sample.keyId,
  attestation,
  clientDataHash: Buffer.from(sample.challenge),
  appIds: [sample.appId],
  allowDevelopment: false,
  now: new Date(sample.validAt),
};
const reason = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    if (error instanceof AppAttestError) return error.reason;
    throw error;
  }
  throw new Error("Expected a refusal");
};

describe("App Attest attestation", () => {
  it("accepts Apple's sample and returns its key", () => {
    const verified = verifyAttestation(base);
    expect(verified.environment).toBe("production");
    expect(verified.appId).toBe(sample.appId);
    expect(verified.publicKey).toMatch(/^-----BEGIN PUBLIC KEY-----/);
  });

  it("refuses another challenge", () => {
    expect(
      reason(() => verifyAttestation({ ...base, clientDataHash: attestationClientDataHash(sample.challenge) })),
    ).toBe("challenge");
  });

  it("refuses another app", () => {
    expect(reason(() => verifyAttestation({ ...base, appIds: ["1234567890.com.example.other"] }))).toBe("app");
  });

  it("refuses a key id that is not the certified key", () => {
    const other = Buffer.alloc(32, 7).toString("base64");
    expect(reason(() => verifyAttestation({ ...base, keyId: other }))).toBe("key");
  });

  it("refuses expired certificates", () => {
    expect(reason(() => verifyAttestation({ ...base, now: new Date("2026-05-01T00:00:00Z") }))).toBe("certificates");
  });

  it("refuses a chain that does not lead to Apple's root", () => {
    // Apple's intermediate is a real Apple certificate, but it is not the root that signs it.
    const fakeRoot = `-----BEGIN CERTIFICATE-----\n${intermediatePem()}\n-----END CERTIFICATE-----`;
    expect(reason(() => verifyAttestation({ ...base, rootCertificate: fakeRoot }))).toBe("certificates");
  });

  it("refuses bytes that are not an attestation", () => {
    expect(reason(() => verifyAttestation({ ...base, attestation: Buffer.from("not cbor") }))).toBe("malformed");
    expect(reason(() => verifyAttestation({ ...base, attestation: attestation.subarray(0, 400) }))).toBe("malformed");
    expect(
      reason(() => verifyAttestation({ ...base, attestation: Buffer.concat([attestation, Buffer.from([0])]) })),
    ).toBe("malformed");
  });
});

// The intermediate certificate from Apple's sample (DER: SEQUENCE of 0x243 bytes after a 4-byte header).
function intermediatePem() {
  const start = attestation.indexOf(Buffer.from("308202433082", "hex"));
  return attestation.subarray(start, start + 4 + 0x243).toString("base64");
}

import { makeAssertion, testAppId as appId, testPublicKey as publicKey } from "../helpers/app-attest";

describe("App Attest assertion", () => {
  const clientData = assertionClientData("POST", "/api/projects/p1/generations", Buffer.from("{}"));

  it("accepts a signature over the request by the attested key and returns its counter", () => {
    expect(
      verifyAssertion({ assertion: makeAssertion(clientData, 3), clientData, publicKey, appIds: [appId] }),
    ).toEqual({
      counter: 3,
    });
  });

  it("refuses a signature made for another request", () => {
    const other = assertionClientData("POST", "/api/projects/p2/generations", Buffer.from("{}"));
    expect(
      reason(() => verifyAssertion({ assertion: makeAssertion(other, 3), clientData, publicKey, appIds: [appId] })),
    ).toBe("signature");
  });

  it("refuses another key, another app and a zero counter", () => {
    const stranger = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
    expect(
      reason(() =>
        verifyAssertion({
          assertion: makeAssertion(clientData, 3, appId, stranger),
          clientData,
          publicKey,
          appIds: [appId],
        }),
      ),
    ).toBe("signature");
    expect(
      reason(() =>
        verifyAssertion({
          assertion: makeAssertion(clientData, 3, "ABCDE12345.com.other"),
          clientData,
          publicKey,
          appIds: [appId],
        }),
      ),
    ).toBe("app");
    expect(
      reason(() =>
        verifyAssertion({ assertion: makeAssertion(clientData, 0), clientData, publicKey, appIds: [appId] }),
      ),
    ).toBe("counter");
  });

  it("binds the method, path and exact body", () => {
    const a = assertionClientData("post", "/x", Buffer.from('{"a":1}'));
    expect(a).toBe(assertionClientData("POST", "/x", Buffer.from('{"a":1}')));
    expect(a).not.toBe(assertionClientData("POST", "/x", Buffer.from('{"a":2}')));
    expect(a.split("\n")[0]).toBe("embel-app-attest-v1");
  });
});

describe("App Attest switch", () => {
  it("is off unless a mode and an App ID are both set", () => {
    expect(appAttestConfiguration({}).mode).toBe("off");
    expect(appAttestConfiguration({ EMBEL_APP_ATTEST: "enforce" }).mode).toBe("off");
    expect(
      appAttestConfiguration({ EMBEL_APP_ATTEST: "enforce", EMBEL_APP_ATTEST_APP_IDS: "not-an-app-id" }).mode,
    ).toBe("off");
    expect(appAttestConfiguration({ EMBEL_APP_ATTEST: "sometimes", EMBEL_APP_ATTEST_APP_IDS: appId }).mode).toBe("off");
    const on = appAttestConfiguration({
      EMBEL_APP_ATTEST: " Report ",
      EMBEL_APP_ATTEST_APP_IDS: `${appId}, ZYXWV98765.com.embel.ios`,
      EMBEL_APP_ATTEST_ALLOW_DEVELOPMENT: "true",
    });
    expect(on).toEqual({ mode: "report", appIds: [appId, "ZYXWV98765.com.embel.ios"], allowDevelopment: true });
  });
});
