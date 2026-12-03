import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireApiSession, logAudit } from "@/lib/session";
import { getUserCasePermission } from "@/lib/permissions";
import { deleteDriveFile, ForbiddenDrivePathError } from "@/lib/drive";

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ caseId: string; folderId: string }> }
) {
  const session = await requireApiSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { caseId, folderId } = await context.params;

  const folder = await prisma.folder.findFirst({
    where: { id: folderId, caseId },
    select: {
      id: true,
      name: true,
      driveFolderId: true,
      case: { select: { totalSizeBytes: true } },
    },
  });

  if (!folder) {
    return NextResponse.json({ error: "Folder not found." }, { status: 404 });
  }

  const perm = await getUserCasePermission({
    userId: session.user.id,
    role: session.user.role,
    caseId,
    folderId,
  });

  if (perm !== "EDITOR") {
    return NextResponse.json(
      { error: "Editor permission is required to delete folders." },
      { status: 403 }
    );
  }

  try {
    // Collect all descendant folder IDs to calculate total freed bytes
    const allCaseFolders = await prisma.folder.findMany({
      where: { caseId },
      select: { id: true, parentId: true },
    });

    const childrenByParent = new Map<string, string[]>();
    for (const f of allCaseFolders) {
      if (f.parentId) {
        const list = childrenByParent.get(f.parentId) ?? [];
        list.push(f.id);
        childrenByParent.set(f.parentId, list);
      }
    }

    const subtreeIds: string[] = [];
    const queue = [folderId];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      subtreeIds.push(curr);
      for (const child of childrenByParent.get(curr) ?? []) {
        queue.push(child);
      }
    }

    const sizeAgg = await prisma.fileItem.aggregate({
      where: { caseId, folderId: { in: subtreeIds } },
      _sum: { sizeBytes: true },
    });
    const removedBytes = sizeAgg._sum.sizeBytes ?? BigInt(0);
    const nextCaseBytes =
      folder.case.totalSizeBytes > removedBytes
        ? folder.case.totalSizeBytes - removedBytes
        : BigInt(0);

    await deleteDriveFile(folder.driveFolderId);

    await prisma.$transaction([
      prisma.folder.delete({ where: { id: folder.id } }),
      prisma.case.update({
        where: { id: caseId },
        data: { totalSizeBytes: nextCaseBytes },
      }),
    ]);

    await logAudit({
      userId: session.user.id,
      userEmail: session.user.email,
      action: "DELETE_FILE",
      caseId,
      folderId: folder.id,
      targetName: folder.name,
      details: { type: "folder", removedBytes: removedBytes.toString() },
    });

    return NextResponse.json({ deleted: true });
  } catch (err) {
    if (err instanceof ForbiddenDrivePathError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    console.error("Delete folder error:", err);
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to delete folder.",
      },
      { status: 502 }
    );
  }
}
