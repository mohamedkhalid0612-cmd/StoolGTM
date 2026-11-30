import type { Metadata } from "next";
import { SignUpForm } from "@/components/auth/AuthForms";

export const metadata: Metadata = { title: "Create your account" };

export default function SignUpPage() {
  return (
    <>
      <h1 className="mb-2 text-[2rem] leading-tight font-semibold tracking-[-0.03em] sm:text-4xl">Create your account</h1>
      <p className="mb-7 text-base leading-relaxed text-muted-aa">You will set up your organization next. The first person to sign up becomes its admin.</p>
      <SignUpForm />
    </>
  );
}
