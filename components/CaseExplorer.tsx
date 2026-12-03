"use client";

import { useState, useMemo, useRef, useCallback, DragEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Folder,
  FileText,
  Image as ImageIcon,
  FileCode,
  File,
  ChevronRight,
  Search,
  LayoutList,
  LayoutGrid,
  FolderPlus,
  Upload,
  RefreshCw,
  Download,
  Eye,
  ArrowLeft,
  Trash2,
  ArrowRightLeft,
  FolderUp,
  X,
  FileArchive,
} from "lucide-react";
import { formatBytes, formatDate, getFileCategory } from "@/lib/format";
import {
  extractDroppedItems,
  ensureFolderPathInCase,
  expandFilesAndZips,
  DesktopFileWithPath,
} from "@/lib/desktop-folder-upload";
import {
  FilePreviewModal,
  ExplorerFileItem,
} from "@/components/FilePreviewModal";
import {
  UploadManagerDrawer,
  UploadTask,
} from "@/components/UploadManagerDrawer";

export interface ExplorerFolderItem {
  id: string;
  name: string;
  parentId: string | null;
  createdAt: string;
}

export interface ExplorerCaseInfo {
  id: string;
  caseNumber: string;
  title: string;
  description: string | null;
  category: string;
  status: "ACTIVE" | "CLOSED" | "ARCHIVED";
  tags: string[];
  totalSizeBytes: string;
  lastSyncedAt: string | null;
}

export function CaseExplorer({
  caseInfo,
  folders,
  files,
  initialFolderId,
  canEdit,
  isAdmin,
}: {
  caseInfo: ExplorerCaseInfo;
  folders: ExplorerFolderItem[];
  files: ExplorerFileItem[];
  initialFolderId: string | null;
  canEdit: boolean;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const [currentFolderId, setCurrentFolderId] = useState<string | null>(
    initialFolderId
  );
  const [viewMode, setViewMode] = useState<"list" | "grid">("list");
  const [searchQuery, setSearchQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [previewFile, setPreviewFile] = useState<ExplorerFileItem | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  // Move & Delete file state
  const [movingFile, setMovingFile] = useState<ExplorerFileItem | null>(null);
  const [moveTargetFolderId, setMoveTargetFolderId] = useState<string>("");
  const [fileActionBusy, setFileActionBusy] = useState(false);
  const [deletingFile, setDeletingFile] = useState<ExplorerFileItem | null>(null);
  const [deletingFolder, setDeletingFolder] =
    useState<ExplorerFolderItem | null>(null);
  const [extractingFileId, setExtractingFileId] = useState<string | null>(null);

  // New folder state
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [folderActionError, setFolderActionError] = useState<string | null>(
    null
  );

  // Drive sync state
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  // Upload queue state
  const [uploadTasks, setUploadTasks] = useState<UploadTask[]>([]);

  const folderMap = useMemo(() => {
    const map = new Map<string, ExplorerFolderItem>();
    for (const f of folders) map.set(f.id, f);
    return map;
  }, [folders]);

  const breadcrumbs = useMemo(() => {
    const chain: ExplorerFolderItem[] = [];
    let curr = currentFolderId;
    const seen = new Set<string>();
    while (curr && !seen.has(curr)) {
      seen.add(curr);
      const item = folderMap.get(curr);
      if (!item) break;
      chain.unshift(item);
      curr = item.parentId;
    }
    return chain;
  }, [currentFolderId, folderMap]);

  const isFiltering = searchQuery.trim() !== "" || typeFilter !== "all";

  const visibleFolders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return folders.filter((f) => {
      if (isFiltering) {
        if (typeFilter !== "all") return false;
        return f.name.toLowerCase().includes(q);
      }
      return f.parentId === currentFolderId;
    });
  }, [folders, currentFolderId, isFiltering, searchQuery, typeFilter]);

  const visibleFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return files.filter((f) => {
      if (!isFiltering && f.folderId !== currentFolderId) return false;
      if (typeFilter !== "all" && getFileCategory(f.mimeType) !== typeFilter) {
        return false;
      }
      if (!q) return true;
      return (
        f.name.toLowerCase().includes(q) ||
        f.tags.some((t) => t.toLowerCase().includes(q)) ||
        f.mimeType.toLowerCase().includes(q)
      );
    });
  }, [files, currentFolderId, isFiltering, searchQuery, typeFilter]);

  const enqueueFiles = useCallback(
    (fileList: FileList | File[]) => {
      if (!canEdit) return;
      const incoming = Array.from(fileList);
      if (incoming.length === 0) return;

      const newTasks: UploadTask[] = incoming.map((file) => ({
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        file,
        caseId: caseInfo.id,
        folderId: currentFolderId,
        status: "queued",
        uploadedBytes: 0,
        totalBytes: file.size,
        speedBytesPerSec: 0,
      }));

      setUploadTasks((prev) => [...prev, ...newTasks]);
    },
    [canEdit, caseInfo.id, currentFolderId]
  );

  const handleUpdateTask = useCallback(
    (id: string, patch: Partial<UploadTask>) => {
      setUploadTasks((prev) =>
        prev.map((t) => (t.id === id ? { ...t, ...patch } : t))
      );
    },
    []
  );

  const handleRemoveTask = useCallback((id: string) => {
    setUploadTasks((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const handleClearCompleted = useCallback(() => {
    setUploadTasks((prev) => prev.filter((t) => t.status !== "completed"));
  }, []);

  const handleUploadCompleted = useCallback(() => {
    router.refresh();
  }, [router]);

  async function handleCreateFolder(e: React.FormEvent) {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    setFolderActionError(null);

    try {
      const res = await fetch(`/api/cases/${caseInfo.id}/folders`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newFolderName.trim(),
          parentFolderId: currentFolderId,
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Failed to create folder.");
      }

      setNewFolderName("");
      setCreatingFolder(false);
      router.refresh();
    } catch (err) {
      setFolderActionError(
        err instanceof Error ? err.message : "Failed to create folder."
      );
    }
  }

  async function handleSyncDrive() {
    setSyncing(true);
    setSyncMessage(null);
    try {
      const res = await fetch(`/api/cases/${caseInfo.id}/sync`, {
        method: "POST",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Sync failed.");
      }
      setSyncMessage(
        `Synced ${data.foldersSynced} folders and ${data.filesSynced} files.`
      );
      router.refresh();
    } catch (err) {
      setSyncMessage(err instanceof Error ? err.message : "Sync failed.");
    } finally {
      setSyncing(false);
    }
  }

  const enqueueDesktopItems = useCallback(
    async (items: DesktopFileWithPath[]) => {
      if (!canEdit || items.length === 0) return;

      const workingFolders = folders.map((f) => ({
        id: f.id,
        name: f.name,
        parentId: f.parentId,
      }));
      const folderCache = new Map<string, string>();
      const newTasks: UploadTask[] = [];

      for (const item of items) {
        if (item.file.name === ".DS_Store") continue;
        const parts = item.relativePath.split("/").filter(Boolean);
        const dirSegments = parts.length > 1 ? parts.slice(0, -1) : [];

        let targetFolderId = currentFolderId;
        if (dirSegments.length > 0) {
          targetFolderId = await ensureFolderPathInCase({
            caseId: caseInfo.id,
            baseFolderId: currentFolderId,
            segments: dirSegments,
            existingFolders: workingFolders,
            folderCache,
          });
        }

        newTasks.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
          file: item.file,
          caseId: caseInfo.id,
          folderId: targetFolderId,
          status: "queued",
          uploadedBytes: 0,
          totalBytes: item.file.size,
          speedBytesPerSec: 0,
        });
      }

      if (newTasks.length > 0) {
        setUploadTasks((prev) => [...prev, ...newTasks]);
        router.refresh();
      }
    },
    [canEdit, folders, currentFolderId, caseInfo.id, router]
  );

  async function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragging(false);
    if (!canEdit) return;
    try {
      const items = await extractDroppedItems(e.dataTransfer);
      await enqueueDesktopItems(items);
    } catch (err) {
      setSyncMessage(
        err instanceof Error ? err.message : "Failed to process dropped folder."
      );
    }
  }

  async function handleMoveFile() {
    if (!movingFile) return;
    setFileActionBusy(true);
    setSyncMessage(null);
    try {
      const res = await fetch(`/api/files/${movingFile.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetFolderId: moveTargetFolderId || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to move file.");
      setMovingFile(null);
      router.refresh();
    } catch (err) {
      setSyncMessage(
        err instanceof Error ? err.message : "Failed to move file."
      );
    } finally {
      setFileActionBusy(false);
    }
  }

  async function handleDeleteFile() {
    if (!deletingFile) return;
    setFileActionBusy(true);
    setSyncMessage(null);
    try {
      const res = await fetch(`/api/files/${deletingFile.id}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to delete file.");
      setDeletingFile(null);
      router.refresh();
    } catch (err) {
      setSyncMessage(
        err instanceof Error ? err.message : "Failed to delete file."
      );
    } finally {
      setFileActionBusy(false);
    }
  }

  async function handleExtractZip(file: ExplorerFileItem) {
    setExtractingFileId(file.id);
    setSyncMessage(null);
    try {
      const res = await fetch(`/api/files/${file.id}/extract`, {
        method: "POST",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to extract ZIP.");
      setSyncMessage(
        `Resolved ${file.name} into ${data.extractedCount} file(s).`
      );
      router.refresh();
    } catch (err) {
      setSyncMessage(
        err instanceof Error ? err.message : "Failed to extract ZIP."
      );
    } finally {
      setExtractingFileId(null);
    }
  }

  async function handleDeleteFolder() {
    if (!deletingFolder) return;
    setFileActionBusy(true);
    setSyncMessage(null);
    try {
      const res = await fetch(
        `/api/cases/${caseInfo.id}/folders/${deletingFolder.id}`,
        { method: "DELETE" }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to delete folder.");
      if (currentFolderId === deletingFolder.id) {
        setCurrentFolderId(deletingFolder.parentId);
      }
      setDeletingFolder(null);
      router.refresh();
    } catch (err) {
      setSyncMessage(
        err instanceof Error ? err.message : "Failed to delete folder."
      );
    } finally {
      setFileActionBusy(false);
    }
  }

  function renderFileIcon(mimeType: string) {
    const cat = getFileCategory(mimeType);
    if (cat === "pdf") return <FileText className="w-4 h-4 text-[#679dcf]" />;
    if (cat === "image") return <ImageIcon className="w-4 h-4 text-[#679dcf]" />;
    if (cat === "text") return <FileCode className="w-4 h-4 text-zinc-500" />;
    return <File className="w-4 h-4 text-[#9fa2a6]" />;
  }

  return (
    <div
      className="space-y-6"
      onDragOver={(e) => {
        if (!canEdit) return;
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (!canEdit) return;
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setIsDragging(false);
        }
      }}
      onDrop={handleDrop}
    >
      {/* Case Header */}
      <div className="border-b border-zinc-200 pb-6 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <Link
            href="/cases"
            className="inline-flex items-center gap-1.5 text-xs text-[#9fa2a6] hover:text-zinc-900 mb-3"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            All Cases
          </Link>

          <div className="flex flex-wrap items-center gap-2.5 mb-1">
            <span className="font-mono text-xs px-2 py-0.5 rounded bg-zinc-100 text-zinc-700">
              {caseInfo.caseNumber}
            </span>
            <span className="text-xs text-[#9fa2a6]">{caseInfo.category}</span>
            <span className="text-xs text-[#9fa2a6]">·</span>
            <span className="font-mono text-xs text-zinc-600">
              {formatBytes(caseInfo.totalSizeBytes)}
            </span>
          </div>

          <h1 className="font-serif-heading text-3xl font-medium tracking-tight text-zinc-900">
            {caseInfo.title}
          </h1>
          {caseInfo.description && (
            <p className="mt-1.5 text-sm text-zinc-600 max-w-2xl">
              {caseInfo.description}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && (
            <button
              onClick={handleSyncDrive}
              disabled={syncing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`}
              />
              {syncing ? "Syncing..." : "Sync with Drive"}
            </button>
          )}

          {canEdit && (
            <>
              <button
                onClick={() => setCreatingFolder((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                New Folder
              </button>

              <button
                onClick={() => folderInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer"
              >
                <FolderUp className="w-3.5 h-3.5" />
                Upload Folder
              </button>

              <button
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-zinc-800 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                Upload Files
              </button>

              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) {
                    const items: DesktopFileWithPath[] = Array.from(
                      e.target.files
                    ).map((f) => ({
                      file: f,
                      relativePath: f.name,
                    }));
                    void expandFilesAndZips(items).then((resolved) =>
                      enqueueDesktopItems(resolved)
                    );
                    e.target.value = "";
                  }
                }}
              />

              <input
                ref={folderInputRef}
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
                      enqueueDesktopItems(resolved)
                    );
                    e.target.value = "";
                  }
                }}
              />
            </>
          )}
        </div>
      </div>

      {syncMessage && (
        <div className="rounded-lg border border-zinc-200 bg-white px-4 py-2.5 text-xs text-zinc-700">
          {syncMessage}
        </div>
      )}

      {creatingFolder && (
        <form
          onSubmit={handleCreateFolder}
          className="flex flex-wrap items-center gap-2 bg-white border border-zinc-200 rounded-xl p-4"
        >
          <input
            type="text"
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            placeholder="Folder name (e.g. Exhibits, Discovery)..."
            autoFocus
            className="flex-1 min-w-[200px] rounded-lg border border-zinc-200 bg-[#fafaf9] px-3 py-1.5 text-sm focus:border-[#679dcf] focus:bg-white focus:outline-none"
          />
          <button
            type="submit"
            className="rounded-lg bg-zinc-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-zinc-800 cursor-pointer"
          >
            Create
          </button>
          <button
            type="button"
            onClick={() => setCreatingFolder(false)}
            className="rounded-lg border border-zinc-200 px-3 py-1.5 text-xs text-zinc-600 hover:bg-zinc-50 cursor-pointer"
          >
            Cancel
          </button>
          {folderActionError && (
            <span className="w-full text-xs text-red-600">
              {folderActionError}
            </span>
          )}
        </form>
      )}

      {/* Breadcrumbs & Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <nav
          aria-label="Breadcrumb"
          className="flex items-center flex-wrap gap-1 text-sm"
        >
          <button
            onClick={() => setCurrentFolderId(null)}
            className={`px-2 py-1 rounded hover:bg-zinc-100 cursor-pointer ${
              currentFolderId === null
                ? "font-medium text-zinc-900"
                : "text-[#9fa2a6]"
            }`}
          >
            Root
          </button>
          {breadcrumbs.map((crumb) => (
            <span key={crumb.id} className="inline-flex items-center gap-1">
              <ChevronRight className="w-3.5 h-3.5 text-[#9fa2a6]" />
              <button
                onClick={() => setCurrentFolderId(crumb.id)}
                className={`px-2 py-1 rounded hover:bg-zinc-100 cursor-pointer ${
                  crumb.id === currentFolderId
                    ? "font-medium text-zinc-900"
                    : "text-[#9fa2a6]"
                }`}
              >
                {crumb.name}
              </button>
            </span>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#9fa2a6] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter files..."
              className="rounded-lg border border-zinc-200 bg-white pl-8 pr-3 py-1.5 text-xs text-zinc-900 placeholder:text-[#9fa2a6] focus:border-[#679dcf] focus:outline-none w-48"
            />
          </div>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-700 focus:border-[#679dcf] focus:outline-none"
          >
            <option value="all">All Types</option>
            <option value="pdf">PDFs</option>
            <option value="image">Images</option>
            <option value="text">Text / Docs</option>
            <option value="other">Other</option>
          </select>

          <div className="inline-flex rounded-lg border border-zinc-200 bg-white p-0.5">
            <button
              onClick={() => setViewMode("list")}
              title="List view"
              className={`p-1.5 rounded-md cursor-pointer ${
                viewMode === "list"
                  ? "bg-zinc-100 text-zinc-900"
                  : "text-[#9fa2a6] hover:text-zinc-700"
              }`}
            >
              <LayoutList className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setViewMode("grid")}
              title="Grid view"
              className={`p-1.5 rounded-md cursor-pointer ${
                viewMode === "grid"
                  ? "bg-zinc-100 text-zinc-900"
                  : "text-[#9fa2a6] hover:text-zinc-700"
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Drag & Drop Banner */}
      {isDragging && canEdit && (
        <div className="rounded-xl border-2 border-dashed border-[#679dcf] bg-[#679dcf]/5 p-8 text-center">
          <Upload className="w-6 h-6 text-[#679dcf] mx-auto mb-2" />
          <p className="text-sm font-medium text-zinc-800">
            Drop files to upload directly to the Google Drive vault
          </p>
        </div>
      )}

      {/* Contents */}
      {visibleFolders.length === 0 && visibleFiles.length === 0 ? (
        <div className="bg-white border border-zinc-200 rounded-xl p-12 text-center">
          <Folder className="w-8 h-8 text-[#9fa2a6] mx-auto mb-3" />
          <p className="text-sm font-medium text-zinc-800">
            This folder is empty
          </p>
          <p className="mt-1 text-xs text-[#9fa2a6]">
            {canEdit
              ? "Drag and drop files here or use the Upload Files button above."
              : "No documents have been placed in this folder yet."}
          </p>
        </div>
      ) : viewMode === "list" ? (
        <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-zinc-200 bg-[#fafaf9] text-[11px] uppercase tracking-wider text-[#9fa2a6]">
                <th className="py-3 px-4 font-medium">Name</th>
                <th className="py-3 px-4 font-medium">Type</th>
                <th className="py-3 px-4 font-medium">Size</th>
                <th className="py-3 px-4 font-medium">Modified</th>
                <th className="py-3 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 text-sm">
              {visibleFolders.map((folder) => (
                <tr
                  key={folder.id}
                  onClick={() => setCurrentFolderId(folder.id)}
                  className="hover:bg-zinc-50/80 transition-colors cursor-pointer"
                >
                  <td className="py-3 px-4 font-medium text-zinc-900 flex items-center gap-2.5">
                    <Folder className="w-4 h-4 text-[#679dcf] shrink-0" />
                    <span>{folder.name}</span>
                  </td>
                  <td className="py-3 px-4 text-xs text-[#9fa2a6]">Folder</td>
                  <td className="py-3 px-4 font-mono text-xs text-[#9fa2a6]">
                    —
                  </td>
                  <td className="py-3 px-4 text-xs text-[#9fa2a6]">
                    {formatDate(folder.createdAt)}
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-2">
                      <span className="text-xs text-[#679dcf]">Open</span>
                      {canEdit && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setDeletingFolder(folder);
                          }}
                          title="Delete folder"
                          className="p-1.5 rounded text-zinc-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}

              {visibleFiles.map((file) => (
                <tr
                  key={file.id}
                  className="hover:bg-zinc-50/80 transition-colors"
                >
                  <td className="py-3 px-4">
                    <button
                      onClick={() => setPreviewFile(file)}
                      className="flex items-center gap-2.5 text-left font-medium text-zinc-900 hover:text-[#3b74a8] cursor-pointer"
                    >
                      {renderFileIcon(file.mimeType)}
                      <span className="truncate max-w-md">{file.name}</span>
                    </button>
                  </td>
                  <td className="py-3 px-4 text-xs text-[#9fa2a6] font-mono">
                    {file.mimeType.split("/").pop()}
                  </td>
                  <td className="py-3 px-4 font-mono text-xs text-zinc-700">
                    {formatBytes(file.sizeBytes)}
                  </td>
                  <td className="py-3 px-4 text-xs text-[#9fa2a6]">
                    {formatDate(file.driveModifiedAt || file.createdAt)}
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        onClick={() => setPreviewFile(file)}
                        title="Preview"
                        className="p-1.5 rounded text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                      <a
                        href={`/api/files/${file.id}/stream?download=1`}
                        title="Download"
                        className="p-1.5 rounded text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </a>
                      {canEdit && (
                        <>
                          {(file.name.toLowerCase().endsWith(".zip") ||
                            file.mimeType.toLowerCase().includes("zip")) && (
                            <button
                              onClick={() => handleExtractZip(file)}
                              disabled={extractingFileId === file.id}
                              title="Extract & resolve ZIP contents"
                              className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium bg-[#679dcf]/10 text-[#3b74a8] hover:bg-[#679dcf]/20 disabled:opacity-50 cursor-pointer"
                            >
                              <FileArchive className="w-3 h-3" />
                              {extractingFileId === file.id
                                ? "Resolving..."
                                : "Resolve ZIP"}
                            </button>
                          )}
                          <button
                            onClick={() => {
                              setMovingFile(file);
                              setMoveTargetFolderId(file.folderId ?? "");
                            }}
                            title="Move file"
                            className="p-1.5 rounded text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 cursor-pointer"
                          >
                            <ArrowRightLeft className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => setDeletingFile(file)}
                            title="Delete file"
                            className="p-1.5 rounded text-zinc-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
          {visibleFolders.map((folder) => (
            <div
              key={folder.id}
              onClick={() => setCurrentFolderId(folder.id)}
              className="text-left bg-white border border-zinc-200 rounded-xl p-4 hover:border-[#679dcf] transition-colors cursor-pointer flex flex-col justify-between"
            >
              <div>
                <Folder className="w-6 h-6 text-[#679dcf] mb-3" />
                <p className="text-sm font-medium text-zinc-900 truncate">
                  {folder.name}
                </p>
                <p className="text-[11px] text-[#9fa2a6] mt-0.5">Folder</p>
              </div>
              {canEdit && (
                <div className="mt-3 pt-2 border-t border-zinc-100 flex justify-end">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setDeletingFolder(folder);
                    }}
                    title="Delete folder"
                    className="text-zinc-400 hover:text-red-600 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          ))}

          {visibleFiles.map((file) => (
            <div
              key={file.id}
              className="bg-white border border-zinc-200 rounded-xl p-4 hover:border-[#679dcf] transition-colors flex flex-col justify-between"
            >
              <button
                onClick={() => setPreviewFile(file)}
                className="text-left cursor-pointer"
              >
                <div className="mb-3">{renderFileIcon(file.mimeType)}</div>
                <p className="text-sm font-medium text-zinc-900 truncate">
                  {file.name}
                </p>
                <p className="text-[11px] font-mono text-[#9fa2a6] mt-0.5">
                  {formatBytes(file.sizeBytes)}
                </p>
              </button>

              <div className="mt-3 pt-2.5 border-t border-zinc-100 flex items-center justify-between gap-2">
                <button
                  onClick={() => setPreviewFile(file)}
                  className="text-[11px] text-[#679dcf] hover:underline cursor-pointer"
                >
                  Preview
                </button>
                <div className="flex items-center gap-2">
                  <a
                    href={`/api/files/${file.id}/stream?download=1`}
                    className="text-[11px] text-zinc-600 hover:text-zinc-900"
                  >
                    Download
                  </a>
                  {canEdit && (
                    <>
                      {(file.name.toLowerCase().endsWith(".zip") ||
                        file.mimeType.toLowerCase().includes("zip")) && (
                        <button
                          onClick={() => handleExtractZip(file)}
                          disabled={extractingFileId === file.id}
                          title="Extract & resolve ZIP"
                          className="text-[#3b74a8] hover:underline text-[11px] disabled:opacity-50 cursor-pointer"
                        >
                          {extractingFileId === file.id ? "..." : "Resolve"}
                        </button>
                      )}
                      <button
                        onClick={() => {
                          setMovingFile(file);
                          setMoveTargetFolderId(file.folderId ?? "");
                        }}
                        title="Move"
                        className="text-zinc-400 hover:text-zinc-900 cursor-pointer"
                      >
                        <ArrowRightLeft className="w-3 h-3" />
                      </button>
                      <button
                        onClick={() => setDeletingFile(file)}
                        title="Delete"
                        className="text-zinc-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <FilePreviewModal
        file={previewFile}
        onClose={() => setPreviewFile(null)}
      />

      {/* Move File Modal */}
      {movingFile && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-900/40 p-4">
          <div className="w-full max-w-md bg-white border border-zinc-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-serif-heading text-xl font-medium text-zinc-900">
                Move File
              </h3>
              <button
                onClick={() => setMovingFile(null)}
                className="text-zinc-500 hover:text-zinc-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-zinc-600 truncate">
              Moving <span className="font-medium">{movingFile.name}</span>
            </p>
            <div>
              <label className="block text-xs font-medium uppercase tracking-wide text-zinc-600 mb-1.5">
                Destination Folder
              </label>
              <select
                value={moveTargetFolderId}
                onChange={(e) => setMoveTargetFolderId(e.target.value)}
                className="w-full rounded-lg border border-zinc-200 bg-[#fafaf9] px-3 py-2 text-sm focus:border-[#679dcf] focus:bg-white focus:outline-none"
              >
                <option value="">Case Root</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setMovingFile(null)}
                className="rounded-lg border border-zinc-200 px-4 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleMoveFile}
                disabled={fileActionBusy}
                className="rounded-lg bg-zinc-900 px-4 py-2 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
              >
                {fileActionBusy ? "Moving..." : "Move File"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete File Confirmation Modal */}
      {deletingFile && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-900/40 p-4">
          <div className="w-full max-w-md bg-white border border-zinc-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-serif-heading text-xl font-medium text-zinc-900">
                Delete File
              </h3>
              <button
                onClick={() => setDeletingFile(null)}
                className="text-zinc-500 hover:text-zinc-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-sm text-zinc-600">
              Move <span className="font-medium text-zinc-900">{deletingFile.name}</span>{" "}
              to Google Drive Trash and remove it from this case?
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setDeletingFile(null)}
                className="rounded-lg border border-zinc-200 px-4 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleDeleteFile}
                disabled={fileActionBusy}
                className="rounded-lg bg-red-600 px-4 py-2 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50 cursor-pointer"
              >
                {fileActionBusy ? "Deleting..." : "Delete File"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Folder Confirmation Modal */}
      {deletingFolder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-900/40 p-4">
          <div className="w-full max-w-md bg-white border border-zinc-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-serif-heading text-xl font-medium text-zinc-900">
                Delete Folder
              </h3>
              <button
                onClick={() => setDeletingFolder(null)}
                className="text-zinc-500 hover:text-zinc-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-sm text-zinc-600">
              Are you sure you want to delete{" "}
              <span className="font-medium text-zinc-900">
                {deletingFolder.name}
              </span>{" "}
              and all subfolders/files inside it? It will be moved to Google
              Drive Trash.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setDeletingFolder(null)}
                className="rounded-lg border border-zinc-200 px-4 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleDeleteFolder}
                disabled={fileActionBusy}
                className="rounded-lg bg-red-600 px-4 py-2 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50 cursor-pointer"
              >
                {fileActionBusy ? "Deleting..." : "Yes, Delete Folder"}
              </button>
            </div>
          </div>
        </div>
      )}

      <UploadManagerDrawer
        tasks={uploadTasks}
        onUpdateTask={handleUpdateTask}
        onRemoveTask={handleRemoveTask}
        onClearCompleted={handleClearCompleted}
        onUploadCompleted={handleUploadCompleted}
      />
    </div>
  );
}
