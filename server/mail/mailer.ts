import "server-only";
import { env } from "../env";

// Outgoing email through Resend's HTTP API (no extra package). To use another provider, change only this file:
// callers just ask for a message to be sent and learn whether it went.

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export type MailResult = { sent: true } | { sent: false; reason: "not_configured" | "failed" };

/** True when mail can be sent at all (an API key and a sender address are set). */
export function mailConfigured(): boolean {
  const { RESEND_API_KEY, MAIL_FROM } = env();
  return Boolean(RESEND_API_KEY && MAIL_FROM);
}

/**
 * Sends one email. Never throws: a mail problem must not undo an account that was just made or reveal to a
 * visitor whether an address exists. The caller decides what to do when `sent` is false.
 */
export async function sendMail(mail: Mail): Promise<MailResult> {
  const { RESEND_API_KEY, MAIL_FROM } = env();
  if (!RESEND_API_KEY || !MAIL_FROM) {
    // In development, show the message in the terminal so the flow can be tried without a mail account. Never in
    // production: it would put passwords and reset links in the logs.
    if (process.env.NODE_ENV !== "production") {
      console.info(`[mail] Not configured (set RESEND_API_KEY and MAIL_FROM). Would have sent to ${mail.to}:\n${mail.subject}\n\n${mail.text}`);
    } else {
      console.warn("[mail] Not configured (set RESEND_API_KEY and MAIL_FROM): nothing was sent.");
    }
    return { sent: false, reason: "not_configured" };
  }

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${RESEND_API_KEY}` },
      body: JSON.stringify({ from: MAIL_FROM, to: [mail.to], subject: mail.subject, text: mail.text, html: mail.html }),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      console.error(`[mail] Resend refused the message (${res.status}): ${detail.slice(0, 300)}`);
      return { sent: false, reason: "failed" };
    }
    return { sent: true };
  } catch (err) {
    console.error("[mail] Could not reach Resend:", err instanceof Error ? err.message : err);
    return { sent: false, reason: "failed" };
  }
}
