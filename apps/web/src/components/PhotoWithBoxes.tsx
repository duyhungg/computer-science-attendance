"use client";

import { useEffect, useState } from "react";
import { protectedImageUrl } from "@/lib/api";
import { DECISION_STROKE } from "@/lib/labels";
import type { DetectionOut, RosterEntry } from "@/lib/types";

export function PhotoWithBoxes({
  url,
  width,
  height,
  detections,
  roster,
}: {
  url: string;
  width: number;
  height: number;
  detections: DetectionOut[];
  roster: RosterEntry[];
}) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let objectUrl: string | null = null;
    protectedImageUrl(url)
      .then((u) => {
        objectUrl = u;
        setSrc(u);
      })
      .catch(() => setSrc(null));
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url]);

  const codeOf = (id: number | null | undefined) => roster.find((r) => r.id === id)?.student_code ?? "?";
  const stroke = Math.max(2, width / 400);
  const font = Math.max(12, width / 60);

  if (!src) return <div className="aspect-video animate-pulse rounded-lg bg-slate-100" />;
  return (
    <div className="relative">
      {/* eslint-disable-next-line @next/next/no-img-element -- protected blob URL */}
      <img src={src} alt="Ảnh lớp" className="w-full rounded-lg" />
      <svg viewBox={`0 0 ${width} ${height}`} className="absolute inset-0 h-full w-full">
        {detections.map((d) => {
          const [x1, y1, x2, y2] = d.bbox;
          const color = DECISION_STROKE[d.decision] ?? "#64748b";
          const label = d.matched_student_id ? codeOf(d.matched_student_id) : d.decision === "unknown" ? "?" : "";
          return (
            <g key={d.id}>
              <rect x={x1} y={y1} width={x2 - x1} height={y2 - y1} fill="none" stroke={color} strokeWidth={stroke} />
              {label && (
                <text x={x1} y={Math.max(font, y1 - 4)} fill={color} fontSize={font} fontWeight={600}>
                  {label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
