import { WorkLocationForm } from "@/components/admin/work-location-form";

export default function NewLocationPage() {
  return (
    <div className="mx-auto max-w-lg space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Add work location</h1>
        <p className="text-sm text-muted">
          Employees assigned here can only clock in within the radius.
        </p>
      </div>
      <WorkLocationForm />
    </div>
  );
}
