# How the iPhone app reaches the web app's API

_December 7, 2026. The iPhone app is in its own repository,
[mikaelcharbonneau/embel-ios](https://github.com/mikaelcharbonneau/embel-ios). The owner chose to build it
fully native, so it calls this app's API routes, the same ones the website uses._

## Sign-in

The app signs in with Supabase Auth itself (email and password, or Google) and keeps the session in the
iPhone's Keychain. On every request to `/api/...` it sends the person's access token:

```
Authorization: Bearer <Supabase access token>
X-Embel-Account: <user id>          (routes that check the account, as the website sends it)
X-Embel-Workspace: <workspace id>   (optional, as the website sends it)
```

| Piece | What happens | Where |
|---|---|---|
| Reading the token | `appAccessToken()` returns the token from a `Bearer` header, `null` without one (the website), and refuses a malformed one with 401 so it never falls back to cookies | `src/server/auth/app-token.ts` |
| The person's client | `createRouteAuthClient()` acts with that token and never reads or writes cookies. `getVerifiedAccountContext()` then checks it with the Auth server exactly as for a cookie session (confirmed email, not anonymous), and every query runs under that person's row security | `src/server/auth/client.ts` |
| Private files | The token sits in a per-request memory store shaped like a session, so the storage helpers that read `auth.getSession()` work unchanged | same |
| Origin check | `assertMutationOrigin()` does not apply to a Bearer request: it protects the cookie session from cross-site forgery, and a browser never attaches an `Authorization` header by itself (a cross-site page would need a CORS preflight this app never grants) | `src/server/http/request.ts` |
| Refreshing | The app refreshes its own token with Supabase. The server never sees or keeps a refresh token | the app |

Nothing changes for the website: without a `Bearer` header every route behaves as before.

## Routes made for the app

The app uses the website's routes wherever it can. Where the website builds a project's saved state in
the browser, the app gets a route that builds the same state on the server from the shared `src/domain`
code, so the rules live in one place:

| Route | What it does |
|---|---|
| `POST /api/app/brands` `{ prompt, requestKey }` | Saves a new brand from one prompt exactly as Home does when competitor research can start (`promptProjectInput` in `src/domain/guided-start.ts`; a test compares it with the website's path). It starts no AI work: the app then asks for the research with `POST /api/projects/{id}/generations` `{ kind: "strategy.competitors", idempotencyKey, input: { expectedRevision: 1 } }`, as the project page does. A retry with the same `requestKey` returns the same brand. |
| `GET /api/app/brands/{id}/conversation` | The brand conversation, assembled on the server from the project and its Strategy runs (`src/server/app/conversation.ts`): the person's messages, each turn with its status (`not_started`, `working`, `failed`, `answered`), Embel's verified reply and the options the person chose, Embel's `thoughts` (summaries of its reasoning: `[{ title, text }]`, plain text) and `thoughtSeconds` once its run saved them, this person's `feedback` (`"up"`, `"down"` or null), plus `choiceTurnId` (the turn whose options can still be answered) and the open turn with `next` (`ask`, `wait`, `advance`, `reply` or `failed`) and the `kind`, `inputRevision` and `idempotencyKey` the app sends to `POST /api/projects/{id}/generations` to ask Embel for it. The key is the website's, so the two never start the same step twice. |
| `POST /api/app/brands/{id}/answers` `{ turnId, optionIds, expectedRevision }` | Saves the person's choice among the open turn's options exactly as the website's Send does (`chooseGuidedOptions` in `src/domain/guided-start.ts`) and opens the next step's proposal at the next revision. The reply is read from the turn's own finished run, never from the request. It starts no AI work. Returns the conversation. |
| `POST /api/app/brands/{id}/messages` `{ text, expectedRevision }` | Saves a reply the person typed (an answer in their own words, or a question) as the next turn, exactly as the website's reply box does (`guidedMessageContext`). It starts no AI work; the app then asks Embel for the open turn (`strategy.reformulate`). Returns the conversation. |
| `POST /api/app/brands/{id}/advance` `{ turnId, expectedRevision }` | Applies Embel's reply to the open turn when it settles something by itself, as the project page does: an accepted answer is confirmed and the next proposal opened, a redirect reopens the step it names (`advanceAfterReply`). The reply is read from the turn's own finished run. Nothing is saved for other replies. Returns the conversation. |
| `POST /api/app/brands/{id}/retry` `{ turnId, expectedRevision }` | Try again: asks Embel again for the open turn after its reply or after its run failed, as the website's Try again does (`retryGuidedTurn`): the same turn under a new id at the next revision. The earlier reply stays. A turn whose run is still working is refused (409). It starts no AI work; the app then asks Embel for the open turn (one credit, like any reply). Returns the conversation. |
| `GET` / `PUT /api/projects/{id}/reply-feedback` `{ turnId, rating }` | This person's thumbs up or down on Embel's replies (`rating` `"up"`, `"down"` or `null` to clear). Shared with the website ([chat-feedback.md](chat-feedback.md)). |

## Bot check on routes that start AI work

BotID needs its challenge script in a browser, so the app can't pass it. The owner decided on
December 7, 2026 that signed-in app requests skip it on the four routes that start AI work:
`/api/projects/{id}/generations`, `.../naming/feed/ensure`, `.../naming/steering` and
`.../identity/batches` (`assertNotBotUnlessApp()` in `src/server/http/bot-protection.ts`).

What always stands in front of those requests: the token is verified with the Auth server before any
work starts (a made-up token gets 401), the account needs a confirmed email, and credits, per-kind daily
limits, the global and Free-plan cost caps and the WAF rate limits per IP
([security-rate-limits.md](security-rate-limits.md)) all apply as before.

Every other BotID-protected route stays strict for app requests too: the account forms (the app signs in
with Supabase directly and does not use them), checkout and the invitation routes.

### Apple App Attest (December 8, 2026)

App Attest replaces the skip: only the genuine Embel app, on a genuine iPhone, can sign a request. It is
switched by `EMBEL_APP_ATTEST` ([environment-variables.md](environment-variables.md)) and is **off** until
the release lead sets it, so nothing changes on deploy.

| Mode | Attest routes | App AI requests |
|---|---|---|
| `off` (default) | 503; the app carries on without a key | let through on the token alone, as since December 7 |
| `report` | work | assertion checked and its outcome logged (`app_attest_check`), let through either way |
| `enforce` | work | need a valid assertion, else 403 `app_attest_required` |

How it works:

1. **Once per install**, the app makes a key in the Secure Enclave (`DCAppAttestService.generateKey`),
   asks `POST /api/app/attest/challenge` for a one-time challenge (five minutes, at most 20 an hour per
   account), has Apple attest the key with `clientDataHash = SHA-256(challenge)`, and sends
   `POST /api/app/attest/keys` `{ keyId, attestation, challenge }`. The server checks Apple's certificate
   chain to the App Attest root, the nonce, the key id, the App ID (`TEAMID.bundle.id`, from
   `EMBEL_APP_ATTEST_APP_IDS`), a zero counter and the environment (development keys, from apps run from
   Xcode, only with `EMBEL_APP_ATTEST_ALLOW_DEVELOPMENT=true`), then spends the challenge and keeps the
   public key for that account (`src/server/app/attest/verify.ts`, `fluid_private.app_attest_keys`).
2. **On each AI request**, the app signs
   `embel-app-attest-v1\n<METHOD>\n<path>\n<hex SHA-256 of the exact body>` with the key and sends
   `X-Embel-Attest-Key: <keyId>` and `X-Embel-Attest-Assertion: <base64 assertion>`. The server checks the
   signature against the stored key of the account the token names, the App ID, and that the counter is
   above the last one recorded, which it then records, so a captured request can't be sent again.
3. If the key is unknown (a reinstall, a deleted account) the app gets `app_attest_required`, forgets its
   key, attests a new one and retries once.

If the check itself can't run (the database is unreachable), the request is let through and the failure
logged, as BotID fails open. Credits, limits and caps still apply.

**Turning it on** (release lead): apply `supabase/migrations/20261208100000_app_attest.sql`, set
`EMBEL_APP_ATTEST_APP_IDS` to the app's App ID and `EMBEL_APP_ATTEST=report`, install an app build that
attests, and watch `app_attest_check` in the logs. Once real phones pass, switch to `enforce`; to go back,
set `off`. App Attest doesn't run in the iOS Simulator, so a simulator build is refused once enforced.

Tests: `tests/server/app-token.test.ts`, `tests/server/bot-protection.test.ts`, `tests/server/app-attest.test.ts`
(Apple's published sample attestation), `tests/server/app-attest-routes.test.ts`, `tests/database/app-attest.test.ts`.
