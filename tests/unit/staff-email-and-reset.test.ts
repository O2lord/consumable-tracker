import { describe, expect, it } from "vitest";
import { generateTemporaryPassword, TEMP_PASSWORD_LENGTH } from "@/server/auth/temp-password";
import { passwordResetMail, welcomeMail } from "@/server/mail/templates";

describe("generateTemporaryPassword", () => {
  it("makes a password of the set length with a capital, a small letter and a digit", () => {
    for (let i = 0; i < 200; i++) {
      const p = generateTemporaryPassword();
      expect(p).toHaveLength(TEMP_PASSWORD_LENGTH);
      expect(p).toMatch(/[A-Z]/);
      expect(p).toMatch(/[a-z]/);
      expect(p).toMatch(/[0-9]/);
    }
  });

  it("never uses characters that look alike (0 O 1 l I)", () => {
    for (let i = 0; i < 200; i++) expect(generateTemporaryPassword()).not.toMatch(/[0O1lI]/);
  });

  it("does not repeat", () => {
    const seen = new Set(Array.from({ length: 500 }, () => generateTemporaryPassword()));
    expect(seen.size).toBe(500);
  });

  it("stays within what the login accepts (8 to 72 characters)", () => {
    expect(TEMP_PASSWORD_LENGTH).toBeGreaterThanOrEqual(8);
    expect(TEMP_PASSWORD_LENGTH).toBeLessThanOrEqual(72);
  });
});

describe("email templates", () => {
  it("puts the staff ID, password and sign-in address in the welcome mail", () => {
    const mail = welcomeMail({ to: "a@b.co", name: "Ada", staffId: "UATH/STF/001", password: "Abcd2345wxyz", loginUrl: "https://app.example/login" });
    expect(mail.to).toBe("a@b.co");
    for (const part of ["UATH/STF/001", "Abcd2345wxyz", "https://app.example/login"]) {
      expect(mail.text).toContain(part);
      expect(mail.html).toContain(part);
    }
  });

  it("escapes a name so it cannot add markup to the mail", () => {
    const mail = welcomeMail({ to: "a@b.co", name: '<img src=x onerror="alert(1)">', staffId: "X1", password: "p", loginUrl: "https://app.example/login" });
    expect(mail.html).not.toContain("<img");
    expect(mail.html).toContain("&lt;img");
  });

  it("puts the link and its lifetime in the reset mail", () => {
    const mail = passwordResetMail({ to: "a@b.co", name: "Ada", resetUrl: "https://app.example/reset-password?token=abc", minutes: 30 });
    expect(mail.text).toContain("https://app.example/reset-password?token=abc");
    expect(mail.text).toContain("30 minutes");
    expect(mail.html).toContain("https://app.example/reset-password?token=abc");
  });
});
