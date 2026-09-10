import { ChangePasswordForm } from "@/components/auth/change-password-form";

export default function ChangePasswordPage() {
  return (
    <div className="flex flex-1 items-center justify-center px-4">
      <div className="w-full max-w-sm space-y-6">
        <div className="text-center">
          <h1 className="text-xl font-semibold text-primary">
            Set a new password
          </h1>
          <p className="mt-1 text-sm text-muted">
            For your security, you must set a new password before continuing.
          </p>
        </div>
        <ChangePasswordForm />
      </div>
    </div>
  );
}
