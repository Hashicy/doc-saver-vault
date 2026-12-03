import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import type { AuditAction, Prisma } from "@/app/generated/prisma/client";

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  role: string;
  mustChangePassword: boolean;
  isActive: boolean;
}

export interface ServerSessionContext {
  sessionId: string;
  user: AuthenticatedUser;
}

export async function getServerSession(): Promise<ServerSessionContext | null> {
  const hdrs = await headers();
  const result = await auth.api.getSession({
    headers: hdrs,
  });

  if (!result || !result.user || !result.session) {
    return null;
  }

  // Re-verify active status directly from database so disabled accounts are blocked immediately
  const dbUser = await prisma.user.findUnique({
    where: { id: result.user.id },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      mustChangePassword: true,
      isActive: true,
      banned: true,
    },
  });

  if (!dbUser || !dbUser.isActive || dbUser.banned) {
    return null;
  }

  return {
    sessionId: result.session.id,
    user: {
      id: dbUser.id,
      name: dbUser.name,
      email: dbUser.email,
      role: dbUser.role ?? "user",
      mustChangePassword: dbUser.mustChangePassword,
      isActive: dbUser.isActive,
    },
  };
}

export async function requireSession(options?: {
  allowPasswordChange?: boolean;
}): Promise<ServerSessionContext> {
  const ctx = await getServerSession();
  if (!ctx) {
    redirect("/login");
  }

  if (ctx.user.mustChangePassword && !options?.allowPasswordChange) {
    redirect("/change-password");
  }

  return ctx;
}

export async function requireAdmin(): Promise<ServerSessionContext> {
  const ctx = await requireSession();
  if (ctx.user.role !== "admin") {
    redirect("/cases");
  }
  return ctx;
}

export async function requireApiSession(): Promise<ServerSessionContext | null> {
  return getServerSession();
}

export async function getRequestMetadata() {
  const hdrs = await headers();
  const forwardedFor = hdrs.get("x-forwarded-for");
  const ipAddress = forwardedFor
    ? forwardedFor.split(",")[0]?.trim() ?? null
    : hdrs.get("x-real-ip") ?? null;
  const userAgent = hdrs.get("user-agent") ?? null;
  return { ipAddress, userAgent };
}

export async function logAudit(params: {
  userId?: string | null;
  userEmail?: string | null;
  action: AuditAction;
  caseId?: string | null;
  fileId?: string | null;
  folderId?: string | null;
  targetName?: string | null;
  details?: Prisma.InputJsonValue;
}) {
  try {
    const { ipAddress, userAgent } = await getRequestMetadata();
    await prisma.auditLog.create({
      data: {
        userId: params.userId ?? null,
        userEmail: params.userEmail ?? null,
        action: params.action,
        caseId: params.caseId ?? null,
        fileId: params.fileId ?? null,
        folderId: params.folderId ?? null,
        targetName: params.targetName ?? null,
        details: params.details ?? undefined,
        ipAddress,
        userAgent,
      },
    });
  } catch (err) {
    console.error("Audit log error:", err);
  }
}
