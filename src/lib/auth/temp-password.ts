import "server-only";
import { randomInt } from "node:crypto";

const LOWER = "abcdefghjkmnpqrstuvwxyz"; // no i/l/o — avoids visual ambiguity when read aloud/typed from a screen
const UPPER = "ABCDEFGHJKMNPQRSTUVWXYZ";
const DIGITS = "23456789"; // no 0/1
const SYMBOLS = "!@#$%?";

function pick(charset: string) {
  return charset[randomInt(charset.length)];
}

/**
 * Generates a random 12-character temporary password (FR-AUTH-02),
 * guaranteed to contain at least one lowercase, one uppercase, one digit,
 * and one symbol. The employee is forced to replace it on first login
 * (profiles.must_change_password), so this only needs to be "good enough
 * to not be guessable in the short window before that happens" rather
 * than a long-term credential.
 */
export function generateTemporaryPassword(): string {
  const required = [pick(LOWER), pick(UPPER), pick(DIGITS), pick(SYMBOLS)];
  const all = LOWER + UPPER + DIGITS + SYMBOLS;
  const rest = Array.from({ length: 8 }, () => pick(all));

  const chars = [...required, ...rest];
  // Fisher-Yates shuffle so the required characters aren't always in the
  // same first-four positions.
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}
