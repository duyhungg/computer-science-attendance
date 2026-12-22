"use client";

import { api } from "@/lib/api";
import { shrinkImage } from "@/lib/image";
import type { SessionOut } from "@/lib/types";

/** The server refuses larger files (MAX_UPLOAD_MB). */
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
/** The server reads class photos at most this many px on the long side (face_ai load_image). */
const CLASS_PHOTO_MAX_SIDE = 2560;

/**
 * Class photos go up untouched: re-encoding them in the browser costs a little recognition
 * (measured with eval/run_month.py: recall 52.3 % -> 50.6 %). Only a file the server would
 * refuse is shrunk.
 */
async function prepare(f: File): Promise<File> {
  return f.size > MAX_UPLOAD_BYTES ? shrinkImage(f, CLASS_PHOTO_MAX_SIDE, 0.92) : f;
}

export function isImage(f: File): boolean {
  return f.type.startsWith("image/") || /\.(heic|heif)$/i.test(f.name);
}

/** Photos sent at the same time: a phone's uplink gains little from more. */
const PARALLEL_UPLOADS = 2;

/** Uploads class photos to a round, a couple at a time. Stops at the first failure. */
export async function uploadClassPhotos(
  roundId: number,
  files: File[],
  onProgress?: (done: number, total: number) => void,
): Promise<void> {
  const list = files.filter(isImage);
  let next = 0;
  let done = 0;
  let failed = false;
  async function sender(): Promise<void> {
    while (!failed && next < list.length) {
      const f = list[next++];
      try {
        const fd = new FormData();
        fd.append("file", await prepare(f));
        await api(`/rounds/${roundId}/photos`, { method: "POST", body: fd });
      } catch (e) {
        failed = true;
        throw e;
      }
      onProgress?.(++done, list.length);
    }
  }
  // Wait for every sender, so nothing is still uploading when the caller hears of a failure.
  const results = await Promise.allSettled(Array.from({ length: PARALLEL_UPLOADS }, sender));
  const bad = results.find((r) => r.status === "rejected");
  if (bad) throw bad.reason;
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
