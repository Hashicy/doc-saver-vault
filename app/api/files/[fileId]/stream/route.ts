import { Readable } from "node:stream";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireApiSession, logAudit } from "@/lib/session";
import { getUserCasePermission } from "@/lib/permissions";
import { ForbiddenDrivePathError, getDriveFileStream } from "@/lib/drive";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ fileId: string }> }
) {
  const session = await requireApiSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { fileId } = await context.params;
  const isDownload = request.nextUrl.searchParams.get("download") === "1";

  const fileItem = await prisma.fileItem.findUnique({
    where: { id: fileId },
    select: {
      id: true,
      name: true,
      mimeType: true,
      driveFileId: true,
      caseId: true,
      folderId: true,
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

  if (!perm) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const rangeHeader = request.headers.get("range");
    const driveStream = await getDriveFileStream(fileItem.driveFileId, rangeHeader);

    // Log audit only for initial request (or non-range requests) to avoid spam on PDF seeking
    if (!rangeHeader || rangeHeader.startsWith("bytes=0-")) {
      await logAudit({
        userId: session.user.id,
        userEmail: session.user.email,
        action: isDownload ? "DOWNLOAD_FILE" : "PREVIEW_FILE",
        caseId: fileItem.caseId,
        fileId: fileItem.id,
        folderId: fileItem.folderId,
        targetName: fileItem.name,
      });
    }

    const responseHeaders = new Headers();
    responseHeaders.set("Content-Type", driveStream.contentType || fileItem.mimeType);
    responseHeaders.set("Accept-Ranges", "bytes");
    responseHeaders.set("Cache-Control", "private, no-store");

    const safeName = encodeURIComponent(fileItem.name).replace(/['()]/g, escape);
    responseHeaders.set(
      "Content-Disposition",
      `${isDownload ? "attachment" : "inline"}; filename*=UTF-8''${safeName}`
    );

    if (driveStream.contentLength) {
      responseHeaders.set("Content-Length", driveStream.contentLength);
    }
    if (driveStream.contentRange) {
      responseHeaders.set("Content-Range", driveStream.contentRange);
    }

    const webStream = Readable.toWeb(driveStream.stream) as ReadableStream<Uint8Array>;

    return new NextResponse(webStream, {
      status: driveStream.status,
      headers: responseHeaders,
    });
  } catch (err) {
    if (err instanceof ForbiddenDrivePathError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    console.error("File stream error:", err);
    return NextResponse.json(
      { error: "Failed to stream file from Google Drive." },
      { status: 502 }
    );
  }
}
