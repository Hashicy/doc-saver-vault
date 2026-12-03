import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { AppShell } from "@/components/AppShell";
import {
  AdminConsole,
  AdminUserRow,
  AdminCaseOption,
  AdminAuditRow,
} from "@/components/AdminConsole";

export const instant = false;

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const ctx = await requireAdmin();
  const { tab } = await searchParams;

  const [users, cases, auditLogs] = await Promise.all([
    prisma.user.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        _count: {
          select: {
            sessions: {
              where: { expiresAt: { gt: new Date() } },
            },
          },
        },
        caseAccesses: {
          include: {
            case: { select: { caseNumber: true, title: true } },
            folder: { select: { name: true } },
          },
        },
      },
    }),
    prisma.case.findMany({
      orderBy: { updatedAt: "desc" },
      include: {
        folders: {
          orderBy: { name: "asc" },
          select: { id: true, name: true, parentId: true },
        },
        _count: { select: { files: true } },
      },
    }),
    prisma.auditLog.findMany({
      orderBy: { createdAt: "desc" },
      take: 250,
      include: {
        case: { select: { caseNumber: true } },
      },
    }),
  ]);

  const serializedUsers: AdminUserRow[] = users.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role ?? "user",
    isActive: u.isActive,
    mustChangePassword: u.mustChangePassword,
    activeSessions: u._count.sessions,
    createdAt: u.createdAt.toISOString(),
    grants: u.caseAccesses.map((g) => ({
      id: g.id,
      caseId: g.caseId,
      caseLabel: `${g.case.caseNumber} — ${g.case.title}`,
      folderId: g.folderId,
      folderName: g.folder?.name ?? null,
      permission: g.permission,
    })),
  }));

  const serializedCases: AdminCaseOption[] = cases.map((c) => ({
    id: c.id,
    caseNumber: c.caseNumber,
    title: c.title,
    category: c.category,
    status: c.status,
    totalSizeBytes: c.totalSizeBytes.toString(),
    fileCount: c._count.files,
    lastSyncedAt: c.lastSyncedAt?.toISOString() ?? null,
    folders: c.folders,
  }));

  const serializedLogs: AdminAuditRow[] = auditLogs.map((l) => ({
    id: l.id,
    userEmail: l.userEmail ?? "System",
    action: l.action,
    caseId: l.caseId,
    caseNumber: l.case?.caseNumber ?? null,
    targetName: l.targetName,
    ipAddress: l.ipAddress,
    createdAt: l.createdAt.toISOString(),
  }));

  const initialTab =
    tab === "cases" || tab === "audit" || tab === "users" ? tab : "users";

  return (
    <AppShell user={ctx.user}>
      <AdminConsole
        currentAdminId={ctx.user.id}
        initialTab={initialTab}
        users={serializedUsers}
        cases={serializedCases}
        auditLogs={serializedLogs}
      />
    </AppShell>
  );
}
