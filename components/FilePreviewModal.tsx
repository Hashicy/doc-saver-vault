"use client";

import { useEffect, useState } from "react";
import { X, Download, FileText, ExternalLink } from "lucide-react";
import { formatBytes, formatDateTime, getFileCategory } from "@/lib/format";

export interface ExplorerFileItem {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: string;
  folderId: string | null;
  tags: string[];
  driveModifiedAt: string | null;
  createdAt: string;
}

export function FilePreviewModal({
  file,
  onClose,
}: {
  file: ExplorerFileItem | null;
  onClose: () => void;
}) {
  const [textContent, setTextContent] = useState<string | null>(null);
  const [textLoading, setTextLoading] = useState(false);
  const [textError, setTextError] = useState<string | null>(null);

  useEffect(() => {
    if (!file) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [file, onClose]);

  useEffect(() => {
    if (!file) {
      setTextContent(null);
      setTextError(null);
      return;
    }

    const cat = getFileCategory(file.mimeType);
    if (cat !== "text") {
      setTextContent(null);
      return;
    }

    let cancelled = false;
    setTextLoading(true);
    setTextError(null);

    fetch(`/api/files/${file.id}/stream`)
      .then(async (res) => {
        if (!res.ok) throw new Error("Failed to load document preview.");
        return res.text();
      })
      .then((txt) => {
        if (!cancelled) {
          setTextContent(txt.slice(0, 200_000));
          setTextLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setTextError(err instanceof Error ? err.message : "Preview error");
          setTextLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [file]);

  if (!file) return null;

  const category = getFileCategory(file.mimeType);
  const streamUrl = `/api/files/${file.id}/stream`;
  const downloadUrl = `/api/files/${file.id}/stream?download=1`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-end bg-zinc-900/40 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl h-full bg-white border-l border-zinc-200 flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-zinc-200">
          <div className="min-w-0">
            <h2 className="font-serif-heading text-xl font-medium text-zinc-900 truncate">
              {file.name}
            </h2>
            <p className="text-xs text-[#9fa2a6] mt-0.5 font-mono">
              {formatBytes(file.sizeBytes)} · {file.mimeType} · Updated{" "}
              {formatDateTime(file.driveModifiedAt || file.createdAt)}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <a
              href={streamUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Open Tab
            </a>
            <a
              href={downloadUrl}
              className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800"
            >
              <Download className="w-3.5 h-3.5" />
              Download
            </a>
            <button
              onClick={onClose}
              aria-label="Close preview"
              className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto bg-[#fafaf9] p-4 flex items-center justify-center">
          {category === "pdf" && (
            <iframe
              src={streamUrl}
              title={file.name}
              className="w-full h-full rounded-lg border border-zinc-200 bg-white"
            />
          )}

          {category === "image" && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={streamUrl}
              alt={file.name}
              className="max-w-full max-h-full object-contain rounded-lg border border-zinc-200 bg-white"
            />
          )}

          {category === "video" && (
            <video
              src={streamUrl}
              controls
              className="max-w-full max-h-full rounded-lg border border-zinc-200 bg-black"
            />
          )}

          {category === "text" && (
            <div className="w-full h-full overflow-auto rounded-lg border border-zinc-200 bg-white p-6">
              {textLoading ? (
                <p className="text-sm text-[#9fa2a6]">Loading document...</p>
              ) : textError ? (
                <p className="text-sm text-red-600">{textError}</p>
              ) : (
                <pre className="text-xs font-mono text-zinc-800 whitespace-pre-wrap break-words leading-relaxed">
                  {textContent}
                </pre>
              )}
            </div>
          )}

          {category === "other" && (
            <div className="text-center max-w-sm bg-white border border-zinc-200 rounded-xl p-8">
              <FileText className="w-10 h-10 text-[#9fa2a6] mx-auto mb-3" />
              <p className="text-sm font-medium text-zinc-900">
                Inline preview unavailable
              </p>
              <p className="mt-1 text-xs text-[#9fa2a6]">
                Files of type <span className="font-mono">{file.mimeType}</span>{" "}
                cannot be rendered directly in the browser.
              </p>
              <a
                href={downloadUrl}
                className="mt-5 inline-flex items-center gap-2 rounded-lg bg-zinc-900 px-4 py-2 text-xs font-medium text-white hover:bg-zinc-800"
              >
                <Download className="w-3.5 h-3.5" />
                Download File ({formatBytes(file.sizeBytes)})
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
