import { Readable } from "node:stream";
import { google, drive_v3 } from "googleapis";
import { prisma } from "@/lib/prisma";

export type DriveAuthMode = "oauth_refresh" | "service_account";

export class ForbiddenDrivePathError extends Error {
  constructor(message = "Requested Drive item is outside the authorized vault root.") {
    super(message);
    this.name = "ForbiddenDrivePathError";
  }
}

export function getDriveRootFolderId(): string {
  const rootId = process.env.DRIVE_ROOT_FOLDER_ID?.trim();
  if (!rootId) {
    throw new Error("DRIVE_ROOT_FOLDER_ID environment variable is not configured.");
  }
  return rootId;
}

export function getDriveAuthMode(): DriveAuthMode {
  const mode = (process.env.DRIVE_AUTH_MODE?.trim() || "oauth_refresh") as DriveAuthMode;
  if (mode !== "oauth_refresh" && mode !== "service_account") {
    throw new Error(
      `Invalid DRIVE_AUTH_MODE "${mode}". Expected "oauth_refresh" or "service_account".`
    );
  }
  return mode;
}

export function isSharedDriveMode(): boolean {
  return getDriveAuthMode() === "service_account";
}

function getDriveAuthClient() {
  const mode = getDriveAuthMode();

  if (mode === "service_account") {
    const rawJson = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim();
    if (!rawJson) {
      throw new Error(
        "GOOGLE_SERVICE_ACCOUNT_JSON is required when DRIVE_AUTH_MODE=service_account."
      );
    }

    let parsed: Record<string, unknown>;
    try {
      const jsonStr = rawJson.startsWith("{")
        ? rawJson
        : Buffer.from(rawJson, "base64").toString("utf8");
      parsed = JSON.parse(jsonStr);
    } catch {
      throw new Error("Failed to parse GOOGLE_SERVICE_ACCOUNT_JSON.");
    }

    return new google.auth.GoogleAuth({
      credentials: parsed,
      scopes: ["https://www.googleapis.com/auth/drive"],
    });
  }

  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const refreshToken = process.env.GOOGLE_REFRESH_TOKEN?.trim();

  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error(
      "GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REFRESH_TOKEN are required when DRIVE_AUTH_MODE=oauth_refresh."
    );
  }

  const oauth2Client = new google.auth.OAuth2(clientId, clientSecret);
  oauth2Client.setCredentials({ refresh_token: refreshToken });
  return oauth2Client;
}

export function getDriveClient(): drive_v3.Drive {
  const auth = getDriveAuthClient();
  return google.drive({ version: "v3", auth });
}

export async function getDriveAccessToken(): Promise<string> {
  const auth = getDriveAuthClient();
  if ("getAccessToken" in auth && typeof auth.getAccessToken === "function") {
    const res = await auth.getAccessToken();
    const token = typeof res === "string" ? res : res?.token;
    if (!token) {
      throw new Error("Failed to obtain Google Drive access token.");
    }
    return token;
  }
  const client = await (auth as InstanceType<typeof google.auth.GoogleAuth>).getClient();
  const tokenRes = await client.getAccessToken();
  if (!tokenRes.token) {
    throw new Error("Failed to obtain Google Drive access token from service account.");
  }
  return tokenRes.token;
}

/**
 * Strictly validates that `driveItemId` is either `DRIVE_ROOT_FOLDER_ID` or
 * a direct/transitive descendant of `DRIVE_ROOT_FOLDER_ID`.
 */
export async function assertDescendantOfRoot(driveItemId: string): Promise<void> {
  const rootId = getDriveRootFolderId();
  if (driveItemId === rootId) {
    return;
  }

  const drive = getDriveClient();
  const supportsAllDrives = isSharedDriveMode();
  const visited = new Set<string>();
  let currentId: string | undefined = driveItemId;

  for (let depth = 0; depth < 25 && currentId; depth++) {
    if (visited.has(currentId)) {
      break;
    }
    visited.add(currentId);

    const res: { data: drive_v3.Schema$File } = await drive.files.get({
      fileId: currentId,
      fields: "id, parents, trashed",
      supportsAllDrives,
    });

    if (res.data.trashed) {
      throw new ForbiddenDrivePathError("Requested Drive item is in trash.");
    }

    const parents: string[] = res.data.parents ?? [];
    if (parents.includes(rootId)) {
      return;
    }

    currentId = parents[0];
  }

  throw new ForbiddenDrivePathError();
}

export async function createDriveFolder(
  name: string,
  parentDriveFolderId: string
): Promise<{ id: string; name: string }> {
  await assertDescendantOfRoot(parentDriveFolderId);

  const drive = getDriveClient();
  const supportsAllDrives = isSharedDriveMode();

  const res = await drive.files.create({
    supportsAllDrives,
    fields: "id, name",
    requestBody: {
      name,
      mimeType: "application/vnd.google-apps.folder",
      parents: [parentDriveFolderId],
    },
  });

  if (!res.data.id) {
    throw new Error("Google Drive did not return an ID for the created folder.");
  }

  return {
    id: res.data.id,
    name: res.data.name ?? name,
  };
}

export async function getDriveFileStream(
  driveFileId: string,
  rangeHeader?: string | null
): Promise<{
  stream: Readable;
  status: number;
  contentType: string;
  contentLength?: string;
  contentRange?: string;
}> {
  await assertDescendantOfRoot(driveFileId);

  const drive = getDriveClient();
  const supportsAllDrives = isSharedDriveMode();

  const meta = await drive.files.get({
    fileId: driveFileId,
    fields: "id, name, mimeType, size",
    supportsAllDrives,
  });

  const mediaRes = await drive.files.get(
    {
      fileId: driveFileId,
      alt: "media",
      supportsAllDrives,
    },
    {
      responseType: "stream",
      headers: rangeHeader ? { Range: rangeHeader } : undefined,
    }
  );

  const headers = mediaRes.headers as Record<string, string | undefined>;

  return {
    stream: mediaRes.data as unknown as Readable,
    status: mediaRes.status || (rangeHeader ? 206 : 200),
    contentType:
      headers["content-type"] || meta.data.mimeType || "application/octet-stream",
    contentLength: headers["content-length"] ?? meta.data.size ?? undefined,
    contentRange: headers["content-range"],
  };
}

export async function createResumableUploadSession(params: {
  fileName: string;
  mimeType: string;
  fileSize: number;
  parentDriveFolderId: string;
}): Promise<string> {
  await assertDescendantOfRoot(params.parentDriveFolderId);

  const accessToken = await getDriveAccessToken();
  const supportsAllDrives = isSharedDriveMode();
  const url = new URL("https://www.googleapis.com/upload/drive/v3/files");
  url.searchParams.set("uploadType", "resumable");
  if (supportsAllDrives) {
    url.searchParams.set("supportsAllDrives", "true");
  }

  const res = await fetch(url.toString(), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Type": params.mimeType || "application/octet-stream",
      "X-Upload-Content-Length": String(params.fileSize),
    },
    body: JSON.stringify({
      name: params.fileName,
      parents: [params.parentDriveFolderId],
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Failed to initiate Drive resumable upload (${res.status}): ${errText}`);
  }

  const uploadUri = res.headers.get("location");
  if (!uploadUri) {
    throw new Error("Google Drive did not return a resumable upload Location header.");
  }

  return uploadUri;
}

export interface DriveUploadedFileMeta {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  modifiedTime?: string;
}

export async function forwardResumableChunk(params: {
  uploadUri: string;
  body: ReadableStream<Uint8Array> | null;
  contentRange: string;
  contentLength: string;
  contentType: string;
}): Promise<{
  completed: boolean;
  status: number;
  rangeHeader?: string | null;
  file?: DriveUploadedFileMeta;
}> {
  if (!params.uploadUri.startsWith("https://www.googleapis.com/upload/drive/v3/files")) {
    throw new Error("Invalid Google Drive upload URI.");
  }

  const accessToken = await getDriveAccessToken();

  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    "Content-Type": params.contentType || "application/octet-stream",
    "Content-Length": params.contentLength,
  };

  if (params.contentRange) {
    headers["Content-Range"] = params.contentRange;
  }

  const driveRes = await fetch(params.uploadUri, {
    method: "PUT",
    headers,
    body: params.body,
    // Required by Node.js undici fetch when streaming a ReadableStream body
    duplex: "half",
  } as RequestInit & { duplex: "half" });

  // 308 Resume Incomplete means chunk succeeded and more chunks remain
  if (driveRes.status === 308) {
    return {
      completed: false,
      status: 308,
      rangeHeader: driveRes.headers.get("range"),
    };
  }

  if (driveRes.status === 200 || driveRes.status === 201) {
    const data = (await driveRes.json()) as {
      id: string;
      name: string;
      mimeType?: string;
      size?: string;
      modifiedTime?: string;
    };

    return {
      completed: true,
      status: driveRes.status,
      file: {
        id: data.id,
        name: data.name,
        mimeType: data.mimeType || params.contentType || "application/octet-stream",
        size: Number(data.size ?? 0),
        modifiedTime: data.modifiedTime,
      },
    };
  }

  const errorText = await driveRes.text();
  throw new Error(`Drive chunk upload failed (${driveRes.status}): ${errorText}`);
}

export async function listDriveFolderChildren(driveFolderId: string) {
  const drive = getDriveClient();
  const supportsAllDrives = isSharedDriveMode();
  const items: drive_v3.Schema$File[] = [];
  let pageToken: string | undefined;

  do {
    const res = await drive.files.list({
      q: `'${driveFolderId}' in parents and trashed = false`,
      fields: "nextPageToken, files(id, name, mimeType, size, modifiedTime)",
      pageSize: 1000,
      pageToken,
      supportsAllDrives,
      includeItemsFromAllDrives: supportsAllDrives,
    });

    if (res.data.files) {
      items.push(...res.data.files);
    }
    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken);

  return items;
}

/**
 * Recursively reconciles a Case's folder & file metadata in PostgreSQL with Google Drive.
 */
export async function syncCaseWithDrive(caseId: string): Promise<{
  foldersSynced: number;
  filesSynced: number;
  totalSizeBytes: bigint;
}> {
  const caseRecord = await prisma.case.findUnique({
    where: { id: caseId },
  });

  if (!caseRecord) {
    throw new Error("Case not found.");
  }

  await assertDescendantOfRoot(caseRecord.driveFolderId);

  const seenDriveFolderIds = new Set<string>();
  const seenDriveFileIds = new Set<string>();
  let totalSizeBytes = BigInt(0);

  async function walk(driveFolderId: string, dbParentFolderId: string | null) {
    const children = await listDriveFolderChildren(driveFolderId);

    for (const item of children) {
      if (!item.id || !item.name) continue;

      if (item.mimeType === "application/vnd.google-apps.folder") {
        seenDriveFolderIds.add(item.id);
        const upsertedFolder = await prisma.folder.upsert({
          where: { driveFolderId: item.id },
          create: {
            name: item.name,
            driveFolderId: item.id,
            caseId: caseRecord!.id,
            parentId: dbParentFolderId,
          },
          update: {
            name: item.name,
            caseId: caseRecord!.id,
            parentId: dbParentFolderId,
          },
        });

        await walk(item.id, upsertedFolder.id);
      } else {
        seenDriveFileIds.add(item.id);
        const sizeBytes = BigInt(item.size ?? "0");
        totalSizeBytes += sizeBytes;

        await prisma.fileItem.upsert({
          where: { driveFileId: item.id },
          create: {
            name: item.name,
            mimeType: item.mimeType || "application/octet-stream",
            sizeBytes,
            driveFileId: item.id,
            caseId: caseRecord!.id,
            folderId: dbParentFolderId,
            driveModifiedAt: item.modifiedTime ? new Date(item.modifiedTime) : null,
          },
          update: {
            name: item.name,
            mimeType: item.mimeType || "application/octet-stream",
            sizeBytes,
            caseId: caseRecord!.id,
            folderId: dbParentFolderId,
            driveModifiedAt: item.modifiedTime ? new Date(item.modifiedTime) : null,
          },
        });
      }
    }
  }

  await walk(caseRecord.driveFolderId, null);

  // Remove stale cached files/folders that no longer exist in Drive
  await prisma.fileItem.deleteMany({
    where: {
      caseId: caseRecord.id,
      driveFileId: { notIn: Array.from(seenDriveFileIds) },
    },
  });

  await prisma.folder.deleteMany({
    where: {
      caseId: caseRecord.id,
      driveFolderId: { notIn: Array.from(seenDriveFolderIds) },
    },
  });

  await prisma.case.update({
    where: { id: caseRecord.id },
    data: {
      totalSizeBytes,
      lastSyncedAt: new Date(),
    },
  });

  return {
    foldersSynced: seenDriveFolderIds.size,
    filesSynced: seenDriveFileIds.size,
    totalSizeBytes,
  };
}

/**
 * Moves a file in Google Drive to a different folder (both must be under DRIVE_ROOT_FOLDER_ID).
 */
export async function moveDriveFile(
  driveFileId: string,
  targetParentDriveFolderId: string
): Promise<void> {
  await assertDescendantOfRoot(driveFileId);
  await assertDescendantOfRoot(targetParentDriveFolderId);

  const drive = getDriveClient();
  const supportsAllDrives = isSharedDriveMode();

  const meta = await drive.files.get({
    fileId: driveFileId,
    fields: "id, parents",
    supportsAllDrives,
  });

  const previousParents = (meta.data.parents ?? []).join(",");

  await drive.files.update({
    fileId: driveFileId,
    addParents: targetParentDriveFolderId,
    removeParents: previousParents || undefined,
    supportsAllDrives,
    fields: "id, parents",
  });
}

/**
 * Moves a file to Trash in Google Drive (safe reversible delete) after verifying root isolation.
 */
export async function deleteDriveFile(driveFileId: string): Promise<void> {
  await assertDescendantOfRoot(driveFileId);

  const drive = getDriveClient();
  const supportsAllDrives = isSharedDriveMode();

  await drive.files.update({
    fileId: driveFileId,
    supportsAllDrives,
    requestBody: {
      trashed: true,
    },
  });
}

/**
 * Scans DRIVE_ROOT_FOLDER_ID for top-level case folders, creates Case records
 * for any new folders, and syncs their nested subfolders and files.
 */
export async function scanRootAndImportCases(): Promise<{
  importedCases: number;
  syncedCases: number;
  totalFolders: number;
  totalFiles: number;
}> {
  const rootId = getDriveRootFolderId();
  const rootChildren = await listDriveFolderChildren(rootId);
  const rootFolders = rootChildren.filter(
    (item) =>
      item.id &&
      item.name &&
      item.mimeType === "application/vnd.google-apps.folder"
  );

  let importedCases = 0;
  let syncedCases = 0;
  let totalFolders = 0;
  let totalFiles = 0;

  for (const folder of rootFolders) {
    const driveFolderId = folder.id!;
    const rawName = folder.name!.trim();

    let caseRecord = await prisma.case.findUnique({
      where: { driveFolderId },
    });

    if (!caseRecord) {
      // Parse "CASE-2026-001 - Title" if formatted that way, otherwise generate a unique caseNumber
      const dashMatch = rawName.match(/^([A-Za-z0-9_-]{3,24})\s*[-–—:]\s*(.+)$/);
      let candidateNumber = dashMatch
        ? dashMatch[1].toUpperCase()
        : `CASE-${driveFolderId.slice(0, 6).toUpperCase()}`;
      const title = dashMatch ? dashMatch[2].trim() : rawName;

      const collision = await prisma.case.findUnique({
        where: { caseNumber: candidateNumber },
      });
      if (collision) {
        candidateNumber = `${candidateNumber}-${driveFolderId.slice(0, 4).toUpperCase()}`;
      }

      caseRecord = await prisma.case.create({
        data: {
          caseNumber: candidateNumber,
          title,
          category: "General",
          status: "ACTIVE",
          driveFolderId,
        },
      });
      importedCases++;
    }

    const syncRes = await syncCaseWithDrive(caseRecord.id);
    syncedCases++;
    totalFolders += syncRes.foldersSynced;
    totalFiles += syncRes.filesSynced;
  }

  return {
    importedCases,
    syncedCases,
    totalFolders,
    totalFiles,
  };
}
