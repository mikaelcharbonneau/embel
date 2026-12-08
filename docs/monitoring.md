# Error monitoring and alerts

How a failure in production becomes visible, and how the owner hears about it. Added December 8, 2026
after a read-only review of production (the last section records what that review found).

## What is recorded

Every failure is one JSON line in Vercel's runtime logs (Vercel, project `embel`, Logs), written by
`logServerError` / `logServerEvent` in `src/server/http/errors.ts`. A line carries the failure's name
(`event`), the error's type, a short machine code, the route as a pattern and the code locations. It
never carries an error message, a real address, headers, a body or anything a person typed.

| Where it breaks | `event` | Written by |
|---|---|---|
| An API route, unexpectedly | `api_unexpected_error` | `errorResponse` |
| An API route, a known server-side failure (5xx) | `api_server_error` | `errorResponse` |
| Page rendering on the server | `request_error` | `src/instrumentation.ts` |
| A page in someone's browser | `client_error` | `POST /api/client-errors` |
| A generation run that ended as failed | `generation_run_failed` | `finishRun` in `src/workflows/engine-steps.ts` |
| Scheduled cleanup, billing, deletion, email | their own names | the module concerned |

### Browser errors

The server cannot see a page that breaks in the browser, so the browser reports it:

- `src/instrumentation-client.ts` listens for uncaught errors and unhandled promise rejections.
- The "This page couldn't load" screens (`src/app/error.tsx`, `src/app/global-error.tsx`) report the
  error they caught. They still never show it.

`src/domain/client-error-report.ts` builds the report: the error's type, the page as a pattern
(`/brands/account/:id`), Next's digest when present, and up to six locations in Embel's own script
files. Errors with no location in Embel's scripts (browser extensions, other sites' scripts) are not
sent. At most five different errors are sent per page load, in production only.

`/api/client-errors` accepts the report from the app's own origin only, checks every field against a
strict pattern, reduces the address to a pattern again and writes the line. Anyone can call it, signed
in or not, so one function instance writes at most 30 lines a minute and drops the rest.

### Failed generation runs

A run that fails gets its credits back and shows a retry in the app, but until now nothing was
logged. `finishRun` now writes `generation_run_failed` with the run's id and the engine's short
reason (for example `provider_usage_missing`). Look the run up in `public.generation_runs`.

## Alerts

Set `EMBEL_ALERT_EMAIL` (Vercel, Production) to one address and every line above also sends an email
to it through the app's existing sender (Resend, `RESEND_API_KEY`). Without the variable nothing is
sent. Previews and local development never send.

- At most one email per kind of failure per hour. The hour is part of the Resend idempotency key
  (`alert:<event>:<YYYYMMDDHH>`), so many function instances seeing the same failure still send one.
- The email holds what the log line holds, plus a link to the logs. No message, no personal data.
- Sending never delays or changes the response; a failed send is ignored.

Code: `src/server/monitoring/alerts.ts`. Tests: `tests/server/monitoring.test.ts`.

To switch alerts off, remove `EMBEL_ALERT_EMAIL` and redeploy.

Vercel can also alert by itself on unusual error rates (Vercel, team `embel`, Observability, Alerts,
then a Slack channel or webhook). That is a dashboard setting, not code, and complements the emails
above: it notices a sudden rise in 5xx responses even when the app itself cannot run.

## December 8, 2026 review of production

Read-only, covering the last 7 days on Vercel and the last 24 hours of Supabase logs.

- Vercel: no runtime errors in 7 days.
- Supabase API: no failed requests except six `404` answers a day to
  `/auth/v1/admin/custom-providers/custom:chatgpt`. That is the app asking whether "Continue with
  ChatGPT" is switched on (`src/server/auth/providers.ts`); 404 is the expected answer until that
  provider exists. Nothing to fix.
- Postgres: no errors. Current API calls average 20 to 50 ms.
- Generation runs, last 14 days: 36 succeeded, 1 failed (`provider_usage_missing`, November 24),
  1 cancelled by its owner.
- The slow-query list (`pg_stat_statements`, counting since October 2) is dominated by the old
  worker's polling functions, which no longer run. Reset the statistics after launch so the list
  shows current traffic (`select extensions.pg_stat_statements_reset();`, release lead).
- Leftovers of the old worker are still in the production database: about 63 functions and 15 tables
  whose names contain `worker`, `naming_brain`, `api_text`, `local_prototype` or `shared_`. Nothing
  calls them. Many are `SECURITY DEFINER` functions that signed-in users may execute, which is most
  of the 117 advisor warnings of that kind. Compare with `supabase/migrations` before dropping them.
- Advisors, information level: 163 foreign keys without an index and 12 unused indexes. With no
  customers and millisecond queries these cost nothing today; revisit with real traffic.
