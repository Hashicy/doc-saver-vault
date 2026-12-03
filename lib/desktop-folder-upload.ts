export interface DesktopFileWithPath {
  file: File;
  relativePath: string; // e.g. "CaseA/Subfolder/doc.pdf"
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
    return results;
  }

  async function readEntry(entry: FileSystemEntry, prefix: string): Promise<void> {
    if (entry.isFile) {
      const fileEntry = entry as FileSystemFileEntry;
      const file = await new Promise<File>((resolve, reject) => {
        fileEntry.file(resolve, reject);
      });
      // Skip hidden OS metadata files like .DS_Store
      if (file.name === ".DS_Store") return;
      results.push({
        file,
        relativePath: prefix ? `${prefix}/${file.name}` : file.name,
      });
    } else if (entry.isDirectory) {
      const dirEntry = entry as FileSystemDirectoryEntry;
      const reader = dirEntry.createReader();
      const allEntries: FileSystemEntry[] = [];

      // readEntries may return batches of 100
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

  return results;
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
