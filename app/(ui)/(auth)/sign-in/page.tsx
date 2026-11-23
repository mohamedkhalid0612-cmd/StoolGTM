import { Suspense } from "react";
import type { Metadata } from "next";
import { SignInForm } from "@/components/auth/AuthForms";

export const metadata: Metadata = { title: "Sign in" };

export default function SignInPage() {
  return (
    <>
      <h1 className="mb-1 text-2xl">Sign in</h1>
      <p className="mb-6 text-sm text-muted-aa">Welcome back. Pick up your research where you left it.</p>
      {/* useSearchParams needs a Suspense boundary with Cache Components. */}
      <Suspense fallback={null}>
        <SignInForm />
      </Suspense>
    </>
  );
}
