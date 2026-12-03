"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  Search,
  Folder,
  ArrowUpRight,
  Tag,
  HardDrive,
  FileText,
  Plus,
} from "lucide-react";
import { formatBytes, formatDate } from "@/lib/format";

export interface CaseSummary {
  id: string;
  caseNumber: string;
  title: string;
  description: string | null;
  category: string;
  status: "ACTIVE" | "CLOSED" | "ARCHIVED";
  tags: string[];
  totalSizeBytes: string;
  updatedAt: string;
  lastSyncedAt: string | null;
  fileCount: number;
  folderCount: number;
  permissionLabel: string;
}

const STATUS_BADGE: Record<CaseSummary["status"], string> = {
  ACTIVE: "bg-[#679dcf]/12 text-[#3b74a8] border-[#679dcf]/30",
  CLOSED: "bg-zinc-100 text-zinc-700 border-zinc-200",
  ARCHIVED: "bg-zinc-50 text-[#9fa2a6] border-zinc-200",
};

export function CasesDirectory({
  cases,
  isAdmin,
}: {
  cases: CaseSummary[];
  isAdmin: boolean;
}) {
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [categoryFilter, setCategoryFilter] = useState<string>("ALL");

  const categories = useMemo(() => {
    const set = new Set(cases.map((c) => c.category));
    return ["ALL", ...Array.from(set).sort()];
  }, [cases]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return cases.filter((c) => {
      if (statusFilter !== "ALL" && c.status !== statusFilter) return false;
      if (categoryFilter !== "ALL" && c.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        c.caseNumber.toLowerCase().includes(q) ||
        c.title.toLowerCase().includes(q) ||
        c.category.toLowerCase().includes(q) ||
        c.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [cases, query, statusFilter, categoryFilter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-zinc-200 pb-6">
        <div>
          <p className="text-xs uppercase tracking-widest text-[#9fa2a6] mb-1">
            Private Case Repository
          </p>
          <h1 className="font-serif-heading text-3xl font-medium tracking-tight text-zinc-900">
            Case Directory
          </h1>
        </div>

        {isAdmin && (
          <Link
            href="/admin?tab=cases"
            className="inline-flex items-center gap-2 rounded-lg bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-800 transition-colors self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" />
            Create New Case
          </Link>
        )}
      </div>

      {/* Search & Filters */}
      <div className="flex flex-col md:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#9fa2a6] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by case number, title, category, or tag..."
            className="w-full rounded-lg border border-zinc-200 bg-white pl-10 pr-4 py-2 text-sm text-zinc-900 placeholder:text-[#9fa2a6] focus:border-[#679dcf] focus:outline-none"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-zinc-200 bg-white px-3.5 py-2 text-sm text-zinc-700 focus:border-[#679dcf] focus:outline-none"
        >
          <option value="ALL">All Statuses</option>
          <option value="ACTIVE">Active</option>
          <option value="CLOSED">Closed</option>
          <option value="ARCHIVED">Archived</option>
        </select>

        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="rounded-lg border border-zinc-200 bg-white px-3.5 py-2 text-sm text-zinc-700 focus:border-[#679dcf] focus:outline-none"
        >
          {categories.map((cat) => (
            <option key={cat} value={cat}>
              {cat === "ALL" ? "All Categories" : cat}
            </option>
          ))}
        </select>
      </div>

      {/* Cases Table */}
      {filtered.length === 0 ? (
        <div className="bg-white border border-zinc-200 rounded-xl p-12 text-center">
          <Folder className="w-8 h-8 text-[#9fa2a6] mx-auto mb-3" />
          <p className="text-sm font-medium text-zinc-800">
            {cases.length === 0
              ? "No cases have been assigned to your account yet."
              : "No cases match your current search or filters."}
          </p>
          <p className="mt-1 text-xs text-[#9fa2a6]">
            {cases.length === 0
              ? "Contact your vault administrator to grant access to a case."
              : "Try clearing the search query or selecting a different status."}
          </p>
        </div>
      ) : (
        <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-zinc-200 bg-[#fafaf9] text-[11px] uppercase tracking-wider text-[#9fa2a6]">
                  <th className="py-3 px-4 font-medium">Case ID</th>
                  <th className="py-3 px-4 font-medium">Title &amp; Tags</th>
                  <th className="py-3 px-4 font-medium">Category</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium">Contents</th>
                  <th className="py-3 px-4 font-medium">Total Size</th>
                  <th className="py-3 px-4 font-medium">Last Updated</th>
                  <th className="py-3 px-4 font-medium text-right">Access</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 text-sm">
                {filtered.map((c) => (
                  <tr
                    key={c.id}
                    className="hover:bg-zinc-50/80 transition-colors group"
                  >
                    <td className="py-3.5 px-4 font-mono text-xs text-zinc-600 whitespace-nowrap">
                      <Link
                        href={`/cases/${c.id}`}
                        className="hover:text-[#679dcf] font-medium"
                      >
                        {c.caseNumber}
                      </Link>
                    </td>
                    <td className="py-3.5 px-4 min-w-[240px]">
                      <Link
                        href={`/cases/${c.id}`}
                        className="font-medium text-zinc-900 group-hover:text-[#3b74a8] inline-flex items-center gap-1"
                      >
                        {c.title}
                        <ArrowUpRight className="w-3.5 h-3.5 opacity-0 group-hover:opacity-100 transition-opacity text-[#679dcf]" />
                      </Link>
                      {c.tags.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 mt-1.5">
                          {c.tags.map((tag) => (
                            <span
                              key={tag}
                              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] bg-zinc-100 text-zinc-600"
                            >
                              <Tag className="w-2.5 h-2.5 text-[#9fa2a6]" />
                              {tag}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-zinc-600 whitespace-nowrap">
                      {c.category}
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${STATUS_BADGE[c.status]}`}
                      >
                        {c.status}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-xs text-zinc-600 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1">
                        <FileText className="w-3.5 h-3.5 text-[#9fa2a6]" />
                        {c.fileCount} files · {c.folderCount} folders
                      </span>
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs text-zinc-700 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1">
                        <HardDrive className="w-3.5 h-3.5 text-[#9fa2a6]" />
                        {formatBytes(c.totalSizeBytes)}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-xs text-[#9fa2a6] whitespace-nowrap">
                      {formatDate(c.updatedAt)}
                    </td>
                    <td className="py-3.5 px-4 text-right whitespace-nowrap">
                      <span className="text-xs text-zinc-500">
                        {c.permissionLabel}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
