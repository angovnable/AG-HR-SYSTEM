# Phase 22 — Organisation Branding: logo, brand colour, address line (FR-BRD-01 … 05)

## What changed
| FR | Delivered |
|---|---|
| BRD-01 | `organizations` gains `logo_path`, `brand_color` (#RRGGBB, NULL = default `#1F4E5F`) and `address_line` (≤ 200 chars — the recommended address/registration line for the payslip). |
| BRD-02 | Private bucket `organization-branding`, objects at `{org}/logo.png` / `{org}/logo.jpg`. PNG/JPEG only, 2 MB cap at the bucket; the server also reads the real file signature and checks 32–4000 px and a sane aspect ratio. A replacement overwrites the old file. |
| BRD-03 | **Settings → Branding**: upload / replace / remove logo, colour picker + hex field with a live WCAG contrast check (needs ≥ 4.5 : 1 — contrast is symmetric, so one ratio covers "white text on it" and "it on white"), address line, and a miniature payslip-header preview. |
| BRD-04 | RLS: members of the organisation can read their logo (the payslip generator runs as the employee); only that organisation's `org_admin` / `hr_admin` (or super admin) can write; nobody can touch another organisation's folder or row. Every change writes `audit_log` (`organization_branding_updated`, `organization_logo_changed`, `organization_logo_removed`; labels added to the audit page). |
| BRD-05 | No logo → the preview (and, in Phase 23, the payslip) shows the organisation name in the brand colour. Oversized / wrong-type / bad-dimension files are rejected with a specific message. |

## Design notes
- **Writes go through two SECURITY DEFINER functions** (`update_organization_branding`, `set_organization_logo`); `organizations` stays super-admin-write (0002). They validate, write and audit in one transaction. `set_organization_logo` also checks the file really exists in storage and that the path is exactly this organisation's `logo.png|jpg`; a table CHECK constraint backs that up.
- **Upload flow:** the browser uploads to `{org}/pending/{uuid}.{ext}` (a server action can't carry 2 MB under Next's default body limit), then `confirmOrganizationLogo()` validates the actual bytes and only then writes the final `logo.*`. A rejected file can never replace a good logo. Abandoned uploads (tab closed between the two steps) leave a small file in `{org}/pending/`.
- **Contrast is enforced in the server action, not SQL** (no second copy of the colour maths); the DB enforces the hex format. A direct RPC call with a pale colour would only be cosmetic.
- For Phase 23: `getOrganizationBranding()` (name, resolved colour, address, signed preview URL) and `downloadOrganizationLogo()` (bytes + type, null on any failure → name fallback) are in `src/lib/branding/queries.ts`.
- Using the colour/logo in the app header (optional in the guide) is not done.

## Deploy
1. Run `supabase/migrations/0024_organization_branding.sql` (after 0023). `database.types.ts` is already updated by hand; `npm run db:types` will regenerate it equivalently.
2. Tests: `psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/phase22_branding.test.sql` (rolled back); `npx vitest run`.

## Files
New: `0024_organization_branding.sql`, `phase22_branding.test.sql`, `src/lib/branding/{color,logo}.ts(+tests)`, `queries.ts`, `actions.ts`, `src/components/admin/branding-form.tsx`, `payslip-header-preview.tsx`.
Changed: Settings page, audit page labels, `database.types.ts`.
