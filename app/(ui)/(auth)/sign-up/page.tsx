import type { Metadata } from "next";
import { SignUpForm } from "@/components/auth/AuthForms";
import { AuthHead } from "@/components/auth/AuthHead";

export const metadata: Metadata = { title: "Create your account" };

export default function SignUpPage() {
  return (
    <>
      <AuthHead title="Create your account">You will set up your organization next. The first person to sign up becomes its admin.</AuthHead>
      <SignUpForm />
    </>
  );
}
