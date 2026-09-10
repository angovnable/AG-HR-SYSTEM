import "server-only";

/**
 * FR-AUTH-02 requires the temporary password to be emailed to the new
 * employee automatically. Supabase's built-in auth email templates only
 * send links (invite/magic-link/reset), not arbitrary text like a raw
 * password — so actually emailing the password needs a transactional
 * email provider (Resend, Postmark, SES, etc.), which is a Setup Data /
 * dependency decision, not a code decision. See SRS Section 8.3.
 *
 * Until that provider is chosen and its API key added to the environment,
 * this function only logs — the temp password is also returned to the
 * Admin UI directly (see createEmployee in actions.ts) so the flow is
 * fully usable in the meantime. Swap this implementation once a provider
 * is picked; nothing else in the app needs to change.
 */
export async function sendTemporaryPasswordEmail(params: {
  to: string;
  fullName: string;
  temporaryPassword: string;
}): Promise<{ sent: boolean }> {
  console.log(
    `[stub email] Would send temporary password to ${params.to} (${params.fullName}). ` +
      `No email provider configured yet — see this file's comment.`,
  );
  return { sent: false };
}
