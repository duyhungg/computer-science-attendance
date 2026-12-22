"use client";

import { useEffect, useState } from "react";
import { protectedImageUrl } from "@/lib/api";
import type { DetectionOut } from "@/lib/types";
import { cn } from "@/lib/utils";

// Layout of GET /photos/{id}/faces: services/api/app/services/photo_images.py.
const COLUMNS = 8;

export type FaceSheet = { url: string; order: number[] };

/** The cut-out faces of these photos, by photo id. The server builds them on request. */
export function useFaceSheets(photoIds: number[], detections: DetectionOut[]): Map<number, FaceSheet> {
  const [urls, setUrls] = useState<Map<number, string>>(new Map());
  const key = photoIds.join(",");
  useEffect(() => {
    const made: string[] = [];
    let gone = false;
    for (const id of key ? key.split(",").map(Number) : []) {
      protectedImageUrl(`/api/v1/photos/${id}/faces`)
        .then((url) => {
          if (gone) return URL.revokeObjectURL(url);
          made.push(url);
          setUrls((cur) => new Map(cur).set(id, url));
        })
        .catch(() => undefined); // the tiles stay grey; names can still be ticked in the list
    }
    return () => {
      gone = true;
      made.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [key]);
  const sheets = new Map<number, FaceSheet>();
  for (const [id, url] of urls) {
    const order = detections
      .filter((d) => d.photo_id === id)
      .map((d) => d.id)
      .sort((a, b) => a - b);
    sheets.set(id, { url, order });
  }
  return sheets;
}

/** One face cut out of a class photo. */
export function FaceTile({
  detection,
  sheets,
  className,
}: {
  detection: DetectionOut;
  sheets: Map<number, FaceSheet>;
  className?: string;
}) {
  const sheet = sheets.get(detection.photo_id);
  const i = sheet ? sheet.order.indexOf(detection.id) : -1;
  if (!sheet || i < 0) return <span className={cn("block aspect-square animate-pulse bg-muted", className)} />;
  const rows = Math.ceil(sheet.order.length / COLUMNS);
  return (
    <span
      role="img"
      aria-label="Khuôn mặt trong ảnh lớp"
      className={cn("block aspect-square bg-muted", className)}
      style={{
        backgroundImage: `url(${sheet.url})`,
        backgroundSize: `${COLUMNS * 100}% ${rows * 100}%`,
        backgroundPosition: `${((i % COLUMNS) / (COLUMNS - 1)) * 100}% ${rows > 1 ? (Math.floor(i / COLUMNS) / (rows - 1)) * 100 : 0}%`,
      }}
    />
  );
}
