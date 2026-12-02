"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Button, ButtonLink, IconButton } from "@/components/ui/button";
import { InlineMessage } from "@/components/ui/message";
import { useAccountSession } from "@/components/workspace/account-session";
import { isSigningIn } from "@/components/workspace/session-view";
import { requestSignIn, SignInRequestError, signInErrorMessage } from "./sign-in-request";
import { requestSignUp, signUpErrorMessage } from "./sign-up-request";
import { hasPromptRecovery } from "@/components/workspace/prompt-recovery";
import { afterSignInPath } from "@/components/invitations/pending-invitation";
import { readCaptcha, TurnstileWidget, type TurnstileHandle } from "./turnstile-widget";
import { AuthCard } from "./auth-card";
import { AuthField, fieldDescription } from "./auth-field";
import { ProviderButtons } from "./provider-buttons";
import { authProviders, type AuthProvider } from "@/domain/auth-providers";

/** Messages shown under their own field; `form` is for answers that belong to no single field. */
type FormErrors = {
  email?: string;
  password?: string;
  confirm?: string;
  resendEmail?: string;
  form?: string;
  /** The email and password together didn't match an account: both fields are marked. */
  credentials?: boolean;
};

const ideaKept = "Your idea is kept. It will be waiting when you’re signed in.";
const invitationKept = "Your invitation is kept. You can accept it once you’re signed in.";

function emailError(input: HTMLInputElement | null): string | undefined {
  const email = input?.value.trim() ?? "";
  if (!email) return "Enter your email address.";
  if (email.length > 320 || input?.validity.typeMismatch) return "Enter a valid email address, like name@example.com.";
  return undefined;
}

export function SignInForm({
  configured,
  overlay = false,
  mode = "sign-in",
  confirmation,
  providers = [],
  providerFailed = false,
}: {
  configured: boolean;
  overlay?: boolean;
  mode?: "sign-in" | "sign-up";
  confirmation?: "complete" | "failed";
  /** The sign-in providers really enabled for this app, as the server reports them. None: email only. */
  providers?: readonly AuthProvider[];
  /** The person came back from a provider without being signed in (`/sign-in?provider=failed`). */
  providerFailed?: boolean;
}) {
  const router = useRouter();
  const idPrefix = overlay ? "auth-overlay" : "auth-page";
  const ids = {
    title: `${idPrefix}-title`,
    email: `${idPrefix}-email`,
    password: `${idPrefix}-password`,
    confirm: `${idPrefix}-confirm-password`,
    resendEmail: `${idPrefix}-confirmation-email`,
    error: `${idPrefix}-error`,
  };
  const { session, signIn, activity, awaitingConfirmation, dismissConfirmation } = useAccountSession();
  const submitting = isSigningIn(activity);
  const emailInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const confirmPasswordInput = useRef<HTMLInputElement>(null);
  // Clear every detached password node, including fields recreated after a
  // confirmation notice. A mount-only cleanup would retain the initial nodes.
  const bindPasswordInput = useCallback((element: HTMLInputElement | null) => {
    if (passwordInput.current && passwordInput.current !== element) passwordInput.current.value = "";
    passwordInput.current = element;
  }, []);
  const bindConfirmPasswordInput = useCallback((element: HTMLInputElement | null) => {
    if (confirmPasswordInput.current && confirmPasswordInput.current !== element)
      confirmPasswordInput.current.value = "";
    confirmPasswordInput.current = element;
  }, []);
  const resendEmailInput = useRef<HTMLInputElement>(null);
  const captcha = useRef<TurnstileHandle>(null);
  const resendCaptcha = useRef<TurnstileHandle>(null);
  const titleElement = useRef<HTMLHeadingElement>(null);
  const requestPending = useRef(false);
  const credentialGeneration = useRef(0);
  const mounted = useRef(true);
  const [errors, setErrors] = useState<FormErrors>({});
  // Which of this form's two requests is on its way, so only the button that was pressed shows activity.
  // `submitting` is the account's own sign-in activity: it also covers a request sent from another form.
  const [sending, setSending] = useState<"credentials" | "resend" | null>(null);
  const [resend, setResend] = useState(false);
  const [resent, setResent] = useState(false);
  const [hasPrompt, setHasPrompt] = useState(false);
  // Where signing in leads: a kept workspace invitation, a kept prompt, or Projects.
  const [next, setNext] = useState<"/invite" | "/" | "/brands">("/brands");
  // Shown only while the person asks; every submit and clear masks it again.
  const [passwordsShown, setPasswordsShown] = useState(false);
  const signingUp = mode === "sign-up";
  const confirming = signingUp && awaitingConfirmation;
  const checking = session.status === "checking";
  const signedIn = session.status === "ready";
  const disabled = !configured || submitting || checking;
  // Fields stay enabled while a request runs (focus stays put); they are read-only until it answers.
  const unavailable = !configured || checking;
  // The provider row is drawn (ProviderButtons draws only the providers it knows).
  const providerRow =
    configured && !confirming && !resend && authProviders.some((provider) => providers.includes(provider));

  const clearPasswords = useCallback(() => {
    credentialGeneration.current++;
    if (passwordInput.current) passwordInput.current.value = "";
    if (confirmPasswordInput.current) confirmPasswordInput.current.value = "";
    setPasswordsShown(false);
  }, []);
  const clearErrors = () => setErrors({});
  // A field to focus once the form can take focus again: right after a request the fields may still sit in a
  // disabled fieldset (the session is being checked), where focus() is ignored and focus would fall to the page.
  const focusAfterRender = useRef<HTMLInputElement | null>(null);
  const focusField = (field: HTMLInputElement | null) => {
    focusAfterRender.current = field;
    field?.focus();
  };

  useEffect(() => {
    const field = focusAfterRender.current;
    if (!field || unavailable) return;
    focusAfterRender.current = null;
    if (document.activeElement !== field) field.focus();
  }, [errors, unavailable]);

  // In the sign-in overlay the dialog opens while the session is still being checked, so its first
  // focus falls on Close. Once the fields can be used, focus moves to Email unless the person already
  // moved it somewhere else.
  useEffect(() => {
    if (unavailable) return;
    const field = emailInput.current;
    if (field && document.activeElement?.matches("dialog .auth-overlay__close")) field.focus();
  }, [unavailable]);

  useEffect(() => () => clearPasswords(), [mode, clearPasswords]);

  useEffect(() => {
    if (confirming) titleElement.current?.focus();
  }, [confirming]);

  useEffect(() => {
    // Only recovery metadata enters state. Credentials remain in uncontrolled inputs.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHasPrompt(hasPromptRecovery());
    setNext(afterSignInPath(hasPromptRecovery()));
  }, []);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /** The app's own checks, by field. The browser's validation bubble is off (noValidate). */
  function validate(): FormErrors {
    const found: FormErrors = {};
    const password = passwordInput.current?.value ?? "";
    const repeated = confirmPasswordInput.current?.value ?? "";
    found.email = emailError(emailInput.current);
    if (!password) found.password = signingUp ? "Create a password of at least 12 characters." : "Enter your password.";
    else if (password.length > 1024) found.password = "Use a password of 1,024 characters or fewer.";
    else if (signingUp && password.length < 12)
      found.password = `This password has ${password.length} character${password.length === 1 ? "" : "s"}. Use at least 12.`;
    if (signingUp && password) {
      if (!repeated) found.confirm = "Enter the same password again.";
      else if (password !== repeated) found.confirm = "The two passwords don’t match. Enter the same password again.";
    }
    return Object.fromEntries(Object.entries(found).filter(([, value]) => value)) as FormErrors;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || signedIn || requestPending.current) return;
    setPasswordsShown(false);
    const found = validate();
    if (Object.keys(found).length > 0) {
      // Nothing was sent. Keep what was typed unless the password itself must be
      // retyped (owner decision, D-072): a mismatch keeps both fields and selects
      // the confirmation so the next keystrokes replace it.
      if (found.password) clearPasswords();
      setErrors(found);
      const field = (found.email ? emailInput : found.password ? passwordInput : confirmPasswordInput).current;
      focusField(field);
      if (!found.email && !found.password) field?.select();
      return;
    }
    const email = emailInput.current?.value.trim() ?? "";
    const password = passwordInput.current?.value ?? "";
    const check = readCaptcha(captcha.current);
    if (!check.ok) {
      setErrors({ form: check.message });
      return;
    }
    const body = JSON.stringify({ email, password, ...(check.token ? { captchaToken: check.token } : {}) });
    if (signingUp) clearPasswords();
    const submittedGeneration = credentialGeneration.current;
    clearErrors();
    requestPending.current = true;
    setSending("credentials");
    const result = await signIn(() => (signingUp ? requestSignUp(body) : requestSignIn(body)), mode);
    requestPending.current = false;
    captcha.current?.reset();
    if (!mounted.current) return;
    setSending(null);
    if (credentialGeneration.current !== submittedGeneration) return;
    const transientSignIn =
      !signingUp &&
      !result.ok &&
      result.reason === "failed" &&
      result.error instanceof SignInRequestError &&
      result.error.status === 503;
    if (!transientSignIn) clearPasswords();
    if (result.ok) {
      if (emailInput.current) emailInput.current.value = "";
      if (result.confirmationRequired) return;
      // Fresh provider verification begins before this internal navigation.
      router.replace(afterSignInPath(hasPromptRecovery()));
      router.refresh();
    } else if (result.reason === "failed") {
      if (signingUp) setErrors({ form: signUpErrorMessage(result.error) });
      else if (result.error instanceof SignInRequestError && [401, 413, 422].includes(result.error.status)) {
        setErrors({ password: signInErrorMessage(result.error), credentials: true });
        // The person fixes the password next; the message under it is read with the field.
        focusField(passwordInput.current);
      } else setErrors({ form: signInErrorMessage(result.error) });
    }
  }

  async function resendConfirmation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || signedIn || requestPending.current) return;
    const email = resendEmailInput.current?.value.trim() ?? "";
    const invalid = emailError(resendEmailInput.current);
    if (invalid) {
      setErrors({ resendEmail: invalid });
      resendEmailInput.current?.focus();
      return;
    }
    const check = readCaptcha(resendCaptcha.current);
    if (!check.ok) {
      setErrors({ form: check.message });
      return;
    }
    clearErrors();
    setResent(false);
    requestPending.current = true;
    setSending("resend");
    const result = await signIn(
      () =>
        requestSignUp(
          JSON.stringify({ email, ...(check.token ? { captchaToken: check.token } : {}) }),
          "resend-confirmation",
        ),
      "sign-up",
    );
    requestPending.current = false;
    resendCaptcha.current?.reset();
    if (!mounted.current) return;
    setSending(null);
    if (result.ok) {
      if (resendEmailInput.current) resendEmailInput.current.value = "";
      setResent(true);
    } else if (result.reason === "failed") setErrors({ form: signUpErrorMessage(result.error) });
  }

  const title = signedIn
    ? "You’re signed in"
    : confirming
      ? "Check your email"
      : signingUp
        ? "Create your Embel account"
        : overlay
          ? "Welcome back"
          : "Sign in to Embel";
  const formMessage = errors.form ? (
    <InlineMessage id={ids.error} tone="danger">
      {errors.form}
    </InlineMessage>
  ) : null;
  return (
    <AuthCard
      overlay={overlay}
      titleId={ids.title}
      titleRef={titleElement}
      title={title}
      intro={
        !signedIn && !confirming ? (next === "/invite" ? invitationKept : hasPrompt ? ideaKept : undefined) : undefined
      }
    >
      {confirmation === "failed" && (
        <InlineMessage tone="warning">
          We couldn&rsquo;t confirm your email with this link. Open the newest email link in the browser where you
          signed up.
        </InlineMessage>
      )}
      {confirmation === "complete" && <InlineMessage tone="positive">Email confirmed.</InlineMessage>}
      {providerFailed && !signedIn && (
        <InlineMessage tone="warning">
          We couldn&rsquo;t sign you in with that provider. Try again, or use your email and password.
        </InlineMessage>
      )}
      {signedIn ? (
        <ButtonLink variant="primary" block arrow href={next}>
          {next === "/invite"
            ? "Continue to your invitation"
            : next === "/"
              ? "Continue your prompt"
              : "Go to Projects"}
        </ButtonLink>
      ) : (
        <>
          {!configured && (
            <InlineMessage>
              {signingUp ? "Account creation" : "Sign-in"} is unavailable right now. Your prompt is kept; please try
              again shortly.
            </InlineMessage>
          )}
          {providerRow && (
            <ProviderButtons providers={providers} next={next} disabled={disabled} onLeave={clearPasswords} />
          )}
          {confirming ? (
            <InlineMessage>
              <div className="e-stack e-stack--sm">
                <p>
                  If this address is eligible, a confirmation email will arrive shortly. Open its link in this browser.
                  Check your spam folder too.
                </p>
                {next === "/invite" ? <p>{invitationKept}</p> : hasPrompt && <p>{ideaKept}</p>}
              </div>
            </InlineMessage>
          ) : (
            <form
              className="auth-form"
              method="post"
              action={signingUp ? "/api/auth/sign-up" : "/api/auth/sign-in"}
              onSubmit={submit}
              noValidate
              aria-label={signingUp ? "Create account" : "Sign in"}
              aria-busy={submitting}
            >
              <fieldset className="auth-form__fields" disabled={unavailable}>
                <AuthField id={ids.email} label="Email" error={errors.email}>
                  <input
                    ref={emailInput}
                    id={ids.email}
                    name="email"
                    type="email"
                    placeholder="you@example.com"
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    maxLength={320}
                    required
                    readOnly={submitting}
                    {...fieldDescription(ids.email, { error: errors.email, invalid: errors.credentials })}
                    onChange={() => {
                      if (!signingUp) clearPasswords();
                      clearErrors();
                    }}
                  />
                </AuthField>
                <AuthField
                  id={ids.password}
                  label="Password"
                  error={errors.password}
                  hint={signingUp ? "Use at least 12 characters." : undefined}
                  aside={
                    signingUp ? undefined : (
                      <Link
                        className="e-link e-link--standalone"
                        href="/forgot-password"
                        replace={overlay}
                        onClick={clearPasswords}
                      >
                        Forgot password?
                      </Link>
                    )
                  }
                >
                  <input
                    ref={bindPasswordInput}
                    id={ids.password}
                    name="password"
                    type={passwordsShown ? "text" : "password"}
                    autoComplete={signingUp ? "new-password" : "current-password"}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    minLength={signingUp ? 12 : undefined}
                    maxLength={1024}
                    required
                    readOnly={submitting}
                    {...fieldDescription(ids.password, { error: errors.password, hint: signingUp })}
                    onChange={clearErrors}
                  />
                  <IconButton
                    className="auth-password-toggle"
                    icon={passwordsShown ? "eye-off" : "eye"}
                    label={signingUp ? "Show passwords" : "Show password"}
                    size="sm"
                    tooltip={false}
                    pressed={passwordsShown}
                    aria-controls={signingUp ? `${ids.password} ${ids.confirm}` : ids.password}
                    onClick={() => setPasswordsShown((shown) => !shown)}
                  />
                </AuthField>
                {signingUp && (
                  <AuthField id={ids.confirm} label="Confirm password" error={errors.confirm}>
                    <input
                      ref={bindConfirmPasswordInput}
                      id={ids.confirm}
                      name="confirmPassword"
                      type={passwordsShown ? "text" : "password"}
                      autoComplete="new-password"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      minLength={12}
                      maxLength={1024}
                      required
                      readOnly={submitting}
                      {...fieldDescription(ids.confirm, { error: errors.confirm })}
                      onChange={clearErrors}
                    />
                  </AuthField>
                )}
                <TurnstileWidget handleRef={captcha} />
                {!resend && formMessage}
                <Button
                  type="submit"
                  variant="primary"
                  block
                  loading={submitting && sending !== "resend"}
                  disabled={submitting && sending === "resend"}
                >
                  {signingUp ? "Create account" : "Sign in"}
                </Button>
              </fieldset>
              {signingUp && (
                <p className="auth-card__terms">
                  By creating an account, you agree to the{" "}
                  <Link className="e-link" href="/terms" target="_blank">
                    Terms of Service
                  </Link>{" "}
                  and{" "}
                  <Link className="e-link" href="/privacy" target="_blank">
                    Privacy Policy
                  </Link>
                  .
                </p>
              )}
              {!signingUp && providerRow && (
                // A first-time person who continues with a provider here creates an account.
                <p className="auth-card__terms">
                  By continuing with a provider, you agree to the{" "}
                  <Link className="e-link" href="/terms" target="_blank">
                    Terms of Service
                  </Link>{" "}
                  and{" "}
                  <Link className="e-link" href="/privacy" target="_blank">
                    Privacy Policy
                  </Link>
                  .
                </p>
              )}
              {checking && configured && !submitting && (
                <p className="auth-card__note" role="status">
                  Checking your account…
                </p>
              )}
            </form>
          )}
          {(confirming || confirmation === "failed") && !resend && (
            <Button
              variant="secondary"
              block
              disabled={disabled}
              onClick={() => {
                clearPasswords();
                clearErrors();
                setResend(true);
              }}
            >
              Send a new confirmation email
            </Button>
          )}
          {resend && (
            <form
              className="auth-form"
              method="post"
              action="/api/auth/resend-confirmation"
              aria-label="Resend confirmation"
              aria-busy={submitting}
              noValidate
              onSubmit={resendConfirmation}
            >
              <fieldset className="auth-form__fields" disabled={unavailable}>
                <AuthField id={ids.resendEmail} label="Email" error={errors.resendEmail}>
                  <input
                    ref={resendEmailInput}
                    id={ids.resendEmail}
                    name="email"
                    type="email"
                    placeholder="you@example.com"
                    autoComplete="email"
                    autoCapitalize="none"
                    maxLength={320}
                    required
                    readOnly={submitting}
                    {...fieldDescription(ids.resendEmail, { error: errors.resendEmail })}
                    onChange={() => {
                      clearErrors();
                      setResent(false);
                    }}
                  />
                </AuthField>
                <TurnstileWidget handleRef={resendCaptcha} />
                {formMessage}
                <Button
                  type="submit"
                  variant="secondary"
                  block
                  loading={submitting && sending === "resend"}
                  disabled={submitting && sending !== "resend"}
                >
                  Resend confirmation
                </Button>
              </fieldset>
              {resent && (
                <InlineMessage tone="positive">
                  If this address is awaiting confirmation, a new email will arrive shortly. Wait a minute before
                  requesting another.
                </InlineMessage>
              )}
            </form>
          )}
          <p className="auth-card__switch">
            {signingUp ? "Already have an account?" : "New to Embel?"}{" "}
            {submitting ? (
              <button type="button" className="e-link" disabled>
                {signingUp ? "Sign in" : "Create account"}
              </button>
            ) : (
              <Link
                className="e-link"
                href={signingUp ? "/sign-in" : "/sign-up"}
                replace={overlay}
                onClick={clearPasswords}
              >
                {signingUp ? "Sign in" : "Create account"}
              </Link>
            )}
          </p>
          {confirming && (
            <button
              type="button"
              className="e-link auth-card__action"
              disabled={disabled}
              onClick={() => {
                clearPasswords();
                clearErrors();
                setResend(false);
                setResent(false);
                dismissConfirmation();
              }}
            >
              Use another email
            </button>
          )}
        </>
      )}
    </AuthCard>
  );
}

export default SignInForm;
