import { createHash, X509Certificate } from "node:crypto";
vi.mock("server-only", () => ({}));
import { AutoRenewStatus, Type } from "@apple/app-store-server-library";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { APPLE_PRODUCT_IDS, planForAppleProduct } from "@/domain/apple-billing";
import { getAppleBillingConfiguration } from "@/server/config";
import { ApiError } from "@/server/http/errors";

const verifyAndDecodeTransaction = vi.fn();
vi.mock("@apple/app-store-server-library", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@apple/app-store-server-library")>();
  return {
    ...actual,
    SignedDataVerifier: vi.fn(function () {
      return { verifyAndDecodeTransaction };
    }),
  };
});

const { appleRecordFrom, recordAppleTransaction } = await import("@/server/billing/apple");
const { APPLE_ROOT_CERTIFICATES } = await import("@/server/billing/apple-roots");

const W = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2026-12-08T12:00:00Z");
const DAY = 24 * 3600 * 1000;

function transaction(overrides: Record<string, unknown> = {}) {
  return {
    type: Type.AUTO_RENEWABLE_SUBSCRIPTION,
    productId: APPLE_PRODUCT_IDS.pro,
    originalTransactionId: "2000000000000001",
    transactionId: "2000000000000005",
    purchaseDate: NOW.getTime() - DAY,
    expiresDate: NOW.getTime() + 29 * DAY,
    environment: "Sandbox",
    inAppOwnershipType: "PURCHASED",
    appAccountToken: W,
    signedDate: NOW.getTime(),
    ...overrides,
  };
}

/** An unsigned stand-in with the shape of a JWS: the verifier is mocked, only the claimed environment is read. */
const jws = (payload: Record<string, unknown>) =>
  `e30.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.c2ln`;

describe("Apple's root certificates", () => {
  it("are the three Apple publishes, by fingerprint", () => {
    const fingerprints = APPLE_ROOT_CERTIFICATES.map((der) =>
      createHash("sha256").update(der).digest("hex").toUpperCase(),
    );
    expect(fingerprints).toEqual([
      "63343ABFB89A6A03EBB57E9B3F5FA7BE7C4F5C756F3017B3A8C488C3653E9179",
      "C2B9B042DD57830E7D117DAC55AC8AE19407D38E41D88F3215BC3A890444A050",
      "B0B1730ECBC7FF4505142C49F1295E6EDA6BCAED7E2C68C5BE91B5A11001F024",
    ]);
    for (const der of APPLE_ROOT_CERTIFICATES) expect(new X509Certificate(der).subject).toContain("Apple");
  });
});

describe("Apple products and settings", () => {
  it("maps the two products to the paid plans and nothing else", () => {
    expect(planForAppleProduct("com.embel.ios.pro.monthly")).toBe("pro");
    expect(planForAppleProduct("com.embel.ios.studio.monthly")).toBe("studio");
    expect(planForAppleProduct("com.embel.ios.studio.yearly")).toBeNull();
    expect(planForAppleProduct(undefined)).toBeNull();
  });

  it("accepts Production only with the app's Apple ID, and Xcode purchases never in production", () => {
    expect([...getAppleBillingConfiguration({}).environments]).toEqual(["Sandbox"]);
    expect([...getAppleBillingConfiguration({ APPLE_APP_APPLE_ID: "6700000000" }).environments]).toEqual([
      "Sandbox",
      "Production",
    ]);
    expect(getAppleBillingConfiguration({ EMBEL_APPLE_ACCEPT_XCODE: "1" }).environments.has("Xcode")).toBe(true);
    expect(
      getAppleBillingConfiguration({ EMBEL_APPLE_ACCEPT_XCODE: "1", VERCEL_ENV: "production" }).environments.has(
        "Xcode",
      ),
    ).toBe(false);
    expect(getAppleBillingConfiguration({}).bundleId).toBe("com.embel.ios");
  });
});

describe("what a verified transaction means", () => {
  it("reads an active purchase, its renewal and a scheduled smaller plan", () => {
    const record = appleRecordFrom(
      transaction({ productId: APPLE_PRODUCT_IDS.studio }) as never,
      { autoRenewStatus: AutoRenewStatus.ON, autoRenewProductId: APPLE_PRODUCT_IDS.pro } as never,
      NOW,
      NOW,
    );
    expect(record).toMatchObject({
      environment: "Sandbox",
      originalTransactionId: "2000000000000001",
      transactionId: "2000000000000005",
      planId: "studio",
      status: "active",
      autoRenew: true,
      pendingPlanId: "pro",
    });
  });

  it("knows a cancelled, a refunded, a grace and a retrying subscription", () => {
    const ended = { purchaseDate: NOW.getTime() - 31 * DAY, expiresDate: NOW.getTime() - DAY };
    expect(
      appleRecordFrom(transaction() as never, { autoRenewStatus: AutoRenewStatus.OFF } as never, NOW, NOW),
    ).toMatchObject({ status: "active", autoRenew: false, pendingPlanId: null });
    expect(appleRecordFrom(transaction({ revocationDate: NOW.getTime() }) as never, null, NOW, NOW)?.status).toBe(
      "revoked",
    );
    expect(
      appleRecordFrom(
        transaction(ended) as never,
        { gracePeriodExpiresDate: NOW.getTime() + DAY, isInBillingRetryPeriod: true } as never,
        NOW,
        NOW,
      )?.status,
    ).toBe("grace");
    expect(
      appleRecordFrom(transaction(ended) as never, { isInBillingRetryPeriod: true } as never, NOW, NOW)?.status,
    ).toBe("retry");
    expect(appleRecordFrom(transaction(ended) as never, null, NOW, NOW)?.status).toBe("expired");
    // Without renewal information (a transaction from the app) the stored renewal state stays.
    expect(appleRecordFrom(transaction() as never, null, NOW, NOW)?.autoRenew).toBeNull();
  });

  it("ignores what is not one of Embel's own subscriptions", () => {
    expect(appleRecordFrom(transaction({ type: Type.CONSUMABLE }) as never, null, NOW, NOW)).toBeNull();
    expect(appleRecordFrom(transaction({ productId: "other.product" }) as never, null, NOW, NOW)).toBeNull();
    expect(appleRecordFrom(transaction({ isUpgraded: true }) as never, null, NOW, NOW)).toBeNull();
    expect(appleRecordFrom(transaction({ inAppOwnershipType: "FAMILY_SHARED" }) as never, null, NOW, NOW)).toBeNull();
  });
});

describe("recording a purchase from the app", () => {
  const store = { applyAppleTransaction: vi.fn(async () => undefined) };
  beforeEach(() => {
    vi.unstubAllEnvs();
    store.applyAppleTransaction.mockClear();
    verifyAndDecodeTransaction.mockReset();
  });

  it("applies a verified purchase made for this workspace", async () => {
    verifyAndDecodeTransaction.mockResolvedValue(transaction({ appAccountToken: W.toUpperCase() }));
    await recordAppleTransaction(store as never, W, jws({ environment: "Sandbox" }));
    expect(store.applyAppleTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: W, planId: "pro", transactionId: "2000000000000005" }),
    );
  });

  it("refuses a purchase made for another workspace", async () => {
    verifyAndDecodeTransaction.mockResolvedValue(
      transaction({ appAccountToken: "22222222-2222-4222-8222-222222222222" }),
    );
    await expect(recordAppleTransaction(store as never, W, jws({ environment: "Sandbox" }))).rejects.toMatchObject({
      code: "apple_transaction_invalid",
    });
    expect(store.applyAppleTransaction).not.toHaveBeenCalled();
  });

  it("refuses what Apple's verifier rejects, and Xcode purchases unless allowed", async () => {
    verifyAndDecodeTransaction.mockRejectedValue(new Error("bad chain"));
    await expect(recordAppleTransaction(store as never, W, jws({ environment: "Sandbox" }))).rejects.toBeInstanceOf(
      ApiError,
    );
    await expect(recordAppleTransaction(store as never, W, jws({ environment: "Xcode" }))).rejects.toMatchObject({
      code: "apple_transaction_invalid",
    });
    // A Production purchase without the app's Apple ID is a missing setting.
    await expect(recordAppleTransaction(store as never, W, jws({ environment: "Production" }))).rejects.toMatchObject({
      code: "integration_unavailable",
    });
    expect(verifyAndDecodeTransaction).toHaveBeenCalledTimes(1);
  });
});
