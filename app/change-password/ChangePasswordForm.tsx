"use client";

import { useActionState } from "react";
import { completeForcedPasswordChange } from "./actions";

export function ChangePasswordForm() {
  const [state, action, pending] = useActionState(
    completeForcedPasswordChange,
    null
  );

  return (
    <form action={action} className="mt-6 space-y-4">
      <div>
        <label
          htmlFor="currentPassword"
          className="block text-xs font-medium uppercase tracking-wide text-zinc-600 mb-1.5"
        >
          Temporary Password
        </label>
        <input
          id="currentPassword"
          name="currentPassword"
          type="password"
          required
          className="w-full rounded-lg border border-zinc-200 bg-[#fafaf9] px-3.5 py-2.5 text-sm text-zinc-900 focus:border-[#679dcf] focus:bg-white focus:outline-none"
        />
      </div>

      <div>
        <label
          htmlFor="newPassword"
          className="block text-xs font-medium uppercase tracking-wide text-zinc-600 mb-1.5"
        >
          New Password (min 8 chars)
        </label>
        <input
          id="newPassword"
          name="newPassword"
          type="password"
          minLength={8}
          required
          className="w-full rounded-lg border border-zinc-200 bg-[#fafaf9] px-3.5 py-2.5 text-sm text-zinc-900 focus:border-[#679dcf] focus:bg-white focus:outline-none"
        />
      </div>

      <div>
        <label
          htmlFor="confirmPassword"
          className="block text-xs font-medium uppercase tracking-wide text-zinc-600 mb-1.5"
        >
          Confirm New Password
        </label>
        <input
          id="confirmPassword"
          name="confirmPassword"
          type="password"
          minLength={8}
          required
          className="w-full rounded-lg border border-zinc-200 bg-[#fafaf9] px-3.5 py-2.5 text-sm text-zinc-900 focus:border-[#679dcf] focus:bg-white focus:outline-none"
        />
      </div>

      {state?.error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
          {state.error}
        </div>
      )}

      <button
        type="submit"
        disabled={pending}
        className="w-full rounded-lg bg-zinc-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-zinc-800 disabled:opacity-50 transition-colors cursor-pointer"
      >
        {pending ? "Updating Password..." : "Save Password & Continue"}
      </button>
    </form>
  );
}
