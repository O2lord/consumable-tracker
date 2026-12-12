import { randomInt } from "node:crypto";

// Pure (no server-only import) so it can be unit-tested.

// Letters and digits that cannot be mistaken for each other when read out or typed from a screen:
// no 0/O, 1/l/I. Symbols are left out on purpose: they are the hardest part to read out over a phone.
const UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const LOWER = "abcdefghijkmnpqrstuvwxyz";
const DIGITS = "23456789";
const ALL = UPPER + LOWER + DIGITS;

export const TEMP_PASSWORD_LENGTH = 12;

function pick(chars: string): string {
  return chars[randomInt(chars.length)]!;
}

/**
 * A random first password: 12 characters with at least one capital, one small letter and one digit. It uses the
 * operating system's secure random source, never Math.random. About 70 bits of randomness, far above the
 * 8-character minimum the login accepts.
 */
export function generateTemporaryPassword(length = TEMP_PASSWORD_LENGTH): string {
  const chars = [pick(UPPER), pick(LOWER), pick(DIGITS)];
  while (chars.length < length) chars.push(pick(ALL));
  // Shuffle (Fisher-Yates) so the guaranteed characters are not always at the front.
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }
  return chars.join("");
}
