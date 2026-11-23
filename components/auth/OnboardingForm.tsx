"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CreateOrgInput } from "@/lib/contracts/org";
import { api, ApiClientError } from "@/lib/ui/api";
import { Button } from "@/components/ui/Button";
import { TextField } from "@/components/ui/Field";
import { Alert } from "@/components/ui/States";
import { useSession } from "@/components/shell/SessionProvider";
import { Wordmark } from "@/components/shell/Wordmark";

/** First-time organization creation (FR-ORG-1): POST /api/org; the caller becomes admin. */
export function OnboardingForm() {
  const router = useRouter();
  const { state, refresh } = useSession();
  const inputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Someone who already has an organization has nothing to set up here.
  useEffect(() => {
    if (state.status === "ready") router.replace("/dashboard");
  }, [state.status, router]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const parsed = CreateOrgInput.safeParse({ name });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Enter your organization name");
      inputRef.current?.focus();
      return;
    }
    setError(undefined);
    setBusy(true);
    try {
      await api.createOrg(parsed.data);
      await refresh();
      router.replace("/dashboard");
    } catch (err) {
      if (err instanceof ApiClientError && err.fields.name) {
        setError(err.fields.name);
        inputRef.current?.focus();
      } else {
        setFormError(err instanceof Error ? err.message : "We could not create your organization. Please try again.");
      }
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center px-4 py-10 sm:justify-center">
      <div className="w-full max-w-md space-y-6">
        <header className="text-center">
          <Wordmark href="/onboarding" className="text-2xl" />
        </header>
        <main id="main" className="rounded-panel border border-line bg-card p-6 shadow-card sm:p-8">
          <h1 className="mb-1 text-2xl">Set up your organization</h1>
          <p className="mb-6 text-sm text-muted-aa">
            Your organization holds your companies, research and drafts. Only its members can see them. You will be its admin and can invite teammates next.
          </p>
          <form onSubmit={onSubmit} noValidate className="space-y-5">
            {formError ? <Alert tone="danger" title="We could not create your organization">{formError}</Alert> : null}
            <TextField
              ref={inputRef}
              label="Organization name"
              name="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="organization"
              hint="Your agency or company name. You can use any name your team will recognise."
              error={error}
              maxLength={200}
            />
            <Button type="submit" className="w-full" loading={busy}>
              Create organization
            </Button>
          </form>
        </main>
      </div>
    </div>
  );
}
