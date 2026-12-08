# Pre-launch security review (December 8, 2026)

A read-only review of the web app before launch: sign-in, the iPhone app's token sign-in, every API
route's authorization, the database's row security and functions, secrets, input limits, rate limits and
payments. It was made from `main` at `9a44bf9`, the production database (`fricsfwqibyhemknqgyf`, read
only) and the production firewall settings (read only). Nothing was changed in production and no AI
credits were used.

## Summary

No serious hole was found. Sign-in, ownership checks, payments and file access are done on the server
and hold up. Seven items below are worth deciding before launch; the first three matter most.

## Decisions for the owner

| # | Finding | Risk | Recommendation |
|---|---|---|---|
| 1 | The firewall's managed protection rules (SQL injection, cross-site scripting, remote code execution, general attacks) are on, but only **log**; they block nothing. | Medium | Look at what they logged in the Vercel Firewall tab, then switch them to **Deny**. |
| 2 | The sign-up CAPTCHA (Turnstile) is still off because no Cloudflare key is set ([auth-captcha.md](auth-captcha.md)). BotID and the per-IP limits are the only protection against bulk sign-ups, and each new account gets Free credits. | Medium | Set the Turnstile keys before launch. |
| 3 | The iPhone app skips BotID on the four AI routes when it sends a sign-in token (decision of December 7). Anyone who signs up can get such a token with a script, so BotID does not stop scripted AI starts; credits, daily limits, the cost caps and the firewall limits still do. | Medium (when the app is public) | Add Apple App Attest before the app is in the App Store, as planned in [iphone-app-access.md](iphone-app-access.md). |
| 4 | There is no Content-Security-Policy on the app's pages (file previews and competitor icons do have a strict one). A policy limits the damage if a script ever gets injected. | Low | Add a policy in report-only mode first (it must allow BotID and Next.js's own scripts), then enforce it. |
| 5 | Name checks (domains, handles, trademarks: `/api/projects/{id}/screening/check` and `/api/standalone-checks`) call outside services. They are limited only inside each server instance (30 a minute per person), not by the firewall. | Low | Add a firewall rate limit like the other rules, for example 20 a minute and 200 an hour per IP. |
| 6 | 117 database functions can be called by any signed-in person (Supabase's advisor flags each one). That is by design: each one checks membership itself. Three are leftovers from the old worker and serve no one directly: `public.api_text_worker_owner`, `public.subscription_worker_owner` and `public.account_export_person_tables`. They return nothing useful to a normal account. | Low | Revoke `execute` on those three from `authenticated` in a migration, after checking the shared write lanes still pass the journey test (other private functions still call them). |
| 7 | Creating a brand from the iPhone app (`POST /api/app/brands`) and from Home (`POST /api/home/projects`) has no firewall limit. It only saves rows and starts no AI work. | Low | Optional: add both paths to a firewall rate limit. |

## What was checked and holds

- **Sign-in on every route.** All 127 route files were listed with the checks each one makes. Every
  route that reads or changes data checks the person with the Auth server (`auth.getUser()`, never the
  unverified session). Brand routes find the brand through row security, so another workspace's brand is
  simply "not found". Admin routes check the database's admin list. The only routes without sign-in are
  the health checks, the Stripe webhook (signature checked), the two scheduled jobs (`CRON_SECRET`,
  compared in constant time), invitation preview (token hash only, firewall-limited) and the public
  Inspiration images (file name checked against a fixed pattern).
- **iPhone token sign-in.** A malformed `Authorization: Bearer` header is refused, never mixed with
  cookies; the token is checked with the Auth server and every read runs under that person's row security.
- **Cross-site requests.** Every website write checks `Origin` against the configured site address;
  session cookies are HttpOnly, Secure and SameSite=Lax. Pages can't be framed (`X-Frame-Options: DENY`).
- **Database.** Every table in `public` and `fluid_private` has row security. Visitors who are not signed
  in can read no table and call no function; `fluid_private` can't be reached through the Data API at
  all. Signed-in people can only read their workspaces' rows and write only through functions. Every
  security-definer function sets an empty `search_path`. Both Storage buckets are private.
- **Payments.** The Stripe webhook verifies the signature over the raw body, processes each event once
  and re-reads the subscription from Stripe. Checkout and the portal are for the workspace owner only;
  the plan is the only thing the browser chooses; two checkouts at once are refused.
- **AI spending.** Credits, per-kind daily limits, one run at a time and the global cost cap are enforced
  in `start_generation`, which every path goes through. BotID and two firewall limits sit in front.
- **Secrets.** No key, token or password is in the code or its history (only documentation examples and
  fake test values). Server keys are read only in server modules. Error answers and logs never include
  provider messages, request bodies or tokens.
- **Outside requests.** Competitor icons are fetched by the server over HTTPS only, to public addresses
  that are resolved and pinned first, with size and time limits; SVG is converted to PNG.
- **Files.** Downloads and previews are only for the brand's workspace; previews carry `nosniff` and a
  sandboxing policy. The brand guidelines frame can't run scripts.
- **Dependencies.** `npm audit --omit=dev`: no known vulnerabilities in production packages.
- **Firewall.** Six rate-limit rules are live: AI starts, account forms and invitations, each per minute
  and per hour.

## Not checked

- Supabase Auth dashboard settings (leaked-password protection, session lengths, email rate limits): the
  review's network could not reach them. Worth a look: turn on leaked-password protection.
- Vercel deployment protection on preview addresses, and the production environment variables' values.
- No live attack tests were run against production.
