# Change batch 4 — messaging fixes, password reset, salary privacy, logout warning, iOS, theme colours

Apply in this order: copy the files over the project, run the two migrations
(`supabase/migrations/0034_*.sql` then `0035_*.sql`) against Supabase, deploy.

| # | Request | Where |
|---|---------|-------|
| 1 | Broadcast "violates row-level security" | 0034 `create_channel()`; `src/lib/messaging/actions.ts` |
| 2 | Delete for everyone | 0034 `delete_message_for_everyone()`, `deleted_messages`; `message-thread.tsx`, `messaging/actions.ts` |
| 3 | Admin password reset | `resetEmployeePassword` in `lib/auth/actions.ts`, `password-reset-rules.ts`, `reset-password-card.tsx` |
| 4 | Hide / reveal salary | `employee/salary-visibility.tsx`, `this-month-card.tsx`, `payslip-view.tsx`, `employee-shell.tsx` |
| 5 | iOS | `app/layout.tsx` (viewport-fit, apple web app), `globals.css`, shells (`dvh`, safe-area insets) |
| 6 | Logout warning | `components/auth/logout-button.tsx` |
| 7 | Theme colours | 0035, `lib/branding/theme.ts`, `components/theme/theme-style.tsx`, `theme-colors-form.tsx`, layouts, `globals.css`, `button.tsx` |

## Root cause of #1
`createChannel()` did `insert ... returning id`. RETURNING is also checked against the SELECT
policy, whose STABLE helper `can_access_conversation()` cannot see the row being inserted, so
Postgres reports "new row violates row-level security policy". Reproduced on a scratch database
built from migrations 0001–0033; the same insert without RETURNING succeeds. Not drift.

## Decisions to confirm with the client
- Delete for everyone: sender only, no time limit; admins keep an evidence copy (`deleted_messages`).
- Password reset: new password shown once to the admin (no email provider connected yet).
  HR admin → employees; org admin → employees + HR admins; super admin → anyone.
- Theme: secondary default is a light tint, so default secondary buttons are now lightly tinted
  instead of white. Per-tenant theming is outside SRS §8.5 — treat as a Change Request.
