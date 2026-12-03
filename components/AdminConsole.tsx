"use client";

import { useState, useMemo, useRef, useCallback, DragEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  UserPlus,
  KeyRound,
  Copy,
  Check,
  ShieldAlert,
  UserCheck,
  UserX,
  LogOut,
  FolderPlus,
  RefreshCw,
  SlidersHorizontal,
  X,
  FolderUp,
  FolderSearch,
  Trash2,
} from "lucide-react";
import { formatBytes, formatDateTime } from "@/lib/format";
import {
  UploadManagerDrawer,
  UploadTask,
} from "@/components/UploadManagerDrawer";
import {
  extractDroppedItems,
  ensureFolderPathInCase,
  expandFilesAndZips,
  DesktopFileWithPath,
} from "@/lib/desktop-folder-upload";
import {
  createUserAction,
  updateUserAccessAction,
  resetUserPasswordAction,
  toggleUserStatusAction,
  revokeUserSessionsAction,
  deleteUserAction,
  createCaseAction,
  updateCaseStatusAction,
  deleteCaseAction,
  AccessGrantInput,
} from "@/app/admin/actions";

export interface AdminUserRow {
  id: string;
  name: string;
  email: string;
  role: string;
  isActive: boolean;
  mustChangePassword: boolean;
  activeSessions: number;
  createdAt: string;
  grants: {
    id: string;
    caseId: string;
    caseLabel: string;
    folderId: string | null;
    folderName: string | null;
    permission: "VIEWER" | "EDITOR";
  }[];
}

export interface AdminCaseOption {
  id: string;
  caseNumber: string;
  title: string;
  category: string;
  status: "ACTIVE" | "CLOSED" | "ARCHIVED";
  totalSizeBytes: string;
  fileCount: number;
  lastSyncedAt: string | null;
  folders: { id: string; name: string; parentId: string | null }[];
}

export interface AdminAuditRow {
  id: string;
  userEmail: string;
  action: string;
  caseId: string | null;
  caseNumber: string | null;
  targetName: string | null;
  ipAddress: string | null;
  createdAt: string;
}

function generateStrongPassword(length = 16): string {
  const chars =
    "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*";
  const array = new Uint32Array(length);
  crypto.getRandomValues(array);
  return Array.from(array, (n) => chars[n % chars.length]).join("");
}

export function AdminConsole({
  currentAdminId,
  initialTab,
  users,
  cases,
  auditLogs,
}: {
  currentAdminId: string;
  initialTab: "users" | "cases" | "audit";
  users: AdminUserRow[];
  cases: AdminCaseOption[];
  auditLogs: AdminAuditRow[];
}) {
  const router = useRouter();
  const [tab, setTab] = useState<"users" | "cases" | "audit">(initialTab);
  const [statusBanner, setStatusBanner] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  // Create User form state
  const [newName, setNewName] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newTempPassword, setNewTempPassword] = useState(() =>
    generateStrongPassword()
  );
  const [newRole, setNewRole] = useState<"user" | "admin">("user");
  const [newGrants, setNewGrants] = useState<AccessGrantInput[]>([]);
  const [copiedNewCreds, setCopiedNewCreds] = useState(false);
  const [creatingUser, setCreatingUser] = useState(false);
  const [lastCreatedCreds, setLastCreatedCreds] = useState<{
    email: string;
    password: string;
  } | null>(null);
  const [copiedLastCreds, setCopiedLastCreds] = useState(false);

  // Edit Access modal state
  const [editingAccessUser, setEditingAccessUser] =
    useState<AdminUserRow | null>(null);
  const [editGrants, setEditGrants] = useState<AccessGrantInput[]>([]);

  // Reset Password modal state
  const [resettingUser, setResettingUser] = useState<AdminUserRow | null>(null);
  const [resetTempPass, setResetTempPass] = useState("");
  const [copiedResetCreds, setCopiedResetCreds] = useState(false);

  // Delete User modal state
  const [deletingUser, setDeletingUser] = useState<AdminUserRow | null>(null);
  const [deletingUserBusy, setDeletingUserBusy] = useState(false);

  // Create Case form state
  const [caseNumber, setCaseNumber] = useState("");
  const [caseTitle, setCaseTitle] = useState("");
  const [caseCategory, setCaseCategory] = useState("Litigation");
  const [caseStatus, setCaseStatus] = useState<"ACTIVE" | "CLOSED" | "ARCHIVED">(
    "ACTIVE"
  );
  const [caseTags, setCaseTags] = useState("");
  const [caseDesc, setCaseDesc] = useState("");
  const [existingDriveFolderId, setExistingDriveFolderId] = useState("");
  const [creatingCase, setCreatingCase] = useState(false);
  const [syncingCaseId, setSyncingCaseId] = useState<string | null>(null);
  const [deletingCase, setDeletingCase] = useState<AdminCaseOption | null>(
    null
  );
  const [deletingCaseBusy, setDeletingCaseBusy] = useState(false);
  const [scanningVault, setScanningVault] = useState(false);
  const [importingDesktop, setImportingDesktop] = useState(false);
  const [desktopDragging, setDesktopDragging] = useState(false);
  const [bulkUploadTasks, setBulkUploadTasks] = useState<UploadTask[]>([]);
  const desktopFolderInputRef = useRef<HTMLInputElement | null>(null);

  // Audit Log filters
  const [auditUserFilter, setAuditUserFilter] = useState("");
  const [auditActionFilter, setAuditActionFilter] = useState("ALL");
  const [auditCaseFilter, setAuditCaseFilter] = useState("ALL");

  const filteredLogs = useMemo(() => {
    const uq = auditUserFilter.trim().toLowerCase();
    return auditLogs.filter((l) => {
      if (auditActionFilter !== "ALL" && l.action !== auditActionFilter) {
        return false;
      }
      if (auditCaseFilter !== "ALL" && l.caseId !== auditCaseFilter) {
        return false;
      }
      if (uq && !l.userEmail.toLowerCase().includes(uq)) {
        return false;
      }
      return true;
    });
  }, [auditLogs, auditUserFilter, auditActionFilter, auditCaseFilter]);

  function copyCredentials(email: string, password: string, isNew: boolean) {
    const origin =
      typeof window !== "undefined" ? window.location.origin : "";
    const text = `DocSaver Vault Login\nURL: ${origin}/login\nEmail: ${email}\nTemporary Password: ${password}\n(You will be prompted to set a personal password on first sign-in.)`;
    navigator.clipboard.writeText(text);
    if (isNew) {
      setCopiedNewCreds(true);
      setTimeout(() => setCopiedNewCreds(false), 2000);
    } else {
      setCopiedResetCreds(true);
      setTimeout(() => setCopiedResetCreds(false), 2000);
    }
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setCreatingUser(true);
    setStatusBanner(null);

    const createdEmail = newEmail.trim().toLowerCase();
    const createdPassword = newTempPassword;

    const res = await createUserAction({
      name: newName,
      email: createdEmail,
      temporaryPassword: createdPassword,
      role: newRole,
      grants: newGrants,
    });

    setCreatingUser(false);
    if (!res.ok) {
      setStatusBanner({
        type: "error",
        text: res.error || "Failed to create user.",
      });
      return;
    }

    setLastCreatedCreds({ email: createdEmail, password: createdPassword });
    setCopiedLastCreds(false);
    setStatusBanner({
      type: "success",
      text: `Created account for ${createdEmail}. Use the Copy Credentials button below.`,
    });
    setNewName("");
    setNewEmail("");
    setNewTempPassword(generateStrongPassword());
    setNewGrants([]);
    router.refresh();
  }

  async function handleSaveAccess() {
    if (!editingAccessUser) return;
    const res = await updateUserAccessAction({
      userId: editingAccessUser.id,
      grants: editGrants,
    });
    if (!res.ok) {
      setStatusBanner({
        type: "error",
        text: res.error || "Failed to update permissions.",
      });
      return;
    }
    setEditingAccessUser(null);
    setStatusBanner({
      type: "success",
      text: `Updated case access for ${editingAccessUser.email}.`,
    });
    router.refresh();
  }

  async function handleResetPassword() {
    if (!resettingUser) return;
    const targetEmail = resettingUser.email;
    const tempPass = resetTempPass;
    const res = await resetUserPasswordAction({
      userId: resettingUser.id,
      newTemporaryPassword: tempPass,
    });
    if (!res.ok) {
      setStatusBanner({
        type: "error",
        text: res.error || "Failed to reset password.",
      });
      return;
    }
    setResettingUser(null);
    setLastCreatedCreds({ email: targetEmail, password: tempPass });
    setCopiedLastCreds(false);
    setStatusBanner({
      type: "success",
      text: `Password reset for ${targetEmail}. All active sessions revoked.`,
    });
    router.refresh();
  }

  async function handleToggleStatus(user: AdminUserRow) {
    const res = await toggleUserStatusAction({
      userId: user.id,
      isActive: !user.isActive,
    });
    if (!res.ok) {
      setStatusBanner({
        type: "error",
        text: res.error || "Failed to update account status.",
      });
      return;
    }
    setStatusBanner({
      type: "success",
      text: `${user.email} is now ${!user.isActive ? "Active" : "Disabled"}.`,
    });
    router.refresh();
  }

  async function handleRevokeSessions(user: AdminUserRow) {
    const res = await revokeUserSessionsAction(user.id);
    if (!res.ok) {
      setStatusBanner({
        type: "error",
        text: res.error || "Failed to revoke sessions.",
      });
      return;
    }
    setStatusBanner({
      type: "success",
      text: `Revoked ${res.revokedCount ?? 0} active session(s) for ${user.email}.`,
    });
    router.refresh();
  }

  async function handleDeleteUser() {
    if (!deletingUser) return;
    setDeletingUserBusy(true);
    const res = await deleteUserAction(deletingUser.id);
    setDeletingUserBusy(false);
    if (!res.ok) {
      setStatusBanner({
        type: "error",
        text: res.error || "Failed to delete account.",
      });
      return;
    }
    const deletedEmail = deletingUser.email;
    setDeletingUser(null);
    setStatusBanner({
      type: "success",
      text: `Deleted account ${deletedEmail} and revoked all access.`,
    });
    router.refresh();
  }

  async function handleCreateCase(e: React.FormEvent) {
    e.preventDefault();
    setCreatingCase(true);
    setStatusBanner(null);

    const tags = caseTags
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);

    const res = await createCaseAction({
      caseNumber,
      title: caseTitle,
      description: caseDesc,
      category: caseCategory,
      status: caseStatus,
      tags,
      existingDriveFolderId: existingDriveFolderId || undefined,
    });

    setCreatingCase(false);
    if (!res.ok) {
      setStatusBanner({
        type: "error",
        text: res.error || "Failed to create case.",
      });
      return;
    }

    setStatusBanner({
      type: "success",
      text: `Case ${caseNumber} created and linked to Google Drive.`,
    });
    setCaseNumber("");
    setCaseTitle("");
    setCaseTags("");
    setCaseDesc("");
    setExistingDriveFolderId("");
    router.refresh();
  }

  async function handleSyncCase(caseId: string) {
    setSyncingCaseId(caseId);
    setStatusBanner(null);
    try {
      const res = await fetch(`/api/cases/${caseId}/sync`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Sync failed.");
      setStatusBanner({
        type: "success",
        text: `Synced ${data.foldersSynced} folders and ${data.filesSynced} files from Google Drive.`,
      });
      router.refresh();
    } catch (err) {
      setStatusBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Sync failed.",
      });
    } finally {
      setSyncingCaseId(null);
    }
  }

  async function handleCaseStatusChange(
    caseId: string,
    status: "ACTIVE" | "CLOSED" | "ARCHIVED"
  ) {
    setStatusBanner(null);
    const res = await updateCaseStatusAction({ caseId, status });
    if (!res.ok) {
      setStatusBanner({
        type: "error",
        text: res.error || "Failed to update case status.",
      });
      return;
    }
    setStatusBanner({
      type: "success",
      text: `Updated case status to ${status}.`,
    });
    router.refresh();
  }

  async function handleDeleteCase() {
    if (!deletingCase) return;
    setDeletingCaseBusy(true);
    const res = await deleteCaseAction(deletingCase.id);
    setDeletingCaseBusy(false);
    if (!res.ok) {
      setStatusBanner({
        type: "error",
        text: res.error || "Failed to delete case.",
      });
      return;
    }
    const label = `${deletingCase.caseNumber} — ${deletingCase.title}`;
    setDeletingCase(null);
    setStatusBanner({
      type: "success",
      text: `Deleted case ${label} and moved its Drive folder to Trash.`,
    });
    router.refresh();
  }

  async function handleScanVaultRoot() {
    setScanningVault(true);
    setStatusBanner(null);
    try {
      const res = await fetch("/api/admin/vault/scan", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Vault scan failed.");
      setStatusBanner({
        type: "success",
        text: `Vault scan complete: imported ${data.importedCases} new case(s), synced ${data.syncedCases} case(s) (${data.totalFolders} folders, ${data.totalFiles} files).`,
      });
      router.refresh();
    } catch (err) {
      setStatusBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Vault scan failed.",
      });
    } finally {
      setScanningVault(false);
    }
  }

  const handleBulkDesktopImport = useCallback(
    async (items: DesktopFileWithPath[]) => {
      const valid = items.filter((i) => i.file.name !== ".DS_Store");
      if (valid.length === 0) return;

      setImportingDesktop(true);
      setStatusBanner(null);

      try {
        // Group paths; if all files share one outer wrapper folder (e.g. "AllCases/..."), strip it
        const splitPaths = valid.map((i) => ({
          file: i.file,
          parts: i.relativePath.split("/").filter(Boolean),
        }));

        const firstSegments = new Set(
          splitPaths.map((p) => (p.parts.length > 1 ? p.parts[0] : ""))
        );
        const hasSingleWrapper =
          firstSegments.size === 1 &&
          !firstSegments.has("") &&
          splitPaths.every((p) => p.parts.length >= 3);

        const normalized = splitPaths.map((p) => ({
          file: p.file,
          parts: hasSingleWrapper ? p.parts.slice(1) : p.parts,
        }));

        // Group by top-level case folder name
        const byCaseFolder = new Map<
          string,
          { file: File; subDirs: string[] }[]
        >();
        for (const entry of normalized) {
          if (entry.parts.length < 2) continue; // skip loose root files without a case folder
          const caseFolderName = entry.parts[0];
          const subDirs = entry.parts.slice(1, -1);
          const list = byCaseFolder.get(caseFolderName) ?? [];
          list.push({ file: entry.file, subDirs });
          byCaseFolder.set(caseFolderName, list);
        }

        if (byCaseFolder.size === 0) {
          setStatusBanner({
            type: "error",
            text: "Select or drop a folder containing one or more case subfolders.",
          });
          setImportingDesktop(false);
          return;
        }

        const folderCache = new Map<string, string>();
        const queuedTasks: UploadTask[] = [];
        let createdCasesCount = 0;

        for (const [folderName, entries] of byCaseFolder.entries()) {
          const dashMatch = folderName.match(
            /^([A-Za-z0-9_-]{3,24})\s*[-–—:]\s*(.+)$/
          );
          const derivedNumber = dashMatch
            ? dashMatch[1].toUpperCase()
            : `CASE-${folderName
                .replace(/[^A-Za-z0-9]/g, "")
                .slice(0, 8)
                .toUpperCase() || Date.now().toString().slice(-6)}`;
          const derivedTitle = dashMatch ? dashMatch[2].trim() : folderName;

          let existing = cases.find(
            (c) =>
              c.caseNumber.toLowerCase() === derivedNumber.toLowerCase() ||
              c.title.toLowerCase() === derivedTitle.toLowerCase()
          );

          let targetCaseId = existing?.id;
          const existingFolders = existing
            ? existing.folders.map((f) => ({ ...f }))
            : [];

          if (!targetCaseId) {
            const created = await createCaseAction({
              caseNumber: derivedNumber,
              title: derivedTitle,
              description: "Imported from Desktop folder",
              category: "General",
              status: "ACTIVE",
              tags: [],
            });
            if (!created.ok || !created.caseId) {
              throw new Error(
                created.error || `Failed to create case "${folderName}".`
              );
            }
            targetCaseId = created.caseId;
            createdCasesCount++;
          }

          for (const item of entries) {
            let targetFolderId: string | null = null;
            if (item.subDirs.length > 0) {
              targetFolderId = await ensureFolderPathInCase({
                caseId: targetCaseId,
                baseFolderId: null,
                segments: item.subDirs,
                existingFolders,
                folderCache,
              });
            }

            queuedTasks.push({
              id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
              file: item.file,
              caseId: targetCaseId,
              folderId: targetFolderId,
              status: "queued",
              uploadedBytes: 0,
              totalBytes: item.file.size,
              speedBytesPerSec: 0,
            });
          }
        }

        setBulkUploadTasks((prev) => [...prev, ...queuedTasks]);
        setStatusBanner({
          type: "success",
          text: `Prepared ${createdCasesCount} new case(s) and queued ${queuedTasks.length} file(s) for upload.`,
        });
        router.refresh();
      } catch (err) {
        setStatusBanner({
          type: "error",
          text:
            err instanceof Error
              ? err.message
              : "Failed to import Desktop cases folder.",
        });
      } finally {
        setImportingDesktop(false);
      }
    },
    [cases, router]
  );

  async function handleDesktopDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDesktopDragging(false);
    const items = await extractDroppedItems(e.dataTransfer);
    await handleBulkDesktopImport(items);
  }

  return (
    <div className="space-y-6">
      <div className="border-b border-zinc-200 pb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-widest text-[#679dcf] font-medium mb-1">
            Administrator Control Center
          </p>
          <h1 className="font-serif-heading text-3xl font-medium tracking-tight text-zinc-900">
            Vault Governance &amp; Access
          </h1>
        </div>

        <div className="inline-flex rounded-lg border border-zinc-200 bg-white p-1 self-start">
          {(
            [
              { id: "users", label: "Users & Access" },
              { id: "cases", label: "Cases & Vault" },
              { id: "audit", label: "Global Audit Log" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                tab === item.id
                  ? "bg-zinc-900 text-white"
                  : "text-zinc-600 hover:text-zinc-900"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {statusBanner && (
        <div
          className={`rounded-lg border px-4 py-3 text-xs flex items-center justify-between ${
            statusBanner.type === "error"
              ? "border-red-200 bg-red-50 text-red-700"
              : "border-[#679dcf]/40 bg-[#679dcf]/10 text-zinc-800"
          }`}
        >
          <span>{statusBanner.text}</span>
          <button
            onClick={() => setStatusBanner(null)}
            className="text-zinc-500 hover:text-zinc-900 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {lastCreatedCreds && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-zinc-800 space-y-0.5">
            <p className="font-medium text-emerald-900">
              Saved Credentials Ready to Share
            </p>
            <p className="font-mono">
              Email: {lastCreatedCreds.email} · Temp Password:{" "}
              {lastCreatedCreds.password}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                const origin =
                  typeof window !== "undefined" ? window.location.origin : "";
                const text = `DocSaver Vault Login\nURL: ${origin}/login\nEmail: ${lastCreatedCreds.email}\nTemporary Password: ${lastCreatedCreds.password}\n(You will be prompted to set a personal password on first sign-in.)`;
                navigator.clipboard.writeText(text);
                setCopiedLastCreds(true);
                setTimeout(() => setCopiedLastCreds(false), 2000);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-medium text-emerald-900 hover:bg-emerald-50 cursor-pointer"
            >
              {copiedLastCreds ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  Copied!
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copy Credentials
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => setLastCreatedCreds(null)}
              className="text-zinc-500 hover:text-zinc-900 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* TAB 1: USERS & ACCESS */}
      {tab === "users" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Create New Login Form */}
          <div className="lg:col-span-5 bg-white border border-zinc-200 rounded-xl p-6 self-start">
            <div className="flex items-center gap-2 mb-5">
              <UserPlus className="w-4 h-4 text-[#679dcf]" />
              <h2 className="font-serif-heading text-xl font-medium text-zinc-900">
                Create New Login
              </h2>
            </div>

            <form onSubmit={handleCreateUser} className="space-y-4">
              <div>
                <label className="block text-xs font-medium uppercase tracking-wide text-zinc-600 mb-1">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Jane Doe, Esq."
                  className="w-full rounded-lg border border-zinc-200 bg-[#fafaf9] px-3 py-2 text-sm focus:border-[#679dcf] focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium uppercase tracking-wide text-zinc-600 mb-1">
                  Email Address
                </label>
                <input
                  type="email"
                  required
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="jane.doe@counsel.com"
                  className="w-full rounded-lg border border-zinc-200 bg-[#fafaf9] px-3 py-2 text-sm focus:border-[#679dcf] focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-medium uppercase tracking-wide text-zinc-600">
                    Temporary Password
                  </label>
                  <button
                    type="button"
                    onClick={() => setNewTempPassword(generateStrongPassword())}
                    className="inline-flex items-center gap-1 text-[11px] text-[#679dcf] hover:underline cursor-pointer"
                  >
                    <KeyRound className="w-3 h-3" />
                    Generate Strong Password
                  </button>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    required
                    minLength={8}
                    value={newTempPassword}
                    onChange={(e) => setNewTempPassword(e.target.value)}
                    className="flex-1 rounded-lg border border-zinc-200 bg-[#fafaf9] px-3 py-2 font-mono text-xs focus:border-[#679dcf] focus:bg-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      copyCredentials(
                        newEmail || "user@example.com",
                        newTempPassword,
                        true
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer shrink-0"
                  >
                    {copiedNewCreds ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copy Credentials
                      </>
                    )}
                  </button>
                </div>
                <p className="mt-1 text-[11px] text-[#9fa2a6]">
                  Account will be flagged with{" "}
                  <span className="font-mono">mustChangePassword: true</span>.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium uppercase tracking-wide text-zinc-600 mb-1">
                  Role
                </label>
                <select
                  value={newRole}
                  onChange={(e) =>
                    setNewRole(e.target.value as "user" | "admin")
                  }
                  className="w-full rounded-lg border border-zinc-200 bg-[#fafaf9] px-3 py-2 text-sm focus:border-[#679dcf] focus:bg-white focus:outline-none"
                >
                  <option value="user">Collaborator (Scoped Case Access)</option>
                  <option value="admin">Administrator (Full Vault Control)</option>
                </select>
              </div>

              {newRole === "user" && (
                <div className="pt-2 border-t border-zinc-100">
                  <label className="block text-xs font-medium uppercase tracking-wide text-zinc-600 mb-2">
                    Assign Cases &amp; Folders
                  </label>
                  <GrantPicker
                    cases={cases}
                    grants={newGrants}
                    onChange={setNewGrants}
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={creatingUser}
                className="w-full rounded-lg bg-zinc-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
              >
                {creatingUser ? "Provisioning Account..." : "Create Account"}
              </button>
            </form>
          </div>

          {/* Users Table */}
          <div className="lg:col-span-7 space-y-4">
            <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-zinc-200 flex items-center justify-between">
                <h2 className="font-serif-heading text-xl font-medium text-zinc-900">
                  Provisioned Accounts ({users.length})
                </h2>
              </div>

              <div className="divide-y divide-zinc-100">
                {users.map((u) => (
                  <div key={u.id} className="p-5 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-zinc-900 text-sm">
                            {u.name}
                          </span>
                          <span
                            className={`text-[11px] px-2 py-0.5 rounded-full border ${
                              u.role === "admin"
                                ? "border-[#679dcf]/40 bg-[#679dcf]/10 text-[#3b74a8]"
                                : "border-zinc-200 bg-zinc-50 text-zinc-600"
                            }`}
                          >
                            {u.role}
                          </span>
                          <span
                            className={`text-[11px] px-2 py-0.5 rounded-full ${
                              u.isActive
                                ? "bg-emerald-50 text-emerald-700"
                                : "bg-red-50 text-red-700"
                            }`}
                          >
                            {u.isActive ? "Active" : "Disabled"}
                          </span>
                          {u.mustChangePassword && (
                            <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-50 text-amber-700">
                              Temp Password
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#9fa2a6] mt-0.5">
                          {u.email} · {u.activeSessions} active session(s)
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {u.role !== "admin" && (
                          <button
                            onClick={() => {
                              setEditingAccessUser(u);
                              setEditGrants(
                                u.grants.map((g) => ({
                                  caseId: g.caseId,
                                  folderId: g.folderId,
                                  permission: g.permission,
                                }))
                              );
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-zinc-200 px-2.5 py-1 text-xs text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                          >
                            <SlidersHorizontal className="w-3 h-3" />
                            Access
                          </button>
                        )}

                        <button
                          onClick={() => {
                            setResettingUser(u);
                            setResetTempPass(generateStrongPassword());
                            setCopiedResetCreds(false);
                          }}
                          className="inline-flex items-center gap-1 rounded-md border border-zinc-200 px-2.5 py-1 text-xs text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                        >
                          <KeyRound className="w-3 h-3" />
                          Reset PW
                        </button>

                        {u.id !== currentAdminId && (
                          <button
                            onClick={() => handleToggleStatus(u)}
                            className="inline-flex items-center gap-1 rounded-md border border-zinc-200 px-2.5 py-1 text-xs text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                          >
                            {u.isActive ? (
                              <>
                                <UserX className="w-3 h-3 text-red-500" />
                                Disable
                              </>
                            ) : (
                              <>
                                <UserCheck className="w-3 h-3 text-emerald-600" />
                                Enable
                              </>
                            )}
                          </button>
                        )}

                        <button
                          onClick={() => handleRevokeSessions(u)}
                          title="Immediately kick out all active sessions"
                          className="inline-flex items-center gap-1 rounded-md border border-zinc-200 px-2.5 py-1 text-xs text-zinc-700 hover:bg-zinc-50 cursor-pointer"
                        >
                          <LogOut className="w-3 h-3" />
                          Revoke Sessions
                        </button>

                        {u.id !== currentAdminId && (
                          <button
                            onClick={() => setDeletingUser(u)}
                            title="Delete provisioned account"
                            className="inline-flex items-center gap-1 rounded-md border border-red-200 px-2.5 py-1 text-xs text-red-600 hover:bg-red-50 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            Delete
                          </button>
                        )}
                      </div>
                    </div>

                    {u.role !== "admin" && (
                      <div className="flex flex-wrap gap-1.5">
                        {u.grants.length === 0 ? (
                          <span className="text-xs text-[#9fa2a6]">
                            No cases assigned
                          </span>
                        ) : (
                          u.grants.map((g) => (
                            <span
                              key={g.id}
                              className="inline-flex items-center gap-1 rounded bg-zinc-100 px-2 py-0.5 text-[11px] text-zinc-700"
                            >
                              {g.caseLabel}
                              {g.folderName ? ` / ${g.folderName}` : ""} ·{" "}
                              <span className="font-medium text-[#3b74a8]">
                                {g.permission}
                              </span>
                            </span>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: CASES & VAULT */}
      {tab === "cases" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 bg-white border border-zinc-200 rounded-xl p-6 self-start">
            <div className="flex items-center gap-2 mb-5">
              <FolderPlus className="w-4 h-4 text-[#679dcf]" />
              <h2 className="font-serif-heading text-xl font-medium text-zinc-900">
                Create or Link Case
              </h2>
            </div>

            <form onSubmit={handleCreateCase} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium uppercase tracking-wide text-zinc-600 mb-1">
                    Case Number
                  </label>
                  <input
                    type="text"
                    required
                    value={caseNumber}
                    onChange={(e) => setCaseNumber(e.target.value)}
                    placeholder="CASE-2026-001"
                    className="w-full rounded-lg border border-zinc-200 bg-[#fafaf9] px-3 py-2 font-mono text-xs focus:border-[#679dcf] focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium uppercase tracking-wide text-zinc-600 mb-1">
                    Status
                  </label>
                  <select
                    value={caseStatus}
                    onChange={(e) =>
                      setCaseStatus(
                        e.target.value as "ACTIVE" | "CLOSED" | "ARCHIVED"
                      )
                    }
                    className="w-full rounded-lg border border-zinc-200 bg-[#fafaf9] px-3 py-2 text-sm focus:border-[#679dcf] focus:bg-white focus:outline-none"
                  >
                    <option value="ACTIVE">Active</option>
                    <option value="CLOSED">Closed</option>
                    <option value="ARCHIVED">Archived</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium uppercase tracking-wide text-zinc-600 mb-1">
                  Case Title
                </label>
                <input
                  type="text"
                  required
                  value={caseTitle}
                  onChange={(e) => setCaseTitle(e.target.value)}
                  placeholder="Estate of Hamilton — Discovery"
                  className="w-full rounded-lg border border-zinc-200 bg-[#fafaf9] px-3 py-2 text-sm focus:border-[#679dcf] focus:bg-white focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium uppercase tracking-wide text-zinc-600 mb-1">
                    Category
                  </label>
                  <input
                    type="text"
                    value={caseCategory}
                    onChange={(e) => setCaseCategory(e.target.value)}
                    placeholder="Litigation"
                    className="w-full rounded-lg border border-zinc-200 bg-[#fafaf9] px-3 py-2 text-sm focus:border-[#679dcf] focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium uppercase tracking-wide text-zinc-600 mb-1">
                    Tags (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={caseTags}
                    onChange={(e) => setCaseTags(e.target.value)}
                    placeholder="discovery, exhibits"
                    className="w-full rounded-lg border border-zinc-200 bg-[#fafaf9] px-3 py-2 text-sm focus:border-[#679dcf] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium uppercase tracking-wide text-zinc-600 mb-1">
                  Description (optional)
                </label>
                <textarea
                  rows={2}
                  value={caseDesc}
                  onChange={(e) => setCaseDesc(e.target.value)}
                  className="w-full rounded-lg border border-zinc-200 bg-[#fafaf9] px-3 py-2 text-sm focus:border-[#679dcf] focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium uppercase tracking-wide text-zinc-600 mb-1">
                  Existing Drive Folder ID (optional)
                </label>
                <input
                  type="text"
                  value={existingDriveFolderId}
                  onChange={(e) => setExistingDriveFolderId(e.target.value)}
                  placeholder="Leave blank to auto-create inside Vault Root"
                  className="w-full rounded-lg border border-zinc-200 bg-[#fafaf9] px-3 py-2 font-mono text-xs focus:border-[#679dcf] focus:bg-white focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={creatingCase}
                className="w-full rounded-lg bg-zinc-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
              >
                {creatingCase ? "Creating Case..." : "Create Case in Vault"}
              </button>
            </form>

            {/* Bulk Desktop Cases Folder Import */}
            <div className="mt-6 pt-6 border-t border-zinc-200">
              <div className="flex items-center gap-2 mb-2">
                <FolderUp className="w-4 h-4 text-[#679dcf]" />
                <h3 className="text-sm font-medium text-zinc-900">
                  Import Cases Folder from Desktop
                </h3>
              </div>
              <p className="text-xs text-[#9fa2a6] mb-3">
                Drop or select a Desktop folder containing multiple case
                subfolders. Each subfolder becomes a Case with its nested files
                uploaded automatically.
              </p>

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDesktopDragging(true);
                }}
                onDragLeave={() => setDesktopDragging(false)}
                onDrop={handleDesktopDrop}
                onClick={() => desktopFolderInputRef.current?.click()}
                className={`rounded-xl border-2 border-dashed p-5 text-center cursor-pointer transition-colors ${
                  desktopDragging
                    ? "border-[#679dcf] bg-[#679dcf]/5"
                    : "border-zinc-200 bg-[#fafaf9] hover:border-[#679dcf]"
                }`}
              >
                <FolderUp className="w-5 h-5 text-[#679dcf] mx-auto mb-1.5" />
                <p className="text-xs font-medium text-zinc-800">
                  {importingDesktop
                    ? "Creating cases & queuing files..."
                    : "Click to choose a Desktop folder, or drag & drop it here"}
                </p>
              </div>

              <input
                ref={desktopFolderInputRef}
                type="file"
                multiple
                webkitdirectory=""
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) {
                    const items: DesktopFileWithPath[] = Array.from(
                      e.target.files
                    ).map((f) => ({
                      file: f,
                      relativePath: f.webkitRelativePath || f.name,
                    }));
                    void expandFilesAndZips(items).then((resolved) =>
                      handleBulkDesktopImport(resolved)
                    );
                    e.target.value = "";
                  }
                }}
              />
            </div>
          </div>

          <div className="lg:col-span-7 bg-white border border-zinc-200 rounded-xl overflow-hidden self-start">
            <div className="px-5 py-4 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-serif-heading text-xl font-medium text-zinc-900">
                Vault Cases ({cases.length})
              </h2>

              <button
                onClick={handleScanVaultRoot}
                disabled={scanningVault}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 cursor-pointer"
              >
                <FolderSearch
                  className={`w-3.5 h-3.5 text-[#679dcf] ${
                    scanningVault ? "animate-pulse" : ""
                  }`}
                />
                {scanningVault
                  ? "Scanning Drive Root..."
                  : "Scan Vault Root (Drive)"}
              </button>
            </div>

            <div className="divide-y divide-zinc-100">
              {cases.map((c) => (
                <div
                  key={c.id}
                  className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs text-zinc-600">
                        {c.caseNumber}
                      </span>
                      <Link
                        href={`/cases/${c.id}`}
                        className="text-sm font-medium text-zinc-900 hover:text-[#3b74a8]"
                      >
                        {c.title}
                      </Link>
                    </div>
                    <p className="text-xs text-[#9fa2a6] mt-0.5 font-mono">
                      {c.fileCount} files · {formatBytes(c.totalSizeBytes)} ·
                      Last synced: {formatDateTime(c.lastSyncedAt)}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                    <select
                      value={c.status}
                      onChange={(e) =>
                        handleCaseStatusChange(
                          c.id,
                          e.target.value as "ACTIVE" | "CLOSED" | "ARCHIVED"
                        )
                      }
                      aria-label={`Status for ${c.caseNumber}`}
                      className="rounded-lg border border-zinc-200 bg-[#fafaf9] px-2.5 py-1.5 text-xs text-zinc-700 focus:border-[#679dcf] focus:outline-none"
                    >
                      <option value="ACTIVE">Active</option>
                      <option value="CLOSED">Closed</option>
                      <option value="ARCHIVED">Archived</option>
                    </select>

                    <button
                      onClick={() => handleSyncCase(c.id)}
                      disabled={syncingCaseId === c.id}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 cursor-pointer"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${
                          syncingCaseId === c.id ? "animate-spin" : ""
                        }`}
                      />
                      {syncingCaseId === c.id ? "Syncing..." : "Sync with Drive"}
                    </button>

                    <button
                      onClick={() => setDeletingCase(c)}
                      title="Delete case"
                      className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: GLOBAL AUDIT LOG */}
      {tab === "audit" && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              value={auditUserFilter}
              onChange={(e) => setAuditUserFilter(e.target.value)}
              placeholder="Filter by user email..."
              className="flex-1 rounded-lg border border-zinc-200 bg-white px-3.5 py-2 text-sm focus:border-[#679dcf] focus:outline-none"
            />
            <select
              value={auditActionFilter}
              onChange={(e) => setAuditActionFilter(e.target.value)}
              className="rounded-lg border border-zinc-200 bg-white px-3.5 py-2 text-sm text-zinc-700 focus:border-[#679dcf] focus:outline-none"
            >
              <option value="ALL">All Actions</option>
              <option value="LOGIN">Login</option>
              <option value="PREVIEW_FILE">Preview File</option>
              <option value="DOWNLOAD_FILE">Download File</option>
              <option value="UPLOAD_FILE">Upload File</option>
              <option value="MOVE_FILE">Move File</option>
              <option value="DELETE_FILE">Delete File</option>
              <option value="CREATE_FOLDER">Create Folder</option>
              <option value="VIEW_CASE">View Case</option>
              <option value="SYNC_DRIVE">Sync Drive</option>
              <option value="ADMIN_USER_CREATE">Admin: User Create</option>
              <option value="ADMIN_ACCESS_UPDATE">Admin: Access Update</option>
              <option value="ADMIN_SESSION_REVOKE">
                Admin: Session Revoke
              </option>
            </select>
            <select
              value={auditCaseFilter}
              onChange={(e) => setAuditCaseFilter(e.target.value)}
              className="rounded-lg border border-zinc-200 bg-white px-3.5 py-2 text-sm text-zinc-700 focus:border-[#679dcf] focus:outline-none"
            >
              <option value="ALL">All Cases</option>
              {cases.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.caseNumber}
                </option>
              ))}
            </select>
          </div>

          <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-zinc-200 bg-[#fafaf9] text-[11px] uppercase tracking-wider text-[#9fa2a6]">
                    <th className="py-3 px-4 font-medium">Timestamp</th>
                    <th className="py-3 px-4 font-medium">User</th>
                    <th className="py-3 px-4 font-medium">Action</th>
                    <th className="py-3 px-4 font-medium">Case</th>
                    <th className="py-3 px-4 font-medium">Target</th>
                    <th className="py-3 px-4 font-medium">IP Address</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 text-xs">
                  {filteredLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-zinc-50/70">
                      <td className="py-2.5 px-4 font-mono text-[#9fa2a6] whitespace-nowrap">
                        {formatDateTime(log.createdAt)}
                      </td>
                      <td className="py-2.5 px-4 text-zinc-800">
                        {log.userEmail}
                      </td>
                      <td className="py-2.5 px-4">
                        <span className="inline-flex rounded px-2 py-0.5 font-mono text-[11px] bg-zinc-100 text-zinc-700">
                          {log.action}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 font-mono text-zinc-600">
                        {log.caseNumber ?? "—"}
                      </td>
                      <td className="py-2.5 px-4 text-zinc-700 max-w-xs truncate">
                        {log.targetName ?? "—"}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-[#9fa2a6]">
                        {log.ipAddress ?? "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Edit Access Modal */}
      {editingAccessUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-900/40 p-4">
          <div className="w-full max-w-lg bg-white border border-zinc-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-serif-heading text-xl font-medium text-zinc-900">
                Case Access — {editingAccessUser.name}
              </h3>
              <button
                onClick={() => setEditingAccessUser(null)}
                className="text-zinc-500 hover:text-zinc-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <GrantPicker
              cases={cases}
              grants={editGrants}
              onChange={setEditGrants}
            />

            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setEditingAccessUser(null)}
                className="rounded-lg border border-zinc-200 px-4 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleSaveAccess}
                className="rounded-lg bg-zinc-900 px-4 py-2 text-xs font-medium text-white hover:bg-zinc-800 cursor-pointer"
              >
                Save Permissions
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reset Password Modal */}
      {resettingUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-900/40 p-4">
          <div className="w-full max-w-md bg-white border border-zinc-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-serif-heading text-xl font-medium text-zinc-900">
                Reset Password — {resettingUser.name}
              </h3>
              <button
                onClick={() => setResettingUser(null)}
                className="text-zinc-500 hover:text-zinc-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-[#9fa2a6] flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
              This revokes all active sessions and requires a password change on
              next login.
            </p>

            <div className="flex gap-2">
              <input
                type="text"
                value={resetTempPass}
                onChange={(e) => setResetTempPass(e.target.value)}
                className="flex-1 rounded-lg border border-zinc-200 bg-[#fafaf9] px-3 py-2 font-mono text-xs"
              />
              <button
                type="button"
                onClick={() =>
                  copyCredentials(resettingUser.email, resetTempPass, false)
                }
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer"
              >
                {copiedResetCreds ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                Copy
              </button>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setResettingUser(null)}
                className="rounded-lg border border-zinc-200 px-4 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleResetPassword}
                className="rounded-lg bg-zinc-900 px-4 py-2 text-xs font-medium text-white hover:bg-zinc-800 cursor-pointer"
              >
                Confirm Reset
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete User Confirmation Modal */}
      {deletingUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-900/40 p-4">
          <div className="w-full max-w-md bg-white border border-zinc-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-serif-heading text-xl font-medium text-zinc-900">
                Delete Account
              </h3>
              <button
                onClick={() => setDeletingUser(null)}
                className="text-zinc-500 hover:text-zinc-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-sm text-zinc-600">
              Are you sure you want to permanently delete{" "}
              <span className="font-medium text-zinc-900">
                {deletingUser.name} ({deletingUser.email})
              </span>
              ? This will revoke all active sessions and remove all case/folder
              permissions.
            </p>

            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setDeletingUser(null)}
                className="rounded-lg border border-zinc-200 px-4 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleDeleteUser}
                disabled={deletingUserBusy}
                className="rounded-lg bg-red-600 px-4 py-2 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50 cursor-pointer"
              >
                {deletingUserBusy ? "Deleting..." : "Yes, Delete Account"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Case Confirmation Modal */}
      {deletingCase && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-900/40 p-4">
          <div className="w-full max-w-md bg-white border border-zinc-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-serif-heading text-xl font-medium text-zinc-900">
                Delete Case
              </h3>
              <button
                onClick={() => setDeletingCase(null)}
                className="text-zinc-500 hover:text-zinc-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-sm text-zinc-600">
              Are you sure you want to delete{" "}
              <span className="font-medium text-zinc-900">
                {deletingCase.caseNumber} — {deletingCase.title}
              </span>
              ? Its Google Drive folder will be moved to Trash and all case
              access grants and cached file records will be removed.
            </p>

            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setDeletingCase(null)}
                className="rounded-lg border border-zinc-200 px-4 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleDeleteCase}
                disabled={deletingCaseBusy}
                className="rounded-lg bg-red-600 px-4 py-2 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50 cursor-pointer"
              >
                {deletingCaseBusy ? "Deleting..." : "Yes, Delete Case"}
              </button>
            </div>
          </div>
        </div>
      )}

      <UploadManagerDrawer
        tasks={bulkUploadTasks}
        onUpdateTask={(id, patch) =>
          setBulkUploadTasks((prev) =>
            prev.map((t) => (t.id === id ? { ...t, ...patch } : t))
          )
        }
        onRemoveTask={(id) =>
          setBulkUploadTasks((prev) => prev.filter((t) => t.id !== id))
        }
        onClearCompleted={() =>
          setBulkUploadTasks((prev) =>
            prev.filter((t) => t.status !== "completed")
          )
        }
        onUploadCompleted={() => router.refresh()}
      />
    </div>
  );
}

function GrantPicker({
  cases,
  grants,
  onChange,
}: {
  cases: AdminCaseOption[];
  grants: AccessGrantInput[];
  onChange: (next: AccessGrantInput[]) => void;
}) {
  const [selectedCaseId, setSelectedCaseId] = useState(cases[0]?.id ?? "");
  const [selectedFolderId, setSelectedFolderId] = useState<string>("");
  const [selectedPerm, setSelectedPerm] = useState<"VIEWER" | "EDITOR">(
    "VIEWER"
  );

  const selectedCase = cases.find((c) => c.id === selectedCaseId);

  function addGrant() {
    if (!selectedCaseId) return;
    const folderId = selectedFolderId || null;
    const exists = grants.some(
      (g) => g.caseId === selectedCaseId && g.folderId === folderId
    );
    if (exists) return;
    onChange([
      ...grants,
      { caseId: selectedCaseId, folderId, permission: selectedPerm },
    ]);
  }

  return (
    <div className="space-y-3">
      {cases.length === 0 ? (
        <p className="text-xs text-[#9fa2a6]">
          No cases exist yet. Create a case in the Cases &amp; Vault tab first.
        </p>
      ) : (
        <div className="space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <select
              value={selectedCaseId}
              onChange={(e) => {
                setSelectedCaseId(e.target.value);
                setSelectedFolderId("");
              }}
              className="rounded-lg border border-zinc-200 bg-[#fafaf9] px-2.5 py-1.5 text-xs"
            >
              {cases.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.caseNumber} — {c.title}
                </option>
              ))}
            </select>

            <select
              value={selectedFolderId}
              onChange={(e) => setSelectedFolderId(e.target.value)}
              className="rounded-lg border border-zinc-200 bg-[#fafaf9] px-2.5 py-1.5 text-xs"
            >
              <option value="">Entire Case (All Folders)</option>
              {selectedCase?.folders.map((f) => (
                <option key={f.id} value={f.id}>
                  Subfolder: {f.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            <select
              value={selectedPerm}
              onChange={(e) =>
                setSelectedPerm(e.target.value as "VIEWER" | "EDITOR")
              }
              className="rounded-lg border border-zinc-200 bg-[#fafaf9] px-2.5 py-1.5 text-xs"
            >
              <option value="VIEWER">Viewer (Preview &amp; Download)</option>
              <option value="EDITOR">Editor (Upload &amp; Create Folders)</option>
            </select>

            <button
              type="button"
              onClick={addGrant}
              className="rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer"
            >
              + Add Grant
            </button>
          </div>
        </div>
      )}

      {grants.length > 0 && (
        <div className="space-y-1.5 max-h-40 overflow-y-auto">
          {grants.map((g, idx) => {
            const c = cases.find((x) => x.id === g.caseId);
            const f = c?.folders.find((x) => x.id === g.folderId);
            return (
              <div
                key={`${g.caseId}-${g.folderId ?? "root"}`}
                className="flex items-center justify-between rounded-lg bg-[#fafaf9] border border-zinc-200 px-3 py-1.5 text-xs"
              >
                <span className="truncate">
                  {c?.caseNumber ?? g.caseId}
                  {f ? ` / ${f.name}` : " (Entire Case)"} ·{" "}
                  <span className="font-medium text-[#3b74a8]">
                    {g.permission}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onChange(grants.filter((_, i) => i !== idx))
                  }
                  className="text-zinc-400 hover:text-red-600 cursor-pointer ml-2"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
