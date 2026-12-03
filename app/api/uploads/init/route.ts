import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireApiSession } from "@/lib/session";
import { getUserCasePermission } from "@/lib/permissions";
import {
  createResumableUploadSession,
  ForbiddenDrivePathError,
} from "@/lib/drive";

export async function POST(request: NextRequest) {
  const session = await requireApiSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: {
    caseId?: string;
    folderId?: string | null;
    fileName?: string;
    mimeType?: string;
    fileSize?: number;
  };

  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const { caseId, folderId, fileName, mimeType, fileSize } = body;

  if (!caseId || !fileName || typeof fileSize !== "number" || fileSize < 0) {
    return NextResponse.json(
      { error: "caseId, fileName, and non-negative fileSize are required." },
      { status: 400 }
    );
  }

  const perm = await getUserCasePermission({
    userId: session.user.id,
    role: session.user.role,
    caseId,
    folderId: folderId ?? null,
  });

  if (perm !== "EDITOR") {
    return NextResponse.json(
      { error: "Editor permission is required to upload files." },
      { status: 403 }
    );
  }

  let targetDriveFolderId: string;

  if (folderId) {
    const folder = await prisma.folder.findFirst({
      where: { id: folderId, caseId },
      select: { driveFolderId: true },
    });
    if (!folder) {
      return NextResponse.json({ error: "Target folder not found." }, { status: 404 });
    }
    targetDriveFolderId = folder.driveFolderId;
  } else {
    const caseRecord = await prisma.case.findUnique({
      where: { id: caseId },
      select: { driveFolderId: true },
    });
    if (!caseRecord) {
      return NextResponse.json({ error: "Case not found." }, { status: 404 });
    }
    targetDriveFolderId = caseRecord.driveFolderId;
  }

  try {
    const uploadUri = await createResumableUploadSession({
      fileName,
      mimeType: mimeType || "application/octet-stream",
      fileSize,
      parentDriveFolderId: targetDriveFolderId,
    });

    return NextResponse.json({ uploadUri, targetDriveFolderId });
  } catch (err) {
    if (err instanceof ForbiddenDrivePathError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    console.error("Upload init error:", err);
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to initialize Google Drive upload.",
      },
      { status: 502 }
    );
  }
}
