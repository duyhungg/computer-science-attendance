"use client";

import { api } from "@/lib/api";
import { shrinkImage } from "@/lib/image";
import type { SessionOut } from "@/lib/types";

/**
 * The server reads class photos at most this many px on the long side (face_ai load_image),
 * so anything larger only makes the upload slower on mobile data.
 */
export const CLASS_PHOTO_MAX_SIDE = 2560;

export function isImage(f: File): boolean {
  return f.type.startsWith("image/") || /\.(heic|heif)$/i.test(f.name);
}

/** Shrinks and uploads class photos to a round, one by one. */
export async function uploadClassPhotos(
  roundId: number,
  files: File[],
  onProgress?: (done: number, total: number) => void,
): Promise<void> {
  const list = files.filter(isImage);
  for (const [i, f] of list.entries()) {
    const fd = new FormData();
    fd.append("file", await shrinkImage(f, CLASS_PHOTO_MAX_SIDE, 0.9));
    await api(`/rounds/${roundId}/photos`, { method: "POST", body: fd });
    onProgress?.(i + 1, list.length);
  }
}

export function newRound(sessionId: number | string): Promise<{ id: number }> {
  return api<{ id: number }>(`/sessions/${sessionId}/rounds`, { method: "POST" });
}

/** The round new photos go to: the last one while it is not confirmed, else a new one. */
export async function roundToShoot(sess: SessionOut): Promise<number> {
  const last = sess.rounds?.at(-1);
  if (last && last.status !== "confirmed") return last.id;
  return (await newRound(sess.id)).id;
}

/** Uploads with a progress toast; returns false (after showing the error) on failure. */
export async function uploadWithToast(
  roundId: number,
  files: File[],
  toast: {
    loading: (m: string, o?: { id?: string | number }) => string | number;
    success: (m: string, o?: { id?: string | number }) => string | number;
    error: (m: string, o?: { id?: string | number }) => string | number;
  },
): Promise<boolean> {
  const total = files.filter(isImage).length;
  if (!total) {
    toast.error("Chỉ nhận file ảnh (JPEG, PNG, HEIC)");
    return false;
  }
  const id = toast.loading(`Đang tải ảnh 0/${total}…`);
  try {
    await uploadClassPhotos(roundId, files, (done) => toast.loading(`Đang tải ảnh ${done}/${total}…`, { id }));
    toast.success(`Đã tải ${total} ảnh, đang nhận diện…`, { id });
    return true;
  } catch (e) {
    toast.error((e as Error).message, { id });
    return false;
  }
}
