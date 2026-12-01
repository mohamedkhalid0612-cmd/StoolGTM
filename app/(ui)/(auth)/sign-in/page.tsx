import { Suspense } from "react";
import type { Metadata } from "next";
import { SignInForm } from "@/components/auth/AuthForms";

export const metadata: Metadata = { title: "Sign in" };

export default function SignInPage() {
  return (
    <>
      <h1 className="mb-2 text-[2rem] leading-tight font-semibold tracking-[-0.03em] sm:text-4xl">Sign in</h1>
      <p className="mb-7 text-base leading-relaxed text-muted-aa">Welcome back. Pick up your research where you left it.</p>
      {/* useSearchParams needs a Suspense boundary with Cache Components. */}
      <Suspense fallback={null}>
        <SignInForm />
      </Suspense>
    </>
  );
}
