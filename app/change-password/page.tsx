import { redirect } from "next/navigation";
import { requireSession } from "@/lib/session";
import { ChangePasswordForm } from "./ChangePasswordForm";

export const instant = false;

export default async function ChangePasswordPage() {
  const ctx = await requireSession({ allowPasswordChange: true });

  if (!ctx.user.mustChangePassword) {
    redirect(ctx.user.role === "admin" ? "/admin" : "/cases");
  }

  return (
    <main className="min-h-screen flex items-center justify-center bg-[#fafaf9] px-4 py-12">
      <div className="w-full max-w-md bg-white border border-zinc-200 rounded-xl p-8">
        <p className="text-xs uppercase tracking-wider text-[#679dcf] font-medium mb-2">
          First-Time Security Setup
        </p>
        <h1 className="font-serif-heading text-2xl font-medium text-zinc-900">
          Set Your Personal Password
        </h1>
        <p className="mt-2 text-sm text-[#9fa2a6]">
          Signed in as <span className="text-zinc-700">{ctx.user.email}</span>.
          Replace your temporary password before accessing case files.
        </p>

        <ChangePasswordForm />
      </div>
    </main>
  );
}
