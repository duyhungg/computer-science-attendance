"use client";

/**
 * Shrink a photo in the browser before uploading it.
 *
 * Phone photos are 3–5 MB; the face engine reads selfies at most `maxSide` px on the long side,
 * so sending the full photo only makes the upload slow on mobile data. Decoding through an
 * <img> applies the EXIF orientation, so the output is upright JPEG without metadata.
 * Falls back to the original file when the browser cannot decode it (HEIC outside Safari)
 * or when re-encoding would not make it smaller; the server accepts both.
 */
export async function shrinkImage(file: File, maxSide = 1280, quality = 0.85): Promise<File> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * scale);
    const h = Math.round(img.naturalHeight * scale);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx || w === 0 || h === 0) return file;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], `${file.name.replace(/\.[^.]*$/, "") || "photo"}.jpg`, { type: "image/jpeg" });
  } catch {
    return file;
  } finally {
    URL.revokeObjectURL(url);
  }
}
