import { CreateOrganizationForm } from "@/components/super-admin/create-organization-form";

export default function NewOrganizationPage() {
  return (
    <div className="mx-auto max-w-lg space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">New organization</h1>
        <p className="text-sm text-muted">
          Creates the organization and its first Org Admin account.
        </p>
      </div>
      <CreateOrganizationForm />
    </div>
  );
}
