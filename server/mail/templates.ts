import type { Mail } from "./mailer";

// Pure (no server-only import) so it can be unit-tested.

const APP_NAME = "UATH Consumables Tracker";

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function wrap(bodyHtml: string): string {
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1a1a1a;max-width:520px">${bodyHtml}<p style="color:#6b6b6b;font-size:13px;margin-top:24px">${APP_NAME}</p></div>`;
}

/** The welcome mail for a new account: the staff ID to sign in with and the generated first password. */
export function welcomeMail(args: { to: string; name: string; staffId: string; password: string; loginUrl: string }): Mail {
  const { to, name, staffId, password, loginUrl } = args;
  return {
    to,
    subject: `Your ${APP_NAME} account`,
    text: [
      `Hello ${name},`,
      ``,
      `An account has been created for you on the ${APP_NAME}.`,
      ``,
      `Staff ID: ${staffId}`,
      `Password: ${password}`,
      ``,
      `Sign in at ${loginUrl}`,
      ``,
      `Please keep this password private. If you ever forget it, use "Forgot password?" on the sign-in page.`,
    ].join("\n"),
    html: wrap(
      `<p>Hello ${escapeHtml(name)},</p>` +
        `<p>An account has been created for you on the ${APP_NAME}.</p>` +
        `<p>Staff ID: <strong>${escapeHtml(staffId)}</strong><br>Password: <strong style="font-family:Consolas,Menlo,monospace;font-size:17px">${escapeHtml(password)}</strong></p>` +
        `<p><a href="${escapeHtml(loginUrl)}">Sign in</a></p>` +
        `<p>Please keep this password private. If you ever forget it, use &ldquo;Forgot password?&rdquo; on the sign-in page.</p>`,
    ),
  };
}

/** The reset mail: a link that sets a new password, valid for `minutes`. */
export function passwordResetMail(args: { to: string; name: string; resetUrl: string; minutes: number }): Mail {
  const { to, name, resetUrl, minutes } = args;
  return {
    to,
    subject: `Reset your ${APP_NAME} password`,
    text: [
      `Hello ${name},`,
      ``,
      `Someone asked to reset the password for your ${APP_NAME} account. To choose a new password, open this link:`,
      ``,
      resetUrl,
      ``,
      `The link works once and expires in ${minutes} minutes.`,
      ``,
      `If you did not ask for this, ignore this message: your password has not changed.`,
    ].join("\n"),
    html: wrap(
      `<p>Hello ${escapeHtml(name)},</p>` +
        `<p>Someone asked to reset the password for your ${APP_NAME} account.</p>` +
        `<p><a href="${escapeHtml(resetUrl)}" style="display:inline-block;background:#2f7d43;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px">Choose a new password</a></p>` +
        `<p style="font-size:13px;color:#6b6b6b">Or copy this address into your browser:<br>${escapeHtml(resetUrl)}</p>` +
        `<p>The link works once and expires in ${minutes} minutes.</p>` +
        `<p>If you did not ask for this, ignore this message: your password has not changed.</p>`,
    ),
  };
}
