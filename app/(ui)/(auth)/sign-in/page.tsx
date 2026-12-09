import { Suspense } from "react";
import type { Metadata } from "next";
import { SignInForm } from "@/components/auth/AuthForms";
import { AuthHead } from "@/components/auth/AuthHead";

export const metadata: Metadata = { title: "Sign in" };

export default function SignInPage() {
  return (
    <>
      <AuthHead title="Sign in">Welcome back. Pick up your research where you left it.</AuthHead>
      {/* useSearchParams needs a Suspense boundary with Cache Components. */}
      <Suspense fallback={null}>
        <SignInForm />
      </Suspense>
    </>
  );
}
