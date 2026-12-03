"use server";

import crypto from "node:crypto";
import { revalidatePath } from "next/cache";
import { hashPassword } from "better-auth/crypto";
import { prisma } from "@/lib/prisma";
import { requireAdmin, logAudit } from "@/lib/session";
import {
  assertDescendantOfRoot,
  createDriveFolder,
  deleteDriveFile,
  getDriveRootFolderId,
  syncCaseWithDrive,
} from "@/lib/drive";
import type { AccessPermission, CaseStatus } from "@/app/generated/prisma/client";

export interface AccessGrantInput {
  caseId: string;
  folderId: string | null;
  permission: AccessPermission;
}

export async function createUserAction(input: {
  name: string;
  email: string;
  temporaryPassword: string;
  role: "admin" | "user";
  grants: AccessGrantInput[];
}): Promise<{ ok: boolean; error?: string }> {
  const adminCtx = await requireAdmin();

  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  const password = input.temporaryPassword;
  const role = input.role === "admin" ? "admin" : "user";

  if (!name || !email || !password) {
    return { ok: false, error: "Name, email, and temporary password are required." };
  }
  if (password.length < 8) {
    return { ok: false, error: "Temporary password must be at least 8 characters." };
  }

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    return { ok: false, error: "An account with this email already exists." };
  }

  const passwordHash = await hashPassword(password);
  const userId = crypto.randomUUID();

  await prisma.$transaction(async (tx) => {
    await tx.user.create({
      data: {
        id: userId,
        name,
        email,
        emailVerified: true,
        role,
        isActive: true,
        banned: false,
        mustChangePassword: true,
      },
    });

    await tx.account.create({
      data: {
        id: crypto.randomUUID(),
        accountId: userId,
        providerId: "credential",
        userId,
        password: passwordHash,
      },
    });

    if (role !== "admin" && input.grants.length > 0) {
      await tx.caseAccess.createMany({
        data: input.grants.map((g) => ({
          userId,
          caseId: g.caseId,
          folderId: g.folderId || null,
          permission: g.permission,
        })),
      });
    }
  });

  await logAudit({
    userId: adminCtx.user.id,
    userEmail: adminCtx.user.email,
    action: "ADMIN_USER_CREATE",
    targetName: email,
    details: { role, grantCount: input.grants.length },
  });

  revalidatePath("/admin");
  return { ok: true };
}

export async function updateUserAccessAction(input: {
  userId: string;
  grants: AccessGrantInput[];
}): Promise<{ ok: boolean; error?: string }> {
  const adminCtx = await requireAdmin();

  const target = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { id: true, email: true },
  });

  if (!target) {
    return { ok: false, error: "User not found." };
  }

  await prisma.$transaction(async (tx) => {
    await tx.caseAccess.deleteMany({
      where: { userId: input.userId },
    });

    if (input.grants.length > 0) {
      await tx.caseAccess.createMany({
        data: input.grants.map((g) => ({
          userId: input.userId,
          caseId: g.caseId,
          folderId: g.folderId || null,
          permission: g.permission,
        })),
      });
    }
  });

  await logAudit({
    userId: adminCtx.user.id,
    userEmail: adminCtx.user.email,
    action: "ADMIN_ACCESS_UPDATE",
    targetName: target.email,
    details: { grantCount: input.grants.length },
  });

  revalidatePath("/admin");
  return { ok: true };
}

export async function resetUserPasswordAction(input: {
  userId: string;
  newTemporaryPassword: string;
}): Promise<{ ok: boolean; error?: string }> {
  const adminCtx = await requireAdmin();

  if (input.newTemporaryPassword.length < 8) {
    return { ok: false, error: "Password must be at least 8 characters." };
  }

  const target = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { id: true, email: true },
  });
  if (!target) {
    return { ok: false, error: "User not found." };
  }

  const passwordHash = await hashPassword(input.newTemporaryPassword);

  await prisma.$transaction(async (tx) => {
    await tx.account.updateMany({
      where: { userId: input.userId, providerId: "credential" },
      data: { password: passwordHash },
    });

    await tx.user.update({
      where: { id: input.userId },
      data: { mustChangePassword: true },
    });

    // Revoke existing sessions so the user must sign in with the new temporary password
    await tx.session.deleteMany({
      where: { userId: input.userId },
    });
  });

  await logAudit({
    userId: adminCtx.user.id,
    userEmail: adminCtx.user.email,
    action: "ADMIN_USER_UPDATE",
    targetName: target.email,
    details: { operation: "reset_password" },
  });

  revalidatePath("/admin");
  return { ok: true };
}

export async function toggleUserStatusAction(input: {
  userId: string;
  isActive: boolean;
}): Promise<{ ok: boolean; error?: string }> {
  const adminCtx = await requireAdmin();

  if (input.userId === adminCtx.user.id && !input.isActive) {
    return { ok: false, error: "You cannot disable your own admin account." };
  }

  const target = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { id: true, email: true },
  });
  if (!target) {
    return { ok: false, error: "User not found." };
  }

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: input.userId },
      data: {
        isActive: input.isActive,
        banned: !input.isActive,
      },
    });

    if (!input.isActive) {
      await tx.session.deleteMany({
        where: { userId: input.userId },
      });
    }
  });

  await logAudit({
    userId: adminCtx.user.id,
    userEmail: adminCtx.user.email,
    action: "ADMIN_USER_UPDATE",
    targetName: target.email,
    details: { isActive: input.isActive },
  });

  revalidatePath("/admin");
  return { ok: true };
}

export async function revokeUserSessionsAction(
  userId: string
): Promise<{ ok: boolean; revokedCount?: number; error?: string }> {
  const adminCtx = await requireAdmin();

  const target = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true },
  });
  if (!target) {
    return { ok: false, error: "User not found." };
  }

  const result = await prisma.session.deleteMany({
    where: { userId },
  });

  await logAudit({
    userId: adminCtx.user.id,
    userEmail: adminCtx.user.email,
    action: "ADMIN_SESSION_REVOKE",
    targetName: target.email,
    details: { revokedCount: result.count },
  });

  revalidatePath("/admin");
  return { ok: true, revokedCount: result.count };
}

export async function deleteUserAction(
  userId: string
): Promise<{ ok: boolean; error?: string }> {
  const adminCtx = await requireAdmin();

  if (userId === adminCtx.user.id) {
    return { ok: false, error: "You cannot delete your own admin account." };
  }

  const target = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, name: true },
  });

  if (!target) {
    return { ok: false, error: "User not found." };
  }

  await prisma.user.delete({
    where: { id: userId },
  });

  await logAudit({
    userId: adminCtx.user.id,
    userEmail: adminCtx.user.email,
    action: "ADMIN_USER_UPDATE",
    targetName: target.email,
    details: { operation: "delete_user", deletedName: target.name },
  });

  revalidatePath("/admin");
  return { ok: true };
}

export async function createCaseAction(input: {
  caseNumber: string;
  title: string;
  description: string;
  category: string;
  status: CaseStatus;
  tags: string[];
  existingDriveFolderId?: string;
}): Promise<{ ok: boolean; caseId?: string; error?: string }> {
  const adminCtx = await requireAdmin();

  const caseNumber = input.caseNumber.trim();
  const title = input.title.trim();
  if (!caseNumber || !title) {
    return { ok: false, error: "Case Number and Title are required." };
  }

  const existingCase = await prisma.case.findUnique({
    where: { caseNumber },
  });
  if (existingCase) {
    return { ok: false, error: "A case with this Case Number already exists." };
  }

  let driveFolderId = input.existingDriveFolderId?.trim();

  try {
    if (driveFolderId) {
      await assertDescendantOfRoot(driveFolderId);
    } else {
      const rootId = getDriveRootFolderId();
      const folder = await createDriveFolder(`${caseNumber} - ${title}`, rootId);
      driveFolderId = folder.id;
    }

    const created = await prisma.case.create({
      data: {
        caseNumber,
        title,
        description: input.description.trim() || null,
        category: input.category.trim() || "General",
        status: input.status,
        tags: input.tags,
        driveFolderId,
      },
    });

    if (input.existingDriveFolderId?.trim()) {
      await syncCaseWithDrive(created.id);
    }

    await logAudit({
      userId: adminCtx.user.id,
      userEmail: adminCtx.user.email,
      action: "CREATE_FOLDER",
      caseId: created.id,
      targetName: `${caseNumber} — ${title}`,
    });

    revalidatePath("/admin");
    revalidatePath("/cases");
    return { ok: true, caseId: created.id };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : "Failed to create case in Google Drive.",
    };
  }
}

export async function updateCaseStatusAction(input: {
  caseId: string;
  status: CaseStatus;
}): Promise<{ ok: boolean; error?: string }> {
  const adminCtx = await requireAdmin();

  const existing = await prisma.case.findUnique({
    where: { id: input.caseId },
    select: { id: true, caseNumber: true, title: true },
  });

  if (!existing) {
    return { ok: false, error: "Case not found." };
  }

  await prisma.case.update({
    where: { id: input.caseId },
    data: { status: input.status },
  });

  await logAudit({
    userId: adminCtx.user.id,
    userEmail: adminCtx.user.email,
    action: "ADMIN_ACCESS_UPDATE",
    caseId: existing.id,
    targetName: `${existing.caseNumber} — ${existing.title}`,
    details: { operation: "update_case_status", status: input.status },
  });

  revalidatePath("/admin");
  revalidatePath("/cases");
  revalidatePath(`/cases/${existing.id}`);
  return { ok: true };
}

export async function deleteCaseAction(
  caseId: string
): Promise<{ ok: boolean; error?: string }> {
  const adminCtx = await requireAdmin();

  const existing = await prisma.case.findUnique({
    where: { id: caseId },
    select: { id: true, caseNumber: true, title: true, driveFolderId: true },
  });

  if (!existing) {
    return { ok: false, error: "Case not found." };
  }

  try {
    await deleteDriveFile(existing.driveFolderId);

    await prisma.case.delete({
      where: { id: caseId },
    });

    await logAudit({
      userId: adminCtx.user.id,
      userEmail: adminCtx.user.email,
      action: "DELETE_FILE",
      targetName: `${existing.caseNumber} — ${existing.title}`,
      details: { type: "case", caseNumber: existing.caseNumber },
    });

    revalidatePath("/admin");
    revalidatePath("/cases");
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : "Failed to delete case from Google Drive.",
    };
  }
}
