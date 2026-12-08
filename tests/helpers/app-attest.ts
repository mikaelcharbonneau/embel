import { createHash, generateKeyPairSync, sign, type KeyObject } from "node:crypto";

// App Attest assertions made here with a P-256 key, as the iPhone's Secure Enclave makes them: a CBOR map of
// `signature` (DER ECDSA over SHA-256(authenticatorData || SHA-256(clientData))) and `authenticatorData`
// (RP ID hash, flags, big-endian counter).

function cborBytes(bytes: Buffer) {
  const head =
    bytes.length < 24
      ? Buffer.from([0x40 | bytes.length])
      : bytes.length < 256
        ? Buffer.from([0x58, bytes.length])
        : Buffer.from([0x59, bytes.length >> 8, bytes.length & 0xff]);
  return Buffer.concat([head, bytes]);
}
const cborText = (text: string) => Buffer.concat([Buffer.from([0x60 | text.length]), Buffer.from(text)]);

export const testAppId = "ABCDE12345.com.embel.ios";
const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
export const testPublicKey = keys.publicKey.export({ type: "spki", format: "pem" }).toString();
export const testKeyId = createHash("sha256").update("embel test key").digest("base64");

export function makeAssertion(
  clientData: string,
  counter: number,
  app = testAppId,
  privateKey: KeyObject = keys.privateKey,
) {
  const authenticatorData = Buffer.alloc(37);
  createHash("sha256").update(app).digest().copy(authenticatorData, 0);
  authenticatorData[32] = 0x40;
  authenticatorData.writeUInt32BE(counter, 33);
  const nonce = createHash("sha256")
    .update(authenticatorData)
    .update(createHash("sha256").update(clientData).digest())
    .digest();
  return Buffer.concat([
    Buffer.from([0xa2]),
    cborText("signature"),
    cborBytes(sign("sha256", nonce, privateKey)),
    cborText("authenticatorData"),
    cborBytes(authenticatorData),
  ]);
}
