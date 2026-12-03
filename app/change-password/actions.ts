"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requireSession, logAudit } from "@/lib/session";

export async function completeForcedPasswordChange(
  _prevState: { error?: string } | null,
  formData: FormData
): Promise<{ error?: string }> {
  const ctx = await requireSession({ allowPasswordChange: true });

  const currentPassword = String(formData.get("currentPassword") ?? "");
  const newPassword = String(formData.get("newPassword") ?? "");
  const confirmPassword = String(formData.get("confirmPassword") ?? "");

  if (!currentPassword || !newPassword) {
    return { error: "All password fields are required." };
  }
  if (newPassword.length < 8) {
    return { error: "New password must be at least 8 characters long." };
  }
  if (newPassword !== confirmPassword) {
    return { error: "New passwords do not match." };
  }
  if (newPassword === currentPassword) {
    return { error: "New password must be different from your temporary password." };
  }

  try {
    await auth.api.changePassword({
      headers: await headers(),
      body: {
        currentPassword,
        newPassword,
        revokeOtherSessions: false,
      },
    });

    await prisma.user.update({
      where: { id: ctx.user.id },
      data: { mustChangePassword: false },
    });

    await logAudit({
      userId: ctx.user.id,
      userEmail: ctx.user.email,
      action: "PASSWORD_CHANGE",
      targetName: ctx.user.email,
    });
  } catch (err) {
    return {
      error:
        err instanceof Error
          ? err.message
          : "Failed to update password. Verify your temporary password.",
    };
  }

  revalidatePath("/", "layout");
  redirect(ctx.user.role === "admin" ? "/admin" : "/cases");
}
