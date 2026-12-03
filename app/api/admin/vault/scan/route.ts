import { NextResponse } from "next/server";
import { requireApiSession, logAudit } from "@/lib/session";
import { scanRootAndImportCases } from "@/lib/drive";

export async function POST() {
  const session = await requireApiSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (session.user.role !== "admin") {
    return NextResponse.json(
      { error: "Only administrators can scan the Google Drive vault root." },
      { status: 403 }
    );
  }

  try {
    const result = await scanRootAndImportCases();

    await logAudit({
      userId: session.user.id,
      userEmail: session.user.email,
      action: "SYNC_DRIVE",
      targetName: "Vault Root Scan",
      details: result,
    });

    return NextResponse.json(result);
  } catch (err) {
    console.error("Vault root scan error:", err);
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to scan Google Drive vault root.",
      },
      { status: 502 }
    );
  }
}
