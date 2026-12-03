import { Readable } from "node:stream";
import { NextRequest, NextResponse } from "next/server";
import JSZip from "jszip";
import { prisma } from "@/lib/prisma";
import { requireApiSession, logAudit } from "@/lib/session";
import { getUserCasePermission } from "@/lib/permissions";
import {
  assertDescendantOfRoot,
  createDriveFolder,
  deleteDriveFile,
  getDriveClient,
  getDriveFileStream,
  isSharedDriveMode,
  ForbiddenDrivePathError,
} from "@/lib/drive";
import { inferMimeTypeFromName } from "@/lib/desktop-folder-upload";

interface ExtractedEntry {
  dirSegments: string[];
  fileName: string;
  buffer: Buffer;
}

async function collectZipEntries(
  zipBuffer: Buffer,
  zipFileName: string,
  parentSegments: string[] = []
): Promise<ExtractedEntry[]> {
  const zip = await JSZip.loadAsync(zipBuffer);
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
    if (cleanPath) {
      rawEntries.push({ entry, cleanPath });
    }
  }

  if (rawEntries.length === 0) return [];

  const topSegments = new Set(
    rawEntries.map((r) => {
      const parts = r.cleanPath.split("/").filter(Boolean);
      return parts.length > 1 ? parts[0] : "";
    })
  );
  const hasSingleTopFolder =
    topSegments.size === 1 && !topSegments.has("");

  const zipFolderName = zipFileName.replace(/\.zip$/i, "").trim() || "archive";
  const baseSegments = hasSingleTopFolder
    ? parentSegments
    : [...parentSegments, zipFolderName];

  const results: ExtractedEntry[] = [];

  for (const { entry, cleanPath } of rawEntries) {
    const parts = cleanPath.split("/").filter(Boolean);
    const fileName = parts[parts.length - 1];
    if (!fileName) continue;

    const entryDirs = parts.slice(0, -1);
    const nodeBuffer = await entry.async("nodebuffer");

    if (fileName.toLowerCase().endsWith(".zip")) {
      const nested = await collectZipEntries(nodeBuffer, fileName, [
        ...baseSegments,
        ...entryDirs,
      ]);
      results.push(...nested);
    } else {
      results.push({
        dirSegments: [...baseSegments, ...entryDirs],
        fileName,
        buffer: nodeBuffer,
      });
    }
  }

  return results;
}

export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ fileId: string }> }
) {
  const session = await requireApiSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { fileId } = await context.params;
  const fileItem = await prisma.fileItem.findUnique({
    where: { id: fileId },
    include: {
      case: { select: { id: true, driveFolderId: true, totalSizeBytes: true } },
    },
  });

  if (!fileItem) {
    return NextResponse.json({ error: "File not found." }, { status: 404 });
  }

  const perm = await getUserCasePermission({
    userId: session.user.id,
    role: session.user.role,
    caseId: fileItem.caseId,
    folderId: fileItem.folderId,
  });

  if (perm !== "EDITOR") {
    return NextResponse.json(
      { error: "Editor permission is required to extract ZIP archives." },
      { status: 403 }
    );
  }

  if (
    !fileItem.name.toLowerCase().endsWith(".zip") &&
    !fileItem.mimeType.toLowerCase().includes("zip")
  ) {
    return NextResponse.json(
      { error: "Selected file is not a ZIP archive." },
      { status: 400 }
    );
  }

  try {
    await assertDescendantOfRoot(fileItem.driveFileId);

    const { stream } = await getDriveFileStream(fileItem.driveFileId);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const zipBuffer = Buffer.concat(chunks);
    const entries = await collectZipEntries(zipBuffer, fileItem.name);

    let baseDriveFolderId = fileItem.case.driveFolderId;
    if (fileItem.folderId) {
      const parentFolder = await prisma.folder.findUnique({
        where: { id: fileItem.folderId },
        select: { driveFolderId: true },
      });
      if (parentFolder) {
        baseDriveFolderId = parentFolder.driveFolderId;
      }
    }

    const existingFolders = await prisma.folder.findMany({
      where: { caseId: fileItem.caseId },
      select: { id: true, name: true, parentId: true, driveFolderId: true },
    });

    const folderCache = new Map<string, { id: string; driveFolderId: string }>();
    for (const f of existingFolders) {
      folderCache.set(`${f.parentId ?? "root"}:${f.name}`, {
        id: f.id,
        driveFolderId: f.driveFolderId,
      });
    }

    async function ensureFolder(
      segments: string[]
    ): Promise<{ id: string | null; driveFolderId: string }> {
      let currentDbId = fileItem!.folderId;
      let currentDriveId = baseDriveFolderId;

      for (const rawSeg of segments) {
        const seg = rawSeg.trim();
        if (!seg) continue;
        const key = `${currentDbId ?? "root"}:${seg}`;
        const hit = folderCache.get(key);
        if (hit) {
          currentDbId = hit.id;
          currentDriveId = hit.driveFolderId;
          continue;
        }

        const driveFolder = await createDriveFolder(seg, currentDriveId);
        const created = await prisma.folder.create({
          data: {
            name: driveFolder.name,
            driveFolderId: driveFolder.id,
            caseId: fileItem!.caseId,
            parentId: currentDbId,
          },
        });
        folderCache.set(key, { id: created.id, driveFolderId: created.driveFolderId });
        currentDbId = created.id;
        currentDriveId = created.driveFolderId;
      }

      return { id: currentDbId, driveFolderId: currentDriveId };
    }

    const drive = getDriveClient();
    const supportsAllDrives = isSharedDriveMode();
    let extractedCount = 0;
    let addedBytes = BigInt(0);

    for (const item of entries) {
      const target = await ensureFolder(item.dirSegments);
      const mimeType = inferMimeTypeFromName(item.fileName);

      const uploaded = await drive.files.create({
        supportsAllDrives,
        fields: "id, name, mimeType, size, modifiedTime",
        requestBody: {
          name: item.fileName,
          parents: [target.driveFolderId],
        },
        media: {
          mimeType,
          body: Readable.from(item.buffer),
        },
      });

      if (!uploaded.data.id) continue;

      const sizeBytes = BigInt(uploaded.data.size ?? item.buffer.length);
      addedBytes += sizeBytes;
      extractedCount++;

      await prisma.fileItem.upsert({
        where: { driveFileId: uploaded.data.id },
        create: {
          name: uploaded.data.name || item.fileName,
          mimeType: uploaded.data.mimeType || mimeType,
          sizeBytes,
          driveFileId: uploaded.data.id,
          caseId: fileItem.caseId,
          folderId: target.id,
          uploadedById: session.user.id,
          driveModifiedAt: uploaded.data.modifiedTime
            ? new Date(uploaded.data.modifiedTime)
            : new Date(),
        },
        update: {
          name: uploaded.data.name || item.fileName,
          mimeType: uploaded.data.mimeType || mimeType,
          sizeBytes,
          folderId: target.id,
        },
      });
    }

    await deleteDriveFile(fileItem.driveFileId);
    await prisma.fileItem.delete({ where: { id: fileItem.id } });

    const nextTotal =
      fileItem.case.totalSizeBytes > fileItem.sizeBytes
        ? fileItem.case.totalSizeBytes - fileItem.sizeBytes + addedBytes
        : addedBytes;

    await prisma.case.update({
      where: { id: fileItem.caseId },
      data: { totalSizeBytes: nextTotal },
    });

    await logAudit({
      userId: session.user.id,
      userEmail: session.user.email,
      action: "UPLOAD_FILE",
      caseId: fileItem.caseId,
      folderId: fileItem.folderId,
      targetName: `Extracted ${fileItem.name} (${extractedCount} files)`,
    });

    return NextResponse.json({ extractedCount });
  } catch (err) {
    if (err instanceof ForbiddenDrivePathError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    console.error("Extract ZIP error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to extract ZIP." },
      { status: 502 }
    );
  }
}
