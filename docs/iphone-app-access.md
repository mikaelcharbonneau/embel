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
| `GET /api/app/brands/{id}/conversation` | The brand conversation, assembled on the server from the project and its Strategy runs (`src/server/app/conversation.ts`): the person's messages, each turn with its status (`not_started`, `working`, `failed`, `answered`), Embel's verified reply and the options the person chose, plus `choiceTurnId` (the turn whose options can still be answered) and the open turn with `next` (`ask`, `wait`, `advance`, `reply` or `failed`) and the `kind`, `inputRevision` and `idempotencyKey` the app sends to `POST /api/projects/{id}/generations` to ask Embel for it. The key is the website's, so the two never start the same step twice. |
| `POST /api/app/brands/{id}/answers` `{ turnId, optionIds, expectedRevision }` | Saves the person's choice among the open turn's options exactly as the website's Send does (`chooseGuidedOptions` in `src/domain/guided-start.ts`) and opens the next step's proposal at the next revision. The reply is read from the turn's own finished run, never from the request. It starts no AI work. Returns the conversation. |
| `POST /api/app/brands/{id}/messages` `{ text, expectedRevision }` | Saves a reply the person typed (an answer in their own words, or a question) as the next turn, exactly as the website's reply box does (`guidedMessageContext`). It starts no AI work; the app then asks Embel for the open turn (`strategy.reformulate`). Returns the conversation. |
| `POST /api/app/brands/{id}/advance` `{ turnId, expectedRevision }` | Applies Embel's reply to the open turn when it settles something by itself, as the project page does: an accepted answer is confirmed and the next proposal opened, a redirect reopens the step it names (`advanceAfterReply`). The reply is read from the turn's own finished run. Nothing is saved for other replies. Returns the conversation. |

## Bot check on routes that start AI work

BotID needs its challenge script in a browser, so the app can't pass it. The owner decided on
December 7, 2026 that signed-in app requests skip it on the four routes that start AI work:
`/api/projects/{id}/generations`, `.../naming/feed/ensure`, `.../naming/steering` and
`.../identity/batches` (`assertNotBotUnlessApp()` in `src/server/http/bot-protection.ts`).

What still stands in front of those requests: the token is verified with the Auth server before any
work starts (a made-up token gets 401), the account needs a confirmed email, and credits, per-kind daily
limits, the global and Free-plan cost caps and the WAF rate limits per IP
([security-rate-limits.md](security-rate-limits.md)) all apply as before.

Every other BotID-protected route stays strict for app requests too: the account forms (the app signs in
with Supabase directly and does not use them), checkout and the invitation routes.

**Before the app is public:** replace the skip with Apple App Attest, so only the genuine app is let
through without BotID.

Tests: `tests/server/app-token.test.ts`, `tests/server/bot-protection.test.ts`.
