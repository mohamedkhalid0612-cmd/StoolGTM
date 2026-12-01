"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { signIn, signUp } from "@/lib/ui/auth";
import { Button } from "@/components/ui/Button";
import { TextField } from "@/components/ui/Field";
import { PasswordField } from "@/components/ui/PasswordField";
import { Alert } from "@/components/ui/States";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Errors = { email?: string; password?: string };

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
    <form ref={formRef} onSubmit={onSubmit} noValidate className="space-y-5">
      {expired ? (
        <Alert tone="warning" title="Your session ended">
          Sign in again to continue. Anything you had not saved was not stored.
        </Alert>
      ) : null}
      {formError ? <Alert tone="danger" title="We could not sign you in">{formError}</Alert> : null}
      <TextField name="email" type="email" label="Email" autoComplete="email" error={errors.email} />
      <PasswordField name="password" label="Password" autoComplete="current-password" error={errors.password} />
      <Button type="submit" className="w-full" loading={busy}>
        Sign in
      </Button>
      <p className="text-center text-sm text-muted-aa">
        New to StoolGTM? <Link href="/sign-up" className="font-semibold">Create an account</Link>
      </p>
    </form>
  );
}

export function SignUpForm() {
  const { formRef, errors, formError, notice, busy, onSubmit } = useAuthForm("sign-up");
  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate className="space-y-5">
      {formError ? <Alert tone="danger" title="We could not create your account">{formError}</Alert> : null}
      {notice ? <Alert tone="success" title="Almost there">{notice}</Alert> : null}
      <TextField name="email" type="email" label="Work email" autoComplete="email" error={errors.email} />
      <PasswordField
        name="password"
        label="Password"
        autoComplete="new-password"
        hint="At least 8 characters."
        error={errors.password}
      />
      <Button type="submit" className="w-full" loading={busy}>
        Create account
      </Button>
      <p className="text-center text-sm text-muted-aa">
        Already have an account? <Link href="/sign-in" className="font-semibold">Sign in</Link>
      </p>
    </form>
  );
}
