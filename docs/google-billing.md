# Google Play Billing: plans bought in the Android app

_December 9, 2026. Owner decision: the Android app sells Pro and Studio with Google Play Billing, at the
website's prices ($7.99 and $27.99 a month), the way the iPhone and iPad app uses Apple's In-App Purchase
([apple-billing.md](apple-billing.md)). The website keeps Stripe ([payments.md](payments.md))._

## What stays the same

A plan belongs to a **workspace**, whoever pays for it, and its credits follow the Stripe rules
([payments.md](payments.md), "Credit rules"). Only the workspace's owner buys (`authorize_workspace_billing`);
members see the plan read-only. Credits never roll over.

## Products

| Plan | Subscription (product id) | Base plan | Price |
|---|---|---|---|
| Pro | `embel_pro` | `monthly`, auto-renewing | $7.99 USD |
| Studio | `embel_studio` | `monthly`, auto-renewing | $27.99 USD |

`src/domain/google-billing.ts` holds the ids; the app is `com.embel.android`. The app sets each purchase's
obfuscated account id to the workspace's id, which ties the subscription to that workspace. An upgrade is
charged at once (`CHARGE_FULL_PRICE`, the unused Pro time goes toward Studio); a switch to Pro waits for the
renewal (`DEFERRED`).

## How a purchase arrives

The server never trusts the app or a notification for what was bought: it reads each purchase token from
Google's Play Developer API (`purchases.subscriptionsv2.get`) with a Google Cloud service account.

1. **From the app**: `POST /api/billing/google/purchases` with `X-Embel-Workspace` and
   `{ "productId": "embel_pro", "purchaseToken": "…" }`. The workspace's owner only. The purchase's
   `obfuscatedExternalAccountId` must be the workspace. The server answers the workspace's billing summary, and
   the app acknowledges the purchase only after that 200. A definite refusal (a 4xx other than 401, 408 and
   429) is never acknowledged, so Google refunds it after three days. Any other failure (503 while the service
   account is missing, a network error) is sent again at the next launch.
2. **From Google**: real-time developer notifications, pushed by Pub/Sub to
   `POST /api/billing/google/notifications` (renewals, plan changes, cancellations, grace period, account hold,
   expiry, refunds). The push carries an OpenID Connect token signed by Google for the push service account;
   the server checks its signature, audience and sender with Google's library (`google-auth-library`) before
   reading anything. Each Pub/Sub message is applied once (`google_notifications`). When Google says a purchase
   is still unacknowledged after it was recorded, the server acknowledges it (the app may have closed right
   after paying). A refusal that a retry would not change (`google_other_workspace`, `billing_active_stripe`,
   `billing_active_apple`, a deleted workspace) is logged and acknowledged to Pub/Sub; the purchase itself
   stays unacknowledged, so Google refunds it. Any other failure answers 500 so Pub/Sub sends it again.

Both end in `billing_apply_google_purchase` (migration `20261209100000_google_play_billing`):

- The subscription is stored by purchase token with its plan, status, period, auto-renew and the plan for the
  next renewal. Google statuses: active (also cancelled, until the period ends), grace (the plan stays, shown
  as `past_due`), hold (account hold: the plan stops until the payment goes through), paused, expired. An
  older read never overwrites a newer one.
- **A plan change gives a new purchase token** whose `linkedPurchaseToken` names the old one: the old row is
  marked `replaced` and stops counting. A linked token recorded by another workspace is refused.
- Each Google order grants credits once (`google_order_grants`, keyed by `latestSuccessfulOrderId`), through
  `fluid_private.billing_grant_store_period`, the rules Apple uses too. Google gives each period's end only;
  the server takes the start as one month earlier (or the subscription's start if later, for license testers,
  whose renewals come every few minutes).
- If Google's last notification were missed, an active status stops counting 3 days after its period, a grace
  status 30 days after.
- **One way to pay at a time.** A new Google subscription is refused for a workspace paying through Stripe
  (`billing_active_stripe`) or Apple (`billing_active_apple`); Checkout, the portal and Apple refuse a
  workspace paying through Google (`billing_active_google`). The Plans page tells such a workspace to manage
  its plan in the Google Play Store app.
- **One Google subscription, one workspace.** It stays with the workspace that first recorded it
  (`google_other_workspace`).

`get_billing_summary(uuid)` reports `store: "google"` and `subscription.googleProductId`. The purchase token is
never shown to members.

## Settings (Vercel, production)

| Variable | Use |
|---|---|
| `GOOGLE_PLAY_SERVICE_ACCOUNT_KEY` | The service account's JSON key, whole. **Secret.** Without it nothing from Google Play is accepted (503). |
| `GOOGLE_PLAY_RTDN_AUDIENCE` | Optional. The audience set on the Pub/Sub push subscription; default `<APP_ORIGIN>/api/billing/google/notifications`. |
| `GOOGLE_PLAY_RTDN_SENDER` | Optional. The push subscription's service account email; default the same service account. |
| `GOOGLE_PLAY_PACKAGE_NAME` | Optional; default `com.embel.android`. |

License testers' purchases are accepted everywhere (Google charges nothing and marks them `testPurchase`), as
Apple's Sandbox purchases are: Google's own reviewers buy that way.

## Release steps

1. Merge, deploy the web app, then apply `20261209100000_google_play_billing.sql` (the website's billing
   schema accepts `store: "google"` from this release on, so the app goes first).
2. Google Cloud (the same Google account as Play Console):
   - Create a project (for example `embel-billing`), enable the **Google Play Android Developer API** and the
     **Cloud Pub/Sub API**.
   - IAM → Service accounts: create `embel-play`, then Keys → Add key → JSON. Paste the whole file into Vercel
     as `GOOGLE_PLAY_SERVICE_ACCOUNT_KEY` (Secret), then delete the downloaded file.
   - Pub/Sub: create the topic `play-billing`; in its permissions give
     `google-play-developer-notifications@system.gserviceaccount.com` the **Pub/Sub Publisher** role.
   - Create a **push** subscription on it: endpoint `https://www.embel.xyz/api/billing/google/notifications`,
     **Enable authentication** with the `embel-play` service account, audience left empty (it then defaults to
     the endpoint).
3. Play Console (after the account's checks):
   - Users and permissions → invite the service account's email with **View financial data** and **Manage
     orders and subscriptions**, for the Embel app.
   - The app → Monetize → Monetization setup → Real-time developer notifications: topic
     `projects/<project id>/topics/play-billing`, then **Send test notification**.
   - The app → Monetize → Subscriptions: `embel_pro` and `embel_studio`, each with an auto-renewing base plan
     `monthly` at $7.99 / $27.99 USD.
   - Setup → License testing: add the test Google accounts.
4. Test with a license tester on a phone from the internal testing track: buy Pro, upgrade to Studio, cancel in
   Google Play, and check `/plans` on the website shows Google Play as the payer.

## Not verified yet

No real Google Play purchase or notification has reached this server: the Play Developer API and Pub/Sub's
token check are Google's, and the unit tests mock them. They need the Play Console app, its subscriptions and
the Google Cloud setup above.
