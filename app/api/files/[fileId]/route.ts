import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireApiSession, logAudit } from "@/lib/session";
import { getUserCasePermission } from "@/lib/permissions";
import {
  deleteDriveFile,
  ForbiddenDrivePathError,
  moveDriveFile,
} from "@/lib/drive";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ fileId: string }> }
) {
  const session = await requireApiSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { fileId } = await context.params;
  let body: { targetFolderId?: string | null };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const targetFolderId = body.targetFolderId ?? null;

  const fileItem = await prisma.fileItem.findUnique({
    where: { id: fileId },
    include: {
      case: { select: { id: true, driveFolderId: true } },
    },
  });

  if (!fileItem) {
    return NextResponse.json({ error: "File not found" }, { status: 404 });
  }

  if (fileItem.folderId === targetFolderId) {
    return NextResponse.json({ file: { id: fileItem.id, folderId: targetFolderId } });
  }

  const sourcePerm = await getUserCasePermission({
    userId: session.user.id,
    role: session.user.role,
    caseId: fileItem.caseId,
    folderId: fileItem.folderId,
  });

  const targetPerm = await getUserCasePermission({
    userId: session.user.id,
    role: session.user.role,
    caseId: fileItem.caseId,
    folderId: targetFolderId,
  });

  if (sourcePerm !== "EDITOR" || targetPerm !== "EDITOR") {
    return NextResponse.json(
      { error: "Editor permission is required on both source and destination." },
      { status: 403 }
    );
  }

  let targetDriveFolderId = fileItem.case.driveFolderId;
  let targetFolderName = "Case Root";

  if (targetFolderId) {
    const folder = await prisma.folder.findFirst({
      where: { id: targetFolderId, caseId: fileItem.caseId },
      select: { id: true, name: true, driveFolderId: true },
    });
    if (!folder) {
      return NextResponse.json(
        { error: "Destination folder not found in this case." },
        { status: 404 }
      );
    }
    targetDriveFolderId = folder.driveFolderId;
    targetFolderName = folder.name;
  }

  try {
    await moveDriveFile(fileItem.driveFileId, targetDriveFolderId);

    const updated = await prisma.fileItem.update({
      where: { id: fileItem.id },
      data: { folderId: targetFolderId },
    });

    await logAudit({
      userId: session.user.id,
      userEmail: session.user.email,
      action: "MOVE_FILE",
      caseId: fileItem.caseId,
      fileId: fileItem.id,
      folderId: targetFolderId,
      targetName: fileItem.name,
      details: {
        fromFolderId: fileItem.folderId,
        toFolderId: targetFolderId,
        toFolderName: targetFolderName,
      },
    });

    return NextResponse.json({
      file: { id: updated.id, folderId: updated.folderId },
    });
  } catch (err) {
    if (err instanceof ForbiddenDrivePathError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    console.error("Move file error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to move file." },
      { status: 502 }
    );
  }
}

export async function DELETE(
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
      case: { select: { id: true, totalSizeBytes: true } },
    },
  });

  if (!fileItem) {
    return NextResponse.json({ error: "File not found" }, { status: 404 });
  }

  const perm = await getUserCasePermission({
    userId: session.user.id,
    role: session.user.role,
    caseId: fileItem.caseId,
    folderId: fileItem.folderId,
  });

  if (perm !== "EDITOR") {
    return NextResponse.json(
      { error: "Editor permission is required to delete files." },
      { status: 403 }
    );
  }

  try {
    await deleteDriveFile(fileItem.driveFileId);

    const nextSize =
      fileItem.case.totalSizeBytes > fileItem.sizeBytes
        ? fileItem.case.totalSizeBytes - fileItem.sizeBytes
        : BigInt(0);

    await prisma.$transaction([
      prisma.fileItem.delete({ where: { id: fileItem.id } }),
      prisma.case.update({
        where: { id: fileItem.caseId },
        data: { totalSizeBytes: nextSize },
      }),
    ]);

    await logAudit({
      userId: session.user.id,
      userEmail: session.user.email,
      action: "DELETE_FILE",
      caseId: fileItem.caseId,
      fileId: fileItem.id,
      folderId: fileItem.folderId,
      targetName: fileItem.name,
      details: { sizeBytes: fileItem.sizeBytes.toString() },
    });

    return NextResponse.json({ deleted: true });
  } catch (err) {
    if (err instanceof ForbiddenDrivePathError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    console.error("Delete file error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to delete file." },
      { status: 502 }
    );
  }
}
