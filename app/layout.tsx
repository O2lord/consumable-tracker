import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { UpdatePrompt } from "@/components/UpdatePrompt";
import { ServiceWorkerRegister } from "@/components/offline/ServiceWorkerRegister";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  // Every tab reads "UATH Tracker". The template has no %s on purpose, so the per-page
  // titles set in each page file (e.g. "Conversion") are ignored. To show them again, use
  // template: "%s · UATH Tracker".
  title: {
    default: "UATH Tracker",
    template: "UATH Tracker",
  },
  description: "Barcode tracking for hospital consumables",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        {children}
        <ServiceWorkerRegister />
        <UpdatePrompt />
      </body>
    </html>
  );
}
