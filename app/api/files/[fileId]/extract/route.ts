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
    !fileItem.mimeType.includes("zip")
  ) {
    return NextResponse.json(
      { error: "Selected file is not a ZIP archive." },
      { status: 400 }
    );
  }

  try {
    await assertDescendantOfRoot(fileItem.driveFileId);

    // Stream ZIP bytes into memory (zero local disk storage)
    const { stream } = await getDriveFileStream(fileItem.driveFileId);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const zipBuffer = Buffer.concat(chunks);
    const zip = await JSZip.loadAsync(zipBuffer);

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

      const cleanParts = entry.name.split("/").filter(Boolean);
      const fileName = cleanParts[cleanParts.length - 1];
      if (!fileName) continue;

      const dirSegments = cleanParts.slice(0, -1);
      const target = await ensureFolder(dirSegments);
      const mimeType = inferMimeTypeFromName(fileName);
      const nodeBuffer = await entry.async("nodebuffer");

      const uploaded = await drive.files.create({
        supportsAllDrives,
        fields: "id, name, mimeType, size, modifiedTime",
        requestBody: {
          name: fileName,
          parents: [target.driveFolderId],
        },
        media: {
          mimeType,
          body: Readable.from(nodeBuffer),
        },
      });

      if (!uploaded.data.id) continue;

      const sizeBytes = BigInt(uploaded.data.size ?? nodeBuffer.length);
      addedBytes += sizeBytes;
      extractedCount++;

      await prisma.fileItem.upsert({
        where: { driveFileId: uploaded.data.id },
        create: {
          name: uploaded.data.name || fileName,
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
          name: uploaded.data.name || fileName,
          mimeType: uploaded.data.mimeType || mimeType,
          sizeBytes,
          folderId: target.id,
        },
      });
    }

    // Move the original .zip to Drive Trash and remove its DB record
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
