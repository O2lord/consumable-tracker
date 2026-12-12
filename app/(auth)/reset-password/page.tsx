import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { isResetTokenValid } from "@/server/services/password-reset.service";
import { AuthCard } from "../AuthCard";
import { authButtonClass } from "../auth-styles";
import { ResetPasswordForm } from "./ResetPasswordForm";

// The token is in the address, so keep it from being passed on to other sites in the Referer header.
export const metadata = { title: "Choose a new password", referrer: "no-referrer" as const };

export default function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
  return (
    <AuthCard title="Choose a new password">
      <Suspense fallback={null}>
        <ResetBody searchParams={searchParams} />
      </Suspense>
    </AuthCard>
  );
}

// Reads the address and the database, so it renders per request, inside its own Suspense boundary.
async function ResetBody({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
  await connection();
  const { token } = await searchParams;
  const value = typeof token === "string" ? token : "";

  if (!value || !(await isResetTokenValid(value))) {
    return (
      <div className="flex flex-col gap-5">
        <p role="alert" className="rounded-lg bg-bad-soft px-4 py-3 text-sm text-bad">
          This link has expired or has already been used.
        </p>
        <Link href="/forgot-password" className={`${authButtonClass} flex items-center justify-center`}>
          Ask for a new link
        </Link>
      </div>
    );
  }
  return <ResetPasswordForm token={value} />;
}
