"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { useEffect, useRef, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { protectedImageUrl } from "@/lib/api";
import { DECISION_LABEL, DECISION_STROKE } from "@/lib/labels";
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
  const ref = useRef<HTMLDivElement>(null);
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

  // Boxes "lock on" one after another once the photo is shown.
  useGSAP(
    () => {
      if (!src) return;
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        gsap.from("[data-box]", {
          autoAlpha: 0,
          scale: 1.25,
          transformOrigin: "50% 50%",
          transformBox: "fill-box",
          duration: 0.45,
          ease: "back.out(2)",
          stagger: 0.04,
        });
      });
      return () => mm.revert();
    },
    { scope: ref, dependencies: [src, detections.length] },
  );

  const byId = new Map(roster.map((r) => [r.id, r]));
  const stroke = Math.max(2, width / 400);
  const font = Math.max(12, width / 55);

  if (!src) return <Skeleton className="aspect-video w-full rounded-xl" />;
  return (
    <div ref={ref} className="relative overflow-hidden rounded-xl border bg-muted">
      {/* eslint-disable-next-line @next/next/no-img-element -- protected blob URL */}
      <img src={src} alt="Ảnh lớp" className="w-full" />
      <svg viewBox={`0 0 ${width} ${height}`} className="absolute inset-0 h-full w-full" role="img" aria-label="Khuôn mặt nhận diện">
        {detections.map((d) => {
          const [x1, y1, x2, y2] = d.bbox;
          const color = DECISION_STROKE[d.decision] ?? "#64748b";
          const student = d.matched_student_id ? byId.get(d.matched_student_id) : undefined;
          const label = student ? student.student_code : d.decision === "unknown" ? "?" : "";
          const tw = label.length * font * 0.62 + font * 0.6;
          return (
            <g key={d.id} data-box>
              <title>
                {student ? `${student.full_name} · ` : ""}
                {DECISION_LABEL[d.decision] ?? d.decision}
                {d.score ? ` · ${d.score.toFixed(2)}` : ""}
              </title>
              <rect
                x={x1}
                y={y1}
                width={x2 - x1}
                height={y2 - y1}
                rx={stroke * 2}
                fill="none"
                style={{ stroke: color }}
                strokeWidth={stroke}
                strokeDasharray={d.decision === "duplicate" ? `${stroke * 3} ${stroke * 2}` : undefined}
              />
              {label && (
                <>
                  <rect x={x1} y={Math.max(0, y1 - font * 1.35)} width={tw} height={font * 1.3} rx={font * 0.25} style={{ fill: color }} />
                  <text x={x1 + font * 0.3} y={Math.max(font, y1 - font * 0.35)} fill="#fff" fontSize={font} fontWeight={600}>
                    {label}
                  </text>
                </>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
