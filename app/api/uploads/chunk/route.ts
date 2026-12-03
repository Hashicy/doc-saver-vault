import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireApiSession, logAudit } from "@/lib/session";
import { getUserCasePermission } from "@/lib/permissions";
import { forwardResumableChunk } from "@/lib/drive";

export async function PUT(request: NextRequest) {
  const session = await requireApiSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const uploadUri = request.headers.get("x-upload-uri");
  const caseId = request.headers.get("x-case-id");
  const folderId = request.headers.get("x-folder-id") || null;
  const contentRange = request.headers.get("content-range") || "";
  const contentLength = request.headers.get("content-length") || "0";
  const contentType =
    request.headers.get("x-file-mime-type") ||
    request.headers.get("content-type") ||
    "application/octet-stream";

  if (!uploadUri || !caseId) {
    return NextResponse.json(
      { error: "Missing x-upload-uri or x-case-id headers." },
      { status: 400 }
    );
  }

  const perm = await getUserCasePermission({
    userId: session.user.id,
    role: session.user.role,
    caseId,
    folderId,
  });

  if (perm !== "EDITOR") {
    return NextResponse.json(
      { error: "Editor permission is required to upload files." },
      { status: 403 }
    );
  }

  try {
    const result = await forwardResumableChunk({
      uploadUri,
      body: request.body,
      contentRange,
      contentLength,
      contentType,
    });

    if (!result.completed) {
      return NextResponse.json(
        {
          completed: false,
          range: result.rangeHeader ?? null,
        },
        { status: 200 }
      );
    }

    const driveFile = result.file!;
    const sizeBytes = BigInt(driveFile.size);

    const fileRecord = await prisma.fileItem.upsert({
      where: { driveFileId: driveFile.id },
      create: {
        name: driveFile.name,
        mimeType: driveFile.mimeType,
        sizeBytes,
        driveFileId: driveFile.id,
        caseId,
        folderId,
        uploadedById: session.user.id,
        driveModifiedAt: driveFile.modifiedTime
          ? new Date(driveFile.modifiedTime)
          : new Date(),
      },
      update: {
        name: driveFile.name,
        mimeType: driveFile.mimeType,
        sizeBytes,
        folderId,
        uploadedById: session.user.id,
        driveModifiedAt: driveFile.modifiedTime
          ? new Date(driveFile.modifiedTime)
          : new Date(),
      },
    });

    await prisma.case.update({
      where: { id: caseId },
      data: {
        totalSizeBytes: { increment: sizeBytes },
      },
    });

    await logAudit({
      userId: session.user.id,
      userEmail: session.user.email,
      action: "UPLOAD_FILE",
      caseId,
      fileId: fileRecord.id,
      folderId,
      targetName: fileRecord.name,
      details: { sizeBytes: driveFile.size, mimeType: driveFile.mimeType },
    });

    return NextResponse.json({
      completed: true,
      file: {
        id: fileRecord.id,
        name: fileRecord.name,
        mimeType: fileRecord.mimeType,
        sizeBytes: fileRecord.sizeBytes.toString(),
      },
    });
  } catch (err) {
    console.error("Resumable chunk error:", err);
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to upload file chunk.",
      },
      { status: 502 }
    );
  }
}
