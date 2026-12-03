import { prisma } from "@/lib/prisma";
import { requireSession } from "@/lib/session";
import { AppShell } from "@/components/AppShell";
import { CasesDirectory, CaseSummary } from "@/components/CasesDirectory";

export const instant = false;

export default async function CasesPage() {
  const ctx = await requireSession();
  const isAdmin = ctx.user.role === "admin";

  const cases = await prisma.case.findMany({
    where: isAdmin
      ? undefined
      : {
          accesses: {
            some: { userId: ctx.user.id },
          },
        },
    orderBy: { updatedAt: "desc" },
    include: {
      _count: {
        select: { files: true, folders: true },
      },
      accesses: isAdmin
        ? false
        : {
            where: { userId: ctx.user.id },
            select: { permission: true, folderId: true },
          },
    },
  });

  const serialized: CaseSummary[] = cases.map((c) => {
    let permissionLabel = "Full Access";
    if (!isAdmin && "accesses" in c && Array.isArray(c.accesses)) {
      const hasEditor = c.accesses.some((a) => a.permission === "EDITOR");
      const isScoped = c.accesses.every((a) => a.folderId !== null);
      permissionLabel = `${hasEditor ? "Editor" : "Viewer"}${isScoped ? " (Scoped)" : ""}`;
    }

    return {
      id: c.id,
      caseNumber: c.caseNumber,
      title: c.title,
      description: c.description,
      category: c.category,
      status: c.status,
      tags: c.tags,
      totalSizeBytes: c.totalSizeBytes.toString(),
      updatedAt: c.updatedAt.toISOString(),
      lastSyncedAt: c.lastSyncedAt?.toISOString() ?? null,
      fileCount: c._count.files,
      folderCount: c._count.folders,
      permissionLabel,
    };
  });

  return (
    <AppShell user={ctx.user}>
      <CasesDirectory cases={serialized} isAdmin={isAdmin} />
    </AppShell>
  );
}
