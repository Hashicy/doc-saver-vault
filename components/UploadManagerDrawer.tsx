"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import {
  UploadCloud,
  Pause,
  Play,
  X,
  CheckCircle2,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  RotateCcw,
} from "lucide-react";
import { formatBytes } from "@/lib/format";

// 3 MB chunk size (multiple of 256 KB for Google Drive, and under Vercel's 4.5 MB body limit)
const CHUNK_SIZE = 3 * 1024 * 1024;
const MAX_CHUNK_RETRIES = 3;

export interface UploadTask {
  id: string;
  file: File;
  caseId: string;
  folderId: string | null;
  status: "queued" | "uploading" | "paused" | "completed" | "error";
  uploadedBytes: number;
  totalBytes: number;
  speedBytesPerSec: number;
  uploadUri?: string;
  error?: string;
}

export function UploadManagerDrawer({
  tasks,
  onUpdateTask,
  onRemoveTask,
  onClearCompleted,
  onUploadCompleted,
}: {
  tasks: UploadTask[];
  onUpdateTask: (id: string, patch: Partial<UploadTask>) => void;
  onRemoveTask: (id: string) => void;
  onClearCompleted: () => void;
  onUploadCompleted: () => void;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const activeWorkersRef = useRef<Set<string>>(new Set());
  const pausedSetRef = useRef<Set<string>>(new Set());

  const runUpload = useCallback(
    async (task: UploadTask) => {
      if (activeWorkersRef.current.has(task.id)) return;
      activeWorkersRef.current.add(task.id);
      pausedSetRef.current.delete(task.id);

      onUpdateTask(task.id, { status: "uploading", error: undefined });

      try {
        let uploadUri = task.uploadUri;
        if (!uploadUri) {
          const initRes = await fetch("/api/uploads/init", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              caseId: task.caseId,
              folderId: task.folderId,
              fileName: task.file.name,
              mimeType: task.file.type || "application/octet-stream",
              fileSize: task.file.size,
            }),
          });

          if (!initRes.ok) {
            const errJson = await initRes.json().catch(() => ({}));
            throw new Error(errJson.error || "Failed to initiate upload.");
          }

          const initData = (await initRes.json()) as { uploadUri: string };
          uploadUri = initData.uploadUri;
          onUpdateTask(task.id, { uploadUri });
        }

        let offset = task.uploadedBytes;
        const total = task.file.size;

        // Handle 0-byte files cleanly
        if (total === 0) {
          const res = await fetch("/api/uploads/chunk", {
            method: "PUT",
            headers: {
              "x-upload-uri": uploadUri,
              "x-case-id": task.caseId,
              ...(task.folderId ? { "x-folder-id": task.folderId } : {}),
              "x-file-mime-type": task.file.type || "application/octet-stream",
              "content-length": "0",
            },
            body: new Blob([]),
          });
          if (!res.ok) throw new Error("Failed to upload empty file.");
          onUpdateTask(task.id, {
            status: "completed",
            uploadedBytes: 0,
            speedBytesPerSec: 0,
          });
          onUploadCompleted();
          return;
        }

        while (offset < total) {
          if (pausedSetRef.current.has(task.id)) {
            onUpdateTask(task.id, { status: "paused", speedBytesPerSec: 0 });
            return;
          }

          const end = Math.min(offset + CHUNK_SIZE, total);
          const chunkBlob = task.file.slice(offset, end);
          const contentRange = `bytes ${offset}-${end - 1}/${total}`;
          const chunkStart = performance.now();

          let attempt = 0;
          let chunkResult: { completed: boolean } | null = null;
          let lastErr: Error | null = null;

          while (attempt < MAX_CHUNK_RETRIES) {
            if (pausedSetRef.current.has(task.id)) {
              onUpdateTask(task.id, { status: "paused", speedBytesPerSec: 0 });
              return;
            }

            try {
              const chunkRes = await fetch("/api/uploads/chunk", {
                method: "PUT",
                headers: {
                  "x-upload-uri": uploadUri,
                  "x-case-id": task.caseId,
                  ...(task.folderId ? { "x-folder-id": task.folderId } : {}),
                  "x-file-mime-type":
                    task.file.type || "application/octet-stream",
                  "content-range": contentRange,
                },
                body: chunkBlob,
              });

              if (!chunkRes.ok) {
                const errData = await chunkRes.json().catch(() => ({}));
                throw new Error(errData.error || `HTTP ${chunkRes.status}`);
              }

              chunkResult = (await chunkRes.json()) as { completed: boolean };
              break;
            } catch (err) {
              lastErr = err instanceof Error ? err : new Error("Chunk failed");
              attempt++;
              if (attempt < MAX_CHUNK_RETRIES) {
                await new Promise((r) => setTimeout(r, 1000 * attempt));
              }
            }
          }

          if (!chunkResult) {
            throw lastErr || new Error("Upload failed after retries.");
          }

          const elapsedSec = Math.max(
            (performance.now() - chunkStart) / 1000,
            0.05
          );
          const speed = (end - offset) / elapsedSec;
          offset = end;

          onUpdateTask(task.id, {
            uploadedBytes: offset,
            speedBytesPerSec: speed,
          });

          if (chunkResult.completed) {
            onUpdateTask(task.id, {
              status: "completed",
              uploadedBytes: total,
              speedBytesPerSec: 0,
            });
            onUploadCompleted();
            return;
          }
        }
      } catch (err) {
        onUpdateTask(task.id, {
          status: "error",
          speedBytesPerSec: 0,
          error: err instanceof Error ? err.message : "Upload failed.",
        });
      } finally {
        activeWorkersRef.current.delete(task.id);
      }
    },
    [onUpdateTask, onUploadCompleted]
  );

  useEffect(() => {
    for (const task of tasks) {
      if (task.status === "queued" && !activeWorkersRef.current.has(task.id)) {
        void runUpload(task);
      }
    }
  }, [tasks, runUpload]);

  if (tasks.length === 0) return null;

  const activeCount = tasks.filter(
    (t) => t.status === "uploading" || t.status === "queued"
  ).length;

  return (
    <div className="fixed bottom-4 right-4 z-40 w-full max-w-md rounded-xl border border-zinc-200 bg-white shadow-sm overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 bg-[#fafaf9] border-b border-zinc-200">
        <div className="flex items-center gap-2">
          <UploadCloud className="w-4 h-4 text-[#679dcf]" />
          <span className="text-xs font-medium text-zinc-800">
            {activeCount > 0
              ? `Uploading ${activeCount} file${activeCount > 1 ? "s" : ""}...`
              : `Uploads (${tasks.length})`}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {tasks.some((t) => t.status === "completed") && (
            <button
              onClick={onClearCompleted}
              className="text-[11px] text-[#679dcf] hover:underline cursor-pointer"
            >
              Clear done
            </button>
          )}
          <button
            onClick={() => setCollapsed((c) => !c)}
            className="p-1 text-zinc-500 hover:text-zinc-900 cursor-pointer"
            aria-label="Toggle upload drawer"
          >
            {collapsed ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="max-h-72 overflow-y-auto divide-y divide-zinc-100">
          {tasks.map((task) => {
            const pct =
              task.totalBytes > 0
                ? Math.min(
                    100,
                    Math.round((task.uploadedBytes / task.totalBytes) * 100)
                  )
                : task.status === "completed"
                ? 100
                : 0;

            return (
              <div key={task.id} className="px-4 py-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-zinc-800 truncate">
                    {task.file.name}
                  </span>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {task.status === "uploading" && (
                      <button
                        onClick={() => {
                          pausedSetRef.current.add(task.id);
                        }}
                        title="Pause"
                        className="p-1 rounded text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 cursor-pointer"
                      >
                        <Pause className="w-3.5 h-3.5" />
                      </button>
                    )}

                    {(task.status === "paused" || task.status === "error") && (
                      <button
                        onClick={() => void runUpload(task)}
                        title={task.status === "paused" ? "Resume" : "Retry"}
                        className="p-1 rounded text-[#679dcf] hover:bg-zinc-100 cursor-pointer"
                      >
                        {task.status === "paused" ? (
                          <Play className="w-3.5 h-3.5" />
                        ) : (
                          <RotateCcw className="w-3.5 h-3.5" />
                        )}
                      </button>
                    )}

                    {task.status === "completed" && (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    )}

                    {task.status === "error" && (
                      <AlertCircle className="w-3.5 h-3.5 text-red-500" />
                    )}

                    <button
                      onClick={() => {
                        pausedSetRef.current.add(task.id);
                        onRemoveTask(task.id);
                      }}
                      title="Dismiss"
                      className="p-1 rounded text-zinc-400 hover:text-zinc-700 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="w-full h-1.5 bg-zinc-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all ${
                      task.status === "error"
                        ? "bg-red-500"
                        : task.status === "completed"
                        ? "bg-emerald-500"
                        : "bg-[#679dcf]"
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>

                <div className="flex items-center justify-between text-[11px] text-[#9fa2a6] font-mono">
                  <span>
                    {formatBytes(task.uploadedBytes)} /{" "}
                    {formatBytes(task.totalBytes)} ({pct}%)
                  </span>
                  <span>
                    {task.status === "uploading" && task.speedBytesPerSec > 0
                      ? `${formatBytes(task.speedBytesPerSec)}/s`
                      : task.status === "paused"
                      ? "Paused"
                      : task.status === "completed"
                      ? "Complete"
                      : task.status === "error"
                      ? task.error || "Error"
                      : "Queued"}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
