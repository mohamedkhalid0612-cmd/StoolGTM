"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { signIn, signUp } from "@/lib/ui/auth";
import { AuthButton, AuthNotice, AuthPasswordField, AuthTextField } from "./ui";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Errors = { email?: string; password?: string };

// The line under the button: grey text and a 44 px high link, centred (sign-in board).
const SWITCH = "m-0 flex flex-wrap items-center justify-center gap-1.5 text-[14.5px] text-ink-muted";
const SWITCH_LINK = "inline-flex min-h-11 items-center font-semibold";

function validate(email: string, password: string, minLength: number): Errors {
  const errors: Errors = {};
  if (!email.trim()) errors.email = "Enter your email address";
  else if (!EMAIL.test(email.trim())) errors.email = "Enter a valid email address, like name@company.com";
  if (!password) errors.password = "Enter your password";
  else if (password.length < minLength) errors.password = `Use at least ${minLength} characters`;
  return errors;
}

function useAuthForm(mode: "sign-in" | "sign-up") {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const email = String(data.get("email") ?? "").trim();
    const password = String(data.get("password") ?? "");
    setFormError(null);
    setNotice(null);

    // Sign-in does not enforce a minimum length: an old password must still be accepted.
    const found = validate(email, password, mode === "sign-up" ? 8 : 1);
    setErrors(found);
    if (found.email || found.password) {
      const first = found.email ? "email" : "password";
      formRef.current?.querySelector<HTMLInputElement>(`[name=${first}]`)?.focus();
      return;
    }

    setBusy(true);
    try {
      if (mode === "sign-in") {
        await signIn(email, password);
        router.replace("/dashboard");
      } else {
        const result = await signUp(email, password);
        if (result.status === "confirm-email") {
          setNotice("Check your email: we sent a confirmation link. Open it, then sign in.");
          setBusy(false);
        } else {
          router.replace("/onboarding");
        }
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "We could not complete that. Please try again.");
      setBusy(false);
    }
  }

  return { formRef, errors, formError, notice, busy, onSubmit };
}

export function SignInForm() {
  const { formRef, errors, formError, busy, onSubmit } = useAuthForm("sign-in");
  const expired = useSearchParams().get("expired") === "1";
  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      {expired ? (
        <AuthNotice tone="warning" title="Your session ended">
          Sign in again to continue. Anything you had not saved was not stored.
        </AuthNotice>
      ) : null}
      {formError ? <AuthNotice tone="danger" title="We could not sign you in">{formError}</AuthNotice> : null}
      <AuthTextField name="email" type="email" label="Email" autoComplete="email" error={errors.email} />
      <AuthPasswordField name="password" label="Password" autoComplete="current-password" error={errors.password} />
      <AuthButton type="submit" className="w-full" loading={busy}>
        Sign in
      </AuthButton>
      <p className={SWITCH}>
        New to StoolGTM?
        <Link href="/sign-up" className={SWITCH_LINK}>
          Create an account
        </Link>
      </p>
    </form>
  );
}

export function SignUpForm() {
  const { formRef, errors, formError, notice, busy, onSubmit } = useAuthForm("sign-up");
  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      {formError ? <AuthNotice tone="danger" title="We could not create your account">{formError}</AuthNotice> : null}
      {notice ? <AuthNotice tone="success" title="Almost there">{notice}</AuthNotice> : null}
      <AuthTextField name="email" type="email" label="Work email" autoComplete="email" error={errors.email} />
      <AuthPasswordField
        name="password"
        label="Password"
        autoComplete="new-password"
        hint="At least 8 characters."
        error={errors.password}
      />
      <AuthButton type="submit" className="w-full" loading={busy}>
        Create account
      </AuthButton>
      <p className={SWITCH}>
        Already have an account?
        <Link href="/sign-in" className={SWITCH_LINK}>
          Sign in
        </Link>
      </p>
    </form>
  );
}
