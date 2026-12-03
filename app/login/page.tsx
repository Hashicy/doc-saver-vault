"use client";

import { useState, useEffect, FormEvent } from "react";
import { Lock, ArrowRight, ShieldCheck } from "lucide-react";
import { signIn } from "@/lib/auth-client";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setLoading(false);
    const onPageShow = () => setLoading(false);
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const res = await signIn.email({
        email: email.trim().toLowerCase(),
        password,
      });

      if (res.error) {
        setError(res.error.message || "Invalid credentials or disabled account.");
        setLoading(false);
        return;
      }

      window.location.assign("/cases");
    } catch {
      setError("Unable to sign in. Please verify your credentials.");
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center bg-[#fafaf9] px-4 py-12">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <div className="inline-flex items-center justify-center w-11 h-11 rounded-lg border border-zinc-200 bg-white mb-4">
            <ShieldCheck className="w-5 h-5 text-[#679dcf]" />
          </div>
          <h1 className="font-serif-heading text-3xl font-medium tracking-tight text-zinc-900">
            DocSaver Vault
          </h1>
          <p className="mt-2 text-sm text-[#9fa2a6]">
            Private Case File Archive &amp; Document Repository
          </p>
        </div>

        <div className="bg-white border border-zinc-200 rounded-xl p-8">
          <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-[#9fa2a6] mb-6">
            <Lock className="w-3.5 h-3.5" />
            <span>Invite-Only Access</span>
          </div>

          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label
                htmlFor="email"
                className="block text-xs font-medium uppercase tracking-wide text-zinc-600 mb-1.5"
              >
                Email Address
              </label>
              <input
                id="email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="counsel@firm.com"
                className="w-full rounded-lg border border-zinc-200 bg-[#fafaf9] px-3.5 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-[#679dcf] focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="password"
                className="block text-xs font-medium uppercase tracking-wide text-zinc-600 mb-1.5"
              >
                Password
              </label>
              <input
                id="password"
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
                className="w-full rounded-lg border border-zinc-200 bg-[#fafaf9] px-3.5 py-2.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-[#679dcf] focus:bg-white focus:outline-none"
              />
            </div>

            {error && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-zinc-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-zinc-800 disabled:opacity-50 transition-colors cursor-pointer"
            >
              {loading ? "Verifying..." : "Sign In to Vault"}
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          <p className="mt-6 pt-5 border-t border-zinc-100 text-xs text-[#9fa2a6] text-center">
            Public registration is disabled. Contact the vault administrator to
            request credentials.
          </p>
        </div>
      </div>
    </main>
  );
}
