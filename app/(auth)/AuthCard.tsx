import type { ReactNode } from "react";

/** A centred card on the page background, for the public pages that sit beside the sign-in page. */
export function AuthCard({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-page p-6">
      <div className="w-full max-w-[440px] rounded-2xl border border-line bg-surface p-8 shadow-sm sm:p-10">
        <h1 className="text-[28px] font-medium tracking-tight text-ink">{title}</h1>
        {subtitle ? <p className="mb-8 mt-2 text-base text-muted">{subtitle}</p> : <div className="mb-8" />}
        {children}
      </div>
    </main>
  );
}
