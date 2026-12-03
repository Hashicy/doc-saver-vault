import JSZip from "jszip";

export interface DesktopFileWithPath {
  file: File;
  relativePath: string; // e.g. "CaseA/Subfolder/doc.pdf"
}

const MIME_BY_EXT: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  tif: "image/tiff",
  tiff: "image/tiff",
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  json: "application/json",
  xml: "application/xml",
  html: "text/html",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  mp4: "video/mp4",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  wav: "audio/wav",
};

export function inferMimeTypeFromName(fileName: string): string {
  const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
  return MIME_BY_EXT[ext] || "application/octet-stream";
}

function isZipFile(file: File): boolean {
  const m = file.type.toLowerCase();
  return (
    file.name.toLowerCase().endsWith(".zip") ||
    m.includes("zip")
  );
}

/**
 * Extracts all non-junk entries from a .zip File into DesktopFileWithPath items,
 * always resolving into a folder (using the zip's name when entries are flat/multi-root)
 * and recursively extracting any nested .zip files.
 */
export async function expandZipFile(
  zipFile: File,
  parentPrefix = ""
): Promise<DesktopFileWithPath[]> {
  const zip = await JSZip.loadAsync(zipFile);
  const rawEntries: { entry: JSZip.JSZipObject; cleanPath: string }[] = [];

  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    if (
      entry.name.startsWith("__MACOSX/") ||
      entry.name.includes("/__MACOSX/") ||
      entry.name.endsWith(".DS_Store") ||
      entry.name.split("/").pop()?.startsWith("._")
    ) {
      continue;
    }
    const cleanPath = entry.name.replace(/^\/+/, "");
    if (!cleanPath) continue;
    rawEntries.push({ entry, cleanPath });
  }

  if (rawEntries.length === 0) return [];

  // Check if all entries already share a single top-level folder
  const topSegments = new Set(
    rawEntries.map((r) => {
      const parts = r.cleanPath.split("/").filter(Boolean);
      return parts.length > 1 ? parts[0] : "";
    })
  );
  const hasSingleTopFolder =
    topSegments.size === 1 && !topSegments.has("");

  const zipFolderName = zipFile.name.replace(/\.zip$/i, "").trim() || "archive";
  const effectivePrefix = hasSingleTopFolder
    ? parentPrefix
    : parentPrefix
    ? `${parentPrefix}/${zipFolderName}`
    : zipFolderName;

  const extracted: DesktopFileWithPath[] = [];

  for (const { entry, cleanPath } of rawEntries) {
    const blob = await entry.async("blob");
    const fileName = cleanPath.split("/").pop() || cleanPath;
    const mimeType = inferMimeTypeFromName(fileName);
    const resolvedFile = new File([blob], fileName, { type: mimeType });

    const relativePath = effectivePrefix
      ? `${effectivePrefix}/${cleanPath}`
      : cleanPath;

    if (isZipFile(resolvedFile)) {
      const parts = relativePath.split("/").filter(Boolean);
      const nestedPrefix = parts.length > 1 ? parts.slice(0, -1).join("/") : "";
      const nested = await expandZipFile(resolvedFile, nestedPrefix);
      extracted.push(...nested);
    } else {
      extracted.push({ file: resolvedFile, relativePath });
    }
  }

  return extracted;
}

/**
 * Automatically expands any .zip files in a list of DesktopFileWithPath items
 * into their underlying PDFs, images, documents, and folders.
 */
export async function expandFilesAndZips(
  items: DesktopFileWithPath[]
): Promise<DesktopFileWithPath[]> {
  const resolved: DesktopFileWithPath[] = [];

  for (const item of items) {
    if (item.file.name === ".DS_Store") continue;

    if (isZipFile(item.file)) {
      const parts = item.relativePath.split("/").filter(Boolean);
      const parentPrefix = parts.length > 1 ? parts.slice(0, -1).join("/") : "";
      const innerItems = await expandZipFile(item.file, parentPrefix);
      resolved.push(...innerItems);
    } else {
      resolved.push(item);
    }
  }

  return resolved;
}

/**
 * Recursively extracts files and their relative paths from a drag-and-drop DataTransfer.
 */
export async function extractDroppedItems(
  dataTransfer: DataTransfer
): Promise<DesktopFileWithPath[]> {
  const results: DesktopFileWithPath[] = [];
  const items = Array.from(dataTransfer.items ?? []);

  const entries = items
    .map((item) => item.webkitGetAsEntry?.())
    .filter((entry): entry is FileSystemEntry => Boolean(entry));

  if (entries.length === 0) {
    for (const f of Array.from(dataTransfer.files ?? [])) {
      results.push({
        file: f,
        relativePath: f.webkitRelativePath || f.name,
      });
    }
    return expandFilesAndZips(results);
  }

  async function readEntry(entry: FileSystemEntry, prefix: string): Promise<void> {
    if (entry.isFile) {
      const fileEntry = entry as FileSystemFileEntry;
      const file = await new Promise<File>((resolve, reject) => {
        fileEntry.file(resolve, reject);
      });
      if (file.name === ".DS_Store") return;
      results.push({
        file,
        relativePath: prefix ? `${prefix}/${file.name}` : file.name,
      });
    } else if (entry.isDirectory) {
      const dirEntry = entry as FileSystemDirectoryEntry;
      const reader = dirEntry.createReader();
      const allEntries: FileSystemEntry[] = [];

      while (true) {
        const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => {
          reader.readEntries(resolve, reject);
        });
        if (batch.length === 0) break;
        allEntries.push(...batch);
      }

      const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
      for (const child of allEntries) {
        await readEntry(child, nextPrefix);
      }
    }
  }

  for (const entry of entries) {
    await readEntry(entry, "");
  }

  return expandFilesAndZips(results);
}

/**
 * Ensures a nested folder path exists inside a Case, creating missing folders sequentially
 * and caching created folder IDs in `folderCache`.
 */
export async function ensureFolderPathInCase(params: {
  caseId: string;
  baseFolderId: string | null;
  segments: string[];
  existingFolders: { id: string; name: string; parentId: string | null }[];
  folderCache: Map<string, string>;
}): Promise<string | null> {
  let parentId = params.baseFolderId;

  for (const rawSegment of params.segments) {
    const segment = rawSegment.trim();
    if (!segment) continue;

    const cacheKey = `${params.caseId}:${parentId ?? "root"}:${segment}`;
    const cached = params.folderCache.get(cacheKey);
    if (cached) {
      parentId = cached;
      continue;
    }

    const existing = params.existingFolders.find(
      (f) => f.parentId === parentId && f.name === segment
    );
    if (existing) {
      params.folderCache.set(cacheKey, existing.id);
      parentId = existing.id;
      continue;
    }

    const res = await fetch(`/api/cases/${params.caseId}/folders`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: segment,
        parentFolderId: parentId,
      }),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `Failed to create folder "${segment}".`);
    }

    const data = (await res.json()) as {
      folder: { id: string; name: string; parentId: string | null };
    };
    params.existingFolders.push(data.folder);
    params.folderCache.set(cacheKey, data.folder.id);
    parentId = data.folder.id;
  }

  return parentId;
}
