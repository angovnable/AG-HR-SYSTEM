/**
 * One-time bootstrap: creates the internal "AG Tech Hub" organization and
 * the first Super Admin account.
 *
 * Why this has to be a script, not an in-app flow: is_super_admin() (and
 * every RLS policy that depends on it) checks the profiles table — so
 * before any Super Admin profile exists, nothing in the app is allowed to
 * grant that role to anyone, including itself. This script uses the
 * service-role key to make the one exception, exactly once, outside RLS
 * entirely. Run it, then never again — every Organization and Org Admin
 * after this one goes through the normal /super-admin UI (FR-AUTH-08).
 *
 * Usage:
 *   npm run bootstrap:super-admin -- --name "Jane Doe" --username jane --email jane@agtechhub.example
 *
 * Requires .env.local to have NEXT_PUBLIC_SUPABASE_URL and
 * SUPABASE_SERVICE_ROLE_KEY already set to a real (not placeholder)
 * Supabase project with migrations 0001 and 0002 applied.
 */
import "dotenv/config";
import { createClient } from "@supabase/supabase-js";
import { randomInt } from "node:crypto";

function generatePassword(): string {
  const chars =
    "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789!@#$%?";
  return Array.from({ length: 16 }, () => chars[randomInt(chars.length)]).join(
    "",
  );
}

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx !== -1 ? process.argv[idx + 1] : undefined;
}

async function main() {
  const name = getArg("--name");
  const username = getArg("--username");
  const email = getArg("--email");

  if (!name || !username || !email) {
    console.error(
      'Usage: npm run bootstrap:super-admin -- --name "Jane Doe" --username jane --email jane@agtechhub.example',
    );
    process.exit(1);
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    console.error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local",
    );
    process.exit(1);
  }

  const admin = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: existing } = await admin
    .from("profiles")
    .select("id")
    .eq("role", "super_admin")
    .limit(1);
  if (existing && existing.length > 0) {
    console.error(
      "A Super Admin already exists. This script is for first-time bootstrap only.",
    );
    process.exit(1);
  }

  const { data: org, error: orgError } = await admin
    .from("organizations")
    .insert({ name: "AG Tech Hub" })
    .select()
    .single();
  if (orgError || !org) {
    console.error("Failed to create the AG Tech Hub organization:", orgError?.message);
    process.exit(1);
  }

  const password = generatePassword();
  const { data: created, error: userError } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (userError || !created.user) {
    console.error("Failed to create the auth user:", userError?.message);
    process.exit(1);
  }

  const { error: profileError } = await admin.from("profiles").insert({
    id: created.user.id,
    organization_id: org.id,
    role: "super_admin",
    full_name: name,
    username,
    email,
  });
  if (profileError) {
    console.error("Failed to create the profile row:", profileError.message);
    process.exit(1);
  }

  console.log("\nSuper Admin created.");
  console.log(`  Email:    ${email}`);
  console.log(`  Password: ${password}`);
  console.log(
    "\nSign in at /login with these credentials — you'll be required to change the password immediately.\n",
  );
}

main();
