import { Suspense } from "react";
import Image from "next/image";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSession } from "@/server/auth/session";
import { landingPathFor } from "@/server/auth/permissions";
import { getLoginPictureSeconds, listActiveLoginPictureUrls } from "@/server/services/login-picture.service";
import { HeroSlideshow } from "./HeroSlideshow";
import { LoginForm } from "./LoginForm";

// The tab title comes from the root layout ("UATH Consumables Tracker"), so this page sets none of its own.

// Split layout like the UATH staff portal sign-in: a green hero panel on the left (hidden on small
// screens) and the sign-in card on the right. The hero cycles through the pictures switched on under
// Admin > Login pictures, each for the number of seconds set there; with none, it shows the green gradient only.
export default function LoginPage() {
  return (
    <main className="grid min-h-screen lg:grid-cols-[1.2fr_1fr]">
      <section
        className="relative hidden overflow-hidden bg-[linear-gradient(160deg,#2f7d43_0%,#1f5a3a_100%)] lg:flex lg:flex-col lg:justify-between"
      >
        <Suspense fallback={null}>
          <HeroPicture />
        </Suspense>
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#1f5a3a] via-[#1f5a3a]/40 to-transparent" aria-hidden="true" />

        <div className="relative p-12">
          <Image src="/logo/UATH-Logo.png" alt="University of Abuja Teaching Hospital" width={96} height={96} priority className="h-24 w-auto" />
        </div>

        <div className="relative p-12 pb-14 text-white">
          <h2 className="text-5xl font-bold leading-[1.08] tracking-tight xl:text-6xl">
            Every bottle,
            <br />
            accounted for.
          </h2>
          <p className="mt-4 text-lg text-white/85">Powered by Betacare Health Solutions</p>
        </div>
      </section>

      <section className="flex items-center justify-center bg-page p-6">
        <div className="w-full max-w-[440px] rounded-2xl border border-line bg-surface p-8 shadow-sm sm:p-10">
          <h1 className="text-[28px] font-medium tracking-tight text-ink">UATH Consumables Tracker</h1>
          <p className="mb-8 mt-2 text-base text-muted">Enter your Staff ID and password to continue.</p>
          <Suspense fallback={null}>
            <SignedInRedirect />
          </Suspense>
          <LoginForm />
        </div>
      </section>
    </main>
  );
}

// A slideshow of the active pictures. connection() makes this render per request instead of being frozen
// at build time; it streams in after the rest of the page, which already shows the gradient.
async function HeroPicture() {
  await connection();
  const [urls, seconds] = await Promise.all([listActiveLoginPictureUrls(), getLoginPictureSeconds()]);
  if (urls.length === 0) return null;
  return <HeroSlideshow urls={urls} seconds={seconds} />;
}

// Anyone who is already signed in goes straight to their dashboard. This reads the session cookie,
// so it sits in its own Suspense boundary and the form itself can be prerendered.
async function SignedInRedirect() {
  const session = await getSession();
  if (session) redirect(landingPathFor(session.role));
  return null;
}
