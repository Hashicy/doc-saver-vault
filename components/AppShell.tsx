"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { FolderKanban, Shield, LogOut, ShieldCheck } from "lucide-react";
import { signOut } from "@/lib/auth-client";
import type { AuthenticatedUser } from "@/lib/session";

export function AppShell({
  user,
  children,
}: {
  user: AuthenticatedUser;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();

  async function handleSignOut() {
    await signOut();
    router.push("/login");
    router.refresh();
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#fafaf9] text-zinc-900">
      <header className="sticky top-0 z-30 border-b border-zinc-200 bg-white/95 backdrop-blur-sm">
        <div className="max-w-7xl mx-auto px-6 h-15 flex items-center justify-between gap-4">
          <div className="flex items-center gap-8">
            <Link
              href="/cases"
              className="flex items-center gap-2.5 text-zinc-900 hover:opacity-80 transition-opacity"
            >
              <ShieldCheck className="w-5 h-5 text-[#679dcf]" />
              <span className="font-serif-heading text-lg font-medium tracking-tight">
                DocSaver Vault
              </span>
            </Link>

            <nav className="flex items-center gap-1">
              <Link
                href="/cases"
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm transition-colors ${
                  pathname.startsWith("/cases")
                    ? "bg-zinc-100 text-zinc-900 font-medium"
                    : "text-zinc-600 hover:text-zinc-900 hover:bg-zinc-50"
                }`}
              >
                <FolderKanban className="w-4 h-4 text-[#679dcf]" />
                Cases
              </Link>

              {user.role === "admin" && (
                <Link
                  href="/admin"
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm transition-colors ${
                    pathname.startsWith("/admin")
                      ? "bg-zinc-100 text-zinc-900 font-medium"
                      : "text-zinc-600 hover:text-zinc-900 hover:bg-zinc-50"
                  }`}
                >
                  <Shield className="w-4 h-4 text-[#679dcf]" />
                  Admin Control
                </Link>
              )}
            </nav>
          </div>

          <div className="flex items-center gap-4">
            <div className="hidden sm:flex flex-col items-end">
              <span className="text-sm font-medium text-zinc-800 leading-tight">
                {user.name}
              </span>
              <span className="text-xs text-[#9fa2a6] leading-tight">
                {user.role === "admin" ? "Administrator" : "Collaborator"} ·{" "}
                {user.email}
              </span>
            </div>

            <button
              onClick={handleSignOut}
              title="Sign Out"
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 hover:text-zinc-900 transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-6 py-8">
        {children}
      </main>
    </div>
  );
}
