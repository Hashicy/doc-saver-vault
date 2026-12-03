import { prisma } from "@/lib/prisma";
import type { AccessPermission } from "@/app/generated/prisma/client";

export type EffectivePermission = AccessPermission | null;

/**
 * Determines a user's effective permission ("EDITOR" | "VIEWER" | null)
 * for a given case and optional subfolder.
 *
 * - Admins always have "EDITOR".
 * - Case-level grants (folderId === null) apply to the whole case.
 * - Subfolder grants inherit down to descendant folders and files.
 */
export async function getUserCasePermission(params: {
  userId: string;
  role: string;
  caseId: string;
  folderId?: string | null;
}): Promise<EffectivePermission> {
  if (params.role === "admin") {
    return "EDITOR";
  }

  const grants = await prisma.caseAccess.findMany({
    where: {
      userId: params.userId,
      caseId: params.caseId,
    },
    select: {
      folderId: true,
      permission: true,
    },
  });

  if (grants.length === 0) {
    return null;
  }

  let best: EffectivePermission = null;
  const pickHigher = (perm: AccessPermission) => {
    if (perm === "EDITOR") {
      best = "EDITOR";
    } else if (best === null) {
      best = "VIEWER";
    }
  };

  // Case-wide grant
  for (const g of grants) {
    if (g.folderId === null) {
      pickHigher(g.permission);
    }
  }

  if (best === "EDITOR" || !params.folderId) {
    return best;
  }

  // Walk up folder ancestors to check subfolder grants
  const folderGrantMap = new Map<string, AccessPermission>();
  for (const g of grants) {
    if (g.folderId) {
      folderGrantMap.set(g.folderId, g.permission);
    }
  }

  let currentFolderId: string | null = params.folderId;
  const visited = new Set<string>();

  while (currentFolderId && !visited.has(currentFolderId)) {
    visited.add(currentFolderId);
    const grant = folderGrantMap.get(currentFolderId);
    if (grant) {
      pickHigher(grant);
      if (best === "EDITOR") break;
    }

    const folderRow: { parentId: string | null } | null =
      await prisma.folder.findUnique({
        where: { id: currentFolderId },
        select: { parentId: true },
      });
    currentFolderId = folderRow?.parentId ?? null;
  }

  return best;
}

/**
 * Returns the set of folder IDs visible to a user inside a case.
 * Returns `null` if the user has full case-level visibility (admin or case-wide grant).
 */
export async function getVisibleFolderIdsForCase(params: {
  userId: string;
  role: string;
  caseId: string;
}): Promise<Set<string> | null> {
  if (params.role === "admin") {
    return null;
  }

  const grants = await prisma.caseAccess.findMany({
    where: { userId: params.userId, caseId: params.caseId },
    select: { folderId: true },
  });

  if (grants.some((g) => g.folderId === null)) {
    return null;
  }

  const grantedIds = new Set(
    grants.map((g) => g.folderId).filter((id): id is string => Boolean(id))
  );

  if (grantedIds.size === 0) {
    return new Set();
  }

  const allFolders = await prisma.folder.findMany({
    where: { caseId: params.caseId },
    select: { id: true, parentId: true },
  });

  const childrenMap = new Map<string, string[]>();
  const parentMap = new Map<string, string | null>();
  for (const f of allFolders) {
    parentMap.set(f.id, f.parentId);
    if (f.parentId) {
      const list = childrenMap.get(f.parentId) ?? [];
      list.push(f.id);
      childrenMap.set(f.parentId, list);
    }
  }

  const visible = new Set<string>();

  // Include all descendants of granted folders
  const queue = Array.from(grantedIds);
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (visible.has(id)) continue;
    visible.add(id);
    for (const childId of childrenMap.get(id) ?? []) {
      queue.push(childId);
    }
  }

  // Also include ancestor folders so breadcrumb/tree navigation works
  for (const id of grantedIds) {
    let curr = parentMap.get(id) ?? null;
    while (curr && !visible.has(curr)) {
      visible.add(curr);
      curr = parentMap.get(curr) ?? null;
    }
  }

  return visible;
}
