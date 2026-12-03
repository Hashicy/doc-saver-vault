import { NextRequest, NextResponse } from "next/server";
import { requireApiSession, logAudit } from "@/lib/session";
import { syncCaseWithDrive, ForbiddenDrivePathError } from "@/lib/drive";
import { prisma } from "@/lib/prisma";

export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ caseId: string }> }
) {
  const session = await requireApiSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (session.user.role !== "admin") {
    return NextResponse.json(
      { error: "Only administrators can sync cases with Google Drive." },
      { status: 403 }
    );
  }

  const { caseId } = await context.params;
  const caseRecord = await prisma.case.findUnique({
    where: { id: caseId },
    select: { id: true, caseNumber: true, title: true },
  });

  if (!caseRecord) {
    return NextResponse.json({ error: "Case not found." }, { status: 404 });
  }

  try {
    const result = await syncCaseWithDrive(caseId);

    await logAudit({
      userId: session.user.id,
      userEmail: session.user.email,
      action: "SYNC_DRIVE",
      caseId,
      targetName: `${caseRecord.caseNumber} — ${caseRecord.title}`,
      details: {
        foldersSynced: result.foldersSynced,
        filesSynced: result.filesSynced,
        totalSizeBytes: result.totalSizeBytes.toString(),
      },
    });

    return NextResponse.json({
      foldersSynced: result.foldersSynced,
      filesSynced: result.filesSynced,
      totalSizeBytes: result.totalSizeBytes.toString(),
    });
  } catch (err) {
    if (err instanceof ForbiddenDrivePathError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    console.error("Sync with Drive error:", err);
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to sync case with Drive.",
      },
      { status: 502 }
    );
  }
}
