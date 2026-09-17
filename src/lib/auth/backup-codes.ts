/**
 * Groups a plaintext recovery code into blocks of 4 for readability —
 * the same grouping shown in the official example in the
 * `recoveryCodes.generate()` docs. The server stores/compares codes in
 * canonical form (lowercase, no separators) and ignores case, whitespace,
 * and `-` separators on verify, so this is purely a display concern.
 */
export function formatBackupCode(code: string): string {
  return code.match(/.{1,4}/g)?.join("-") ?? code;
}
