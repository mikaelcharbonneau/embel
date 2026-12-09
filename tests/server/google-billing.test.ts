vi.mock("server-only", () => ({}));
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GOOGLE_PRODUCT_IDS, planForGoogleProduct } from "@/domain/google-billing";
import { getGooglePlayBillingConfiguration } from "@/server/config";

const getAccessToken = vi.fn(async () => ({ token: "access-token" }));
vi.mock("google-auth-library", () => ({
  JWT: vi.fn(function () {
    return { getAccessToken };
  }),
  OAuth2Client: vi.fn(function () {
    return {};
  }),
}));

const { googlePlayApi, googleRecordFrom, handleGoogleNotification, recordGooglePurchase } =
  await import("@/server/billing/google");

const W = "11111111-1111-4111-8111-111111111111";
const TOKEN = "token-aaaaaaaaaaaaaaaaaaaa.AO-J1Oz";
const NOW = new Date("2026-12-09T12:00:00Z");
const DAY = 24 * 3600 * 1000;
const KEY = JSON.stringify({
  client_email: "embel-play@embel-billing.iam.gserviceaccount.com",
  private_key: "-----BEGIN PRIVATE KEY-----\nMIIB\n-----END PRIVATE KEY-----\n",
});

function purchase(overrides: Record<string, unknown> = {}, line: Record<string, unknown> = {}) {
  return {
    startTime: new Date(NOW.getTime() - DAY).toISOString(),
    subscriptionState: "SUBSCRIPTION_STATE_ACTIVE",
    acknowledgementState: "ACKNOWLEDGEMENT_STATE_PENDING",
    externalAccountIdentifiers: { obfuscatedExternalAccountId: W },
    testPurchase: {},
    lineItems: [
      {
        productId: GOOGLE_PRODUCT_IDS.pro,
        expiryTime: new Date(NOW.getTime() + 29 * DAY).toISOString(),
        latestSuccessfulOrderId: "GPA.3300-0000-0000-00001",
        autoRenewingPlan: { autoRenewEnabled: true },
        ...line,
      },
    ],
    ...overrides,
  };
}

describe("Google Play products and settings", () => {
  it("maps the two subscriptions to the paid plans and nothing else", () => {
    expect(planForGoogleProduct("embel_pro")).toBe("pro");
    expect(planForGoogleProduct("embel_studio")).toBe("studio");
    expect(planForGoogleProduct("embel_studio_yearly")).toBeNull();
    expect(planForGoogleProduct(undefined)).toBeNull();
  });

  it("reads the service account key and the notification sender", () => {
    expect(getGooglePlayBillingConfiguration({})).toEqual({
      packageName: "com.embel.android",
      serviceAccount: null,
      notificationAudience: null,
      notificationSender: null,
    });
    const config = getGooglePlayBillingConfiguration({ GOOGLE_PLAY_SERVICE_ACCOUNT_KEY: KEY });
    expect(config.serviceAccount?.email).toBe("embel-play@embel-billing.iam.gserviceaccount.com");
    expect(config.notificationSender).toBe("embel-play@embel-billing.iam.gserviceaccount.com");
    expect(
      getGooglePlayBillingConfiguration({ GOOGLE_PLAY_SERVICE_ACCOUNT_KEY: "{not json" }).serviceAccount,
    ).toBeNull();
  });
});

describe("what a subscription read from Google means", () => {
  it("reads an active purchase, its order and a plan scheduled for the renewal", () => {
    const record = googleRecordFrom(
      purchase(
        {},
        { productId: GOOGLE_PRODUCT_IDS.studio, deferredItemReplacement: { productId: "embel_pro" } },
      ) as never,
      TOKEN,
      NOW,
      NOW,
    );
    expect(record).toMatchObject({
      purchaseToken: TOKEN,
      orderId: "GPA.3300-0000-0000-00001",
      planId: "studio",
      status: "active",
      autoRenew: true,
      pendingPlanId: "pro",
      testPurchase: true,
      linkedPurchaseToken: null,
    });
    // The period started a month before its end, or when the subscription started if later.
    expect((record as { periodStart: Date }).periodStart.toISOString()).toBe(
      new Date(NOW.getTime() - DAY).toISOString(),
    );
  });

  it("knows a cancelled, a grace, a held, an expired and a pending subscription", () => {
    const ended = { expiryTime: new Date(NOW.getTime() - DAY).toISOString() };
    expect(
      googleRecordFrom(purchase({ subscriptionState: "SUBSCRIPTION_STATE_CANCELED" }) as never, TOKEN, NOW, NOW),
    ).toMatchObject({ status: "active", autoRenew: false });
    expect(
      googleRecordFrom(purchase({ subscriptionState: "SUBSCRIPTION_STATE_CANCELED" }, ended) as never, TOKEN, NOW, NOW),
    ).toMatchObject({ status: "expired" });
    const state = (subscriptionState: string) =>
      googleRecordFrom(purchase({ subscriptionState }) as never, TOKEN, NOW, NOW);
    expect(state("SUBSCRIPTION_STATE_IN_GRACE_PERIOD")).toMatchObject({ status: "grace" });
    expect(state("SUBSCRIPTION_STATE_ON_HOLD")).toMatchObject({ status: "hold" });
    expect(state("SUBSCRIPTION_STATE_EXPIRED")).toMatchObject({ status: "expired" });
    expect(state("SUBSCRIPTION_STATE_PENDING")).toBe("pending");
    expect(state("SUBSCRIPTION_STATE_UNSPECIFIED")).toBeNull();
  });

  it("ignores what is not one of Embel's subscriptions", () => {
    expect(googleRecordFrom(purchase({}, { productId: "other" }) as never, TOKEN, NOW, NOW)).toBeNull();
    expect(googleRecordFrom(purchase({}, { autoRenewingPlan: undefined }) as never, TOKEN, NOW, NOW)).toBeNull();
    expect(googleRecordFrom(purchase({}, { expiryTime: undefined }) as never, TOKEN, NOW, NOW)).toBeNull();
  });
});

function fakeApi(answer: unknown) {
  return { getSubscription: vi.fn(async () => answer as never), acknowledge: vi.fn(async () => undefined) };
}
function fakeStore() {
  return {
    applyGooglePurchase: vi.fn(async () => undefined),
    googleOwner: vi.fn(async () => null as string | null),
    googleNotificationSeen: vi.fn(async () => false),
    recordGoogleNotification: vi.fn(async () => undefined),
  };
}

describe("recording a purchase from the app", () => {
  it("applies a purchase Google confirms for this workspace", async () => {
    const store = fakeStore();
    await recordGooglePurchase(store as never, fakeApi(purchase()), W.toUpperCase(), "embel_pro", TOKEN);
    expect(store.applyGooglePurchase).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: W, planId: "pro", purchaseToken: TOKEN }),
    );
  });

  it("refuses a purchase for another workspace, one Google doesn't know and a payment still pending", async () => {
    const store = fakeStore();
    const other = purchase({
      externalAccountIdentifiers: { obfuscatedExternalAccountId: "22222222-2222-4222-8222-222222222222" },
    });
    await expect(recordGooglePurchase(store as never, fakeApi(other), W, "embel_pro", TOKEN)).rejects.toMatchObject({
      code: "google_purchase_invalid",
    });
    await expect(recordGooglePurchase(store as never, fakeApi(null), W, "embel_pro", TOKEN)).rejects.toMatchObject({
      code: "google_purchase_invalid",
    });
    await expect(recordGooglePurchase(store as never, fakeApi(purchase()), W, "other", TOKEN)).rejects.toMatchObject({
      code: "google_purchase_invalid",
    });
    const pending = purchase({ subscriptionState: "SUBSCRIPTION_STATE_PENDING" });
    await expect(recordGooglePurchase(store as never, fakeApi(pending), W, "embel_pro", TOKEN)).rejects.toMatchObject({
      code: "billing_pending",
    });
    expect(store.applyGooglePurchase).not.toHaveBeenCalled();
  });
});

describe("the Play Developer API", () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
  });

  it("is unavailable without a service account", async () => {
    await expect(googlePlayApi(vi.fn()).getSubscription(TOKEN)).rejects.toMatchObject({
      code: "integration_unavailable",
    });
  });

  it("reads a subscription with the service account's token, and knows a token Google doesn't", async () => {
    vi.stubEnv("GOOGLE_PLAY_SERVICE_ACCOUNT_KEY", KEY);
    const fetcher = vi.fn(async () => Response.json(purchase()));
    expect(await googlePlayApi(fetcher as never).getSubscription(TOKEN)).toMatchObject({ testPurchase: {} });
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/com.embel.android/purchases/subscriptionsv2/tokens/${TOKEN}`,
    );
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer access-token");
    expect(
      await googlePlayApi(vi.fn(async () => new Response("", { status: 410 })) as never).getSubscription(TOKEN),
    ).toBeNull();
    await expect(
      googlePlayApi(vi.fn(async () => new Response("", { status: 503 })) as never).getSubscription(TOKEN),
    ).rejects.toMatchObject({ code: "integration_unavailable" });
  });
});

describe("real-time developer notifications", () => {
  const SENDER = "embel-play@embel-billing.iam.gserviceaccount.com";
  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv("GOOGLE_PLAY_SERVICE_ACCOUNT_KEY", KEY);
    vi.stubEnv("GOOGLE_PLAY_RTDN_AUDIENCE", "https://www.embel.xyz/api/billing/google/notifications");
  });

  function push(data: Record<string, unknown>, token = "a".repeat(40)) {
    return new Request("https://www.embel.xyz/api/billing/google/notifications", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        message: { data: Buffer.from(JSON.stringify(data)).toString("base64"), messageId: "17246582348716235" },
        subscription: "projects/embel-billing/subscriptions/play",
      }),
    });
  }
  const renewal = {
    packageName: "com.embel.android",
    subscriptionNotification: { notificationType: 2, purchaseToken: TOKEN },
  };

  it("refuses a push not signed by the configured service account", async () => {
    const store = fakeStore();
    const verify = vi.fn(async () => ({ email: "someone@else.iam.gserviceaccount.com" }));
    const response = await handleGoogleNotification(
      push(renewal),
      () => ({ store, api: fakeApi(purchase()), verify }) as never,
    );
    expect(response.status).toBe(400);
    expect(verify).toHaveBeenCalledWith("a".repeat(40), "https://www.embel.xyz/api/billing/google/notifications");
    expect(store.applyGooglePurchase).not.toHaveBeenCalled();
  });

  it("reads the subscription from Google, applies it to its workspace and acknowledges it", async () => {
    const store = fakeStore();
    const api = fakeApi(purchase());
    const verify = vi.fn(async () => ({ email: SENDER }));
    const response = await handleGoogleNotification(push(renewal), () => ({ store, api, verify }) as never);
    expect(response.status).toBe(200);
    expect(api.getSubscription).toHaveBeenCalledWith(TOKEN);
    expect(store.applyGooglePurchase).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: W, purchaseToken: TOKEN }),
    );
    expect(api.acknowledge).toHaveBeenCalledWith("embel_pro", TOKEN);
    expect(store.recordGoogleNotification).toHaveBeenCalledWith("17246582348716235", "SUBSCRIPTION_2");
  });

  it("leaves a refused purchase unacknowledged so Google refunds it", async () => {
    const store = fakeStore();
    const { ApiError } = await import("@/server/http/errors");
    store.applyGooglePurchase.mockRejectedValue(new ApiError("billing_active_stripe"));
    const api = fakeApi(purchase());
    const response = await handleGoogleNotification(
      push(renewal),
      () =>
        ({
          store,
          api,
          verify: async () => ({ email: SENDER }),
        }) as never,
    );
    expect(response.status).toBe(200);
    expect(api.acknowledge).not.toHaveBeenCalled();
    expect(store.recordGoogleNotification).toHaveBeenCalled();
  });

  it("asks Pub/Sub to send it again when something fails, and ignores another app's notification", async () => {
    const store = fakeStore();
    store.applyGooglePurchase.mockRejectedValue(new Error("database down"));
    const verify = async () => ({ email: SENDER });
    expect(
      (await handleGoogleNotification(push(renewal), () => ({ store, api: fakeApi(purchase()), verify }) as never))
        .status,
    ).toBe(500);
    expect(store.recordGoogleNotification).not.toHaveBeenCalled();
    const other = await handleGoogleNotification(
      push({ ...renewal, packageName: "com.other.app" }),
      () =>
        ({
          store,
          api: fakeApi(purchase()),
          verify,
        }) as never,
    );
    expect(other.status).toBe(200);
  });
});
