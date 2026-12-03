import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireSession, logAudit } from "@/lib/session";
import {
  getUserCasePermission,
  getVisibleFolderIdsForCase,
} from "@/lib/permissions";
import { AppShell } from "@/components/AppShell";
import { CaseExplorer, ExplorerFolderItem } from "@/components/CaseExplorer";
import type { ExplorerFileItem } from "@/components/FilePreviewModal";

export const instant = false;

export default async function CaseDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ caseId: string }>;
  searchParams: Promise<{ folder?: string }>;
}) {
  const ctx = await requireSession();
  const { caseId } = await params;
  const { folder: requestedFolderId } = await searchParams;

  const caseRecord = await prisma.case.findUnique({
    where: { id: caseId },
  });

  if (!caseRecord) {
    notFound();
  }

  const visibleFolderIds = await getVisibleFolderIdsForCase({
    userId: ctx.user.id,
    role: ctx.user.role,
    caseId,
  });

  const casePerm = await getUserCasePermission({
    userId: ctx.user.id,
    role: ctx.user.role,
    caseId,
    folderId: requestedFolderId ?? null,
  });

  // If user has neither case-level permission nor any subfolder grants, deny access
  if (!casePerm && (!visibleFolderIds || visibleFolderIds.size === 0)) {
    redirect("/cases");
  }

  // If a specific folder is requested, ensure it belongs to this case and is visible
  if (requestedFolderId && visibleFolderIds && !visibleFolderIds.has(requestedFolderId)) {
    redirect(`/cases/${caseId}`);
  }

  const allFolders = await prisma.folder.findMany({
    where: {
      caseId,
      ...(visibleFolderIds ? { id: { in: Array.from(visibleFolderIds) } } : {}),
    },
    orderBy: { name: "asc" },
  });

  // Only show files in folders the user has permission to view (or root if case-wide)
  const files = await prisma.fileItem.findMany({
    where: {
      caseId,
      ...(visibleFolderIds
        ? {
            folderId: {
              in: Array.from(visibleFolderIds),
            },
          }
        : {}),
    },
    orderBy: { name: "asc" },
  });

  await logAudit({
    userId: ctx.user.id,
    userEmail: ctx.user.email,
    action: "VIEW_CASE",
    caseId,
    folderId: requestedFolderId ?? null,
    targetName: `${caseRecord.caseNumber} — ${caseRecord.title}`,
  });

  const serializedFolders: ExplorerFolderItem[] = allFolders.map((f) => ({
    id: f.id,
    name: f.name,
    parentId: f.parentId,
    createdAt: f.createdAt.toISOString(),
  }));

  const serializedFiles: ExplorerFileItem[] = files.map((f) => ({
    id: f.id,
    name: f.name,
    mimeType: f.mimeType,
    sizeBytes: f.sizeBytes.toString(),
    folderId: f.folderId,
    tags: f.tags,
    driveModifiedAt: f.driveModifiedAt?.toISOString() ?? null,
    createdAt: f.createdAt.toISOString(),
  }));

  return (
    <AppShell user={ctx.user}>
      <CaseExplorer
        caseInfo={{
          id: caseRecord.id,
          caseNumber: caseRecord.caseNumber,
          title: caseRecord.title,
          description: caseRecord.description,
          category: caseRecord.category,
          status: caseRecord.status,
          tags: caseRecord.tags,
          totalSizeBytes: caseRecord.totalSizeBytes.toString(),
          lastSyncedAt: caseRecord.lastSyncedAt?.toISOString() ?? null,
        }}
        folders={serializedFolders}
        files={serializedFiles}
        initialFolderId={requestedFolderId ?? null}
        canEdit={casePerm === "EDITOR"}
        isAdmin={ctx.user.role === "admin"}
      />
    </AppShell>
  );
}
