# Documentation index

Current documents only. Everything dated before the generation engine (November 10, 2026) is in
[archive](archive/) and carries no authority: old plans, handoffs, release notes, per-screen design
notes and decisions for systems that no longer exist. [AGENTS.md](../AGENTS.md) is the owner's working
agreement and has the final say. If a document and the code disagree, the code is right; please fix
the document.

## Start here

- [architecture.md](architecture.md): short map of the system and how one AI request flows.
- [generation-engine.md](generation-engine.md): how AI runs: workflows, credits, limits, per-step notes.
- [ai-models.md](ai-models.md): choosing the AI model (Embel's default or Anthropic's Claude): where it applies,
  credits, access, and how to switch a model on or off.
- [environment-variables.md](environment-variables.md): every variable the app reads, and where it is set.
- [state-machines.md](state-machines.md): every mode-and-rules system in the app (run status, journey
  progress, save status, each AI screen), where its rules live and its known defects. Read before
  changing how a screen or a run moves between modes.

## Plans and status

- [architecture-review.md](architecture-review.md): the November 9 review (issues S1 to S12, M1 and
  others) and the plan it led to.
- [execution-plan.md](execution-plan.md): who does which remaining task, and where each stands.
- [app-shell-and-conversation-20261201.md](app-shell-and-conversation-20261201.md): the current
  interface design (left sidebar, questions on the reply box, results in a side panel, sharp flat look).
- [workspaces.md](workspaces.md): workspaces (people sharing brands, credits and a plan): the owner's
  decisions, the data model and the phases still to build.
- [workspaces-part2-contract.md](workspaces-part2-contract.md): the membership helpers, the
  `p_workspace_id` overloads and the columns part 2 adds, with their errors, for parts 3 to 6.
- [workspaces-part3-contract.md](workspaces-part3-contract.md): how a route finds the workspace it acts
  in, how the browser names it, the workspace API and where parts 4 to 6 plug into Workspace settings.
- [brand-journey-redesign-plan-20261106.md](brand-journey-redesign-plan-20261106.md): the November 6
  plan; its navigation, shape and layout parts are replaced by the December 1 design above.

## Operations and releases

- [monitoring.md](monitoring.md): where failures are recorded, browser error reports and the owner's alert emails.
- [emergency-stop.md](emergency-stop.md): stop AI spending fast, for everything or one step.
- [database-release.md](database-release.md): how database changes reach production, and what CI checks.
- [baseline-release.md](baseline-release.md): the one-time step that recorded the baseline migration.
- [security-rate-limits.md](security-rate-limits.md): BotID and WAF rate limits on paid AI routes.
- [auth-captcha.md](auth-captcha.md): the Turnstile CAPTCHA on sign-up, sign-in and password reset (off until keyed).
- [dependency-audit.md](dependency-audit.md): the production dependency audit in CI and its accepted advisories.
- [security-review-20261208.md](security-review-20261208.md): the pre-launch security review: what holds, and seven
  items to decide before launch.

## Screens

- [focus-rings.md](focus-rings.md): one focus ring per focused control, and where it is drawn.
- [phone-browsers.md](phone-browsers.md): what makes the app feel native in a phone browser (viewport, safe areas,
  touch, keyboards) and what needs a real phone to confirm.
- [accessibility.md](accessibility.md): the December 8 accessibility audit, what was fixed and what was accepted.
- [home-prompt-inputs.md](home-prompt-inputs.md): the Home prompt's attach, Library and dictate buttons, and how Embel reads and uses attached files.
- [layout-stability.md](layout-stability.md): how pages are laid out once (no content jumping while it loads): what the
  browser remembers for the first paint, how the conversation waits for its panel, what is still open, how to measure.
- [motion.md](motion.md): the motion spec shared by the web, iPhone, iPad and Android apps: what moves, how things
  close, pressed colours, how to check that an animation can be interrupted.
- [worst-case-text.md](worst-case-text.md): what the app does with the longest and oddest text it accepts (160-character
  names, one 50-letter word, counts of one): the limits, the seven rules, what broke and was fixed, how to check again.
- [landing-quiet-gallery.md](landing-quiet-gallery.md): the "Quiet gallery" version of the landing page, from the owner's own
  picks: how it works, which pictures are real Embel results, and what to check before it goes public.
- [custom-styles.md](custom-styles.md): saving custom styles (tables, access, routes, saving as you go) and the Unsplash stock search.

## Accounts and data

- [account-creation.md](account-creation.md): sign-up, email confirmation and the callback.
- [provider-sign-in.md](provider-sign-in.md): Continue with Google, Apple or ChatGPT, and the setup each needs.
- [account-profile-settings.md](account-profile-settings.md): name, time zone and date format.
- [account-deletion.md](account-deletion.md): deleting an account and exporting its data.
- [workspace-invitations.md](workspace-invitations.md): workspace members, email invitations and invite links,
  the `/invite` page and the plan's member limit.
- [payments.md](payments.md): paid plans with Stripe Managed Payments, the Plans page and the release steps.
- [apple-billing.md](apple-billing.md): paid plans bought in the iPhone and iPad app with Apple's In-App Purchase:
  server checks, App Store notifications, the one-way-to-pay rule and the App Store Connect setup.
- [google-billing.md](google-billing.md): paid plans bought in the Android app with Google Play Billing: server
  checks, real-time developer notifications, the one-way-to-pay rule and the Google Cloud and Play Console setup.
- [project-deletion.md](project-deletion.md): recoverable project deletion (the lock and job sections are historical).
- [recoverable-error-boundaries.md](recoverable-error-boundaries.md): what shows when a screen fails to render.

## iPhone app

- [chat-feedback.md](chat-feedback.md): the brand conversation's AI-chat behaviour (thinking panel with
  Embel's thoughts, shimmer, motion and scrolling, word reveal, copy, Try again, reply feedback).
- [iphone-app-access.md](iphone-app-access.md): how the native iPhone app (repository `embel-ios`) signs in to
  this app's API with a Bearer token, and the bot-check decision for its AI requests.

## Admin

- [admin.md](admin.md): the admin area at `/admin` and its Inspiration page (add, remove, edit and reorder gallery images).

## Brand and product references

- [logo-style-notes.md](logo-style-notes.md): how liked logos shape logo concepts.
- [inspiration-brand-boards.md](inspiration-brand-boards.md): the sourcing brief for the Inspiration boards.
- [inspiration-logo-library.md](inspiration-logo-library.md): the 919-logo library in the Logos tab, its permission and release order.
- [embel-branding.md](embel-branding.md): the Fluid to Embel rename and what kept its old name.
- [references.md](references.md) and [references/](references/): provenance and licenses of outside references.
