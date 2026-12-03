import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireApiSession, logAudit } from "@/lib/session";
import { getUserCasePermission } from "@/lib/permissions";
import { createDriveFolder, ForbiddenDrivePathError } from "@/lib/drive";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ caseId: string }> }
) {
  const session = await requireApiSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { caseId } = await context.params;
  let body: { name?: string; parentFolderId?: string | null };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const folderName = body.name?.trim();
  const parentFolderId = body.parentFolderId ?? null;

  if (!folderName) {
    return NextResponse.json(
      { error: "Folder name is required." },
      { status: 400 }
    );
  }

  const perm = await getUserCasePermission({
    userId: session.user.id,
    role: session.user.role,
    caseId,
    folderId: parentFolderId,
  });

  if (perm !== "EDITOR") {
    return NextResponse.json(
      { error: "Editor permission is required to create folders." },
      { status: 403 }
    );
  }

  let parentDriveFolderId: string;
  if (parentFolderId) {
    const parent = await prisma.folder.findFirst({
      where: { id: parentFolderId, caseId },
      select: { driveFolderId: true },
    });
    if (!parent) {
      return NextResponse.json(
        { error: "Parent folder not found." },
        { status: 404 }
      );
    }
    parentDriveFolderId = parent.driveFolderId;
  } else {
    const caseRecord = await prisma.case.findUnique({
      where: { id: caseId },
      select: { driveFolderId: true },
    });
    if (!caseRecord) {
      return NextResponse.json({ error: "Case not found." }, { status: 404 });
    }
    parentDriveFolderId = caseRecord.driveFolderId;
  }

  try {
    const driveFolder = await createDriveFolder(folderName, parentDriveFolderId);

    const created = await prisma.folder.create({
      data: {
        name: driveFolder.name,
        driveFolderId: driveFolder.id,
        caseId,
        parentId: parentFolderId,
      },
    });

    await logAudit({
      userId: session.user.id,
      userEmail: session.user.email,
      action: "CREATE_FOLDER",
      caseId,
      folderId: created.id,
      targetName: created.name,
    });

    return NextResponse.json({ folder: created }, { status: 201 });
  } catch (err) {
    if (err instanceof ForbiddenDrivePathError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    console.error("Create folder error:", err);
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to create folder in Drive.",
      },
      { status: 502 }
    );
  }
}
