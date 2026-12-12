import "server-only";
import { randomUUID } from "node:crypto";
import { desc, eq, sql as dsql } from "drizzle-orm";
import { db } from "../db/client";
import { appMeta, loginPictures } from "../db/schema";
import { NotFoundError, ValidationError } from "../domain/errors";
import { deleteStorageObject, publicStorageUrl, uploadStorageObject } from "../auth/supabase-admin";

// The pictures in the green panel of the sign-in page. The files are in the public Storage bucket
// "login-pictures"; consumables.login_pictures lists them with an on/off switch each. The caller of the
// admin functions checks the manage_login_pictures permission. listActiveLoginPictureUrls() and
// getLoginPictureSeconds() are public: they run before anyone is signed in.

const BUCKET = "login-pictures";
export const MAX_PICTURE_BYTES = 5 * 1024 * 1024; // the bucket enforces the same limit

const TYPES: Record<string, { ext: string; matches: (b: Uint8Array) => boolean }> = {
  "image/jpeg": { ext: "jpg", matches: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  "image/png": {
    ext: "png",
    matches: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  },
  // "RIFF" .... "WEBP"
  "image/webp": {
    ext: "webp",
    matches: (b) =>
      b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50,
  },
};

export interface LoginPictureRow {
  id: string;
  fileName: string;
  active: boolean;
  createdAt: Date;
  url: string | null;
}

export async function listLoginPictures(): Promise<LoginPictureRow[]> {
  const rows = await db().select().from(loginPictures).orderBy(desc(loginPictures.createdAt));
  return rows.map((r) => ({
    id: r.id,
    fileName: r.fileName,
    active: r.active,
    createdAt: r.createdAt,
    url: publicStorageUrl(BUCKET, r.storagePath),
  }));
}

/**
 * The address of every active picture, in a random order, so the sign-in page can cycle through them and start
 * on a different one each visit. An empty list when none is active (or anything goes wrong), so the page always
 * renders and falls back to the green gradient.
 */
export async function listActiveLoginPictureUrls(): Promise<string[]> {
  try {
    const rows = await db()
      .select({ storagePath: loginPictures.storagePath })
      .from(loginPictures)
      .where(eq(loginPictures.active, true))
      .orderBy(dsql`random()`);
    return rows.map((r) => publicStorageUrl(BUCKET, r.storagePath)).filter((u): u is string => !!u);
  } catch {
    return [];
  }
}

// How long each picture stays on screen. Kept in consumables.app_meta, so no migration is needed.
const SECONDS_KEY = "login_picture_seconds";
export const DEFAULT_PICTURE_SECONDS = 5;
export const MIN_PICTURE_SECONDS = 2;
export const MAX_PICTURE_SECONDS = 60;

/** Seconds each picture stays on screen. The default (5) when it was never set or the lookup fails. */
export async function getLoginPictureSeconds(): Promise<number> {
  try {
    const [row] = await db().select({ value: appMeta.value }).from(appMeta).where(eq(appMeta.key, SECONDS_KEY)).limit(1);
    const n = row ? Number(row.value) : NaN;
    if (!Number.isFinite(n)) return DEFAULT_PICTURE_SECONDS;
    return Math.min(MAX_PICTURE_SECONDS, Math.max(MIN_PICTURE_SECONDS, Math.round(n)));
  } catch {
    return DEFAULT_PICTURE_SECONDS;
  }
}

export async function setLoginPictureSeconds(seconds: number): Promise<void> {
  if (!Number.isInteger(seconds) || seconds < MIN_PICTURE_SECONDS || seconds > MAX_PICTURE_SECONDS) {
    throw new ValidationError(`Enter a whole number of seconds from ${MIN_PICTURE_SECONDS} to ${MAX_PICTURE_SECONDS}`);
  }
  await db()
    .insert(appMeta)
    .values({ key: SECONDS_KEY, value: String(seconds) })
    .onConflictDoUpdate({ target: appMeta.key, set: { value: String(seconds) } });
}

export async function addLoginPicture(file: File): Promise<void> {
  if (file.size === 0) throw new ValidationError("Choose a picture to upload");
  if (file.size > MAX_PICTURE_BYTES) throw new ValidationError("The picture is larger than 5 MB. Choose a smaller one.");
  const type = TYPES[file.type];
  if (!type) throw new ValidationError("Only JPG, PNG and WebP pictures can be uploaded");
  const bytes = await file.arrayBuffer();
  // The browser's file type is only a claim, so check the first bytes really are that kind of picture.
  if (!type.matches(new Uint8Array(bytes.slice(0, 16)))) {
    throw new ValidationError("That file is not a valid JPG, PNG or WebP picture");
  }

  const storagePath = `${randomUUID()}.${type.ext}`;
  await uploadStorageObject({ bucket: BUCKET, objectPath: storagePath, body: bytes, contentType: file.type });
  try {
    await db()
      .insert(loginPictures)
      .values({ storagePath, fileName: file.name.trim().slice(0, 200) || `picture.${type.ext}`, active: true });
  } catch (err) {
    await deleteStorageObject(BUCKET, storagePath); // do not leave an orphan file behind
    throw err;
  }
}

export async function setLoginPictureActive(id: string, active: boolean): Promise<void> {
  const [row] = await db().update(loginPictures).set({ active }).where(eq(loginPictures.id, id)).returning({ id: loginPictures.id });
  if (!row) throw new NotFoundError("Picture");
}

export async function removeLoginPicture(id: string): Promise<void> {
  const [row] = await db().delete(loginPictures).where(eq(loginPictures.id, id)).returning({ storagePath: loginPictures.storagePath });
  if (!row) throw new NotFoundError("Picture");
  await deleteStorageObject(BUCKET, row.storagePath);
}
