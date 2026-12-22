"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ZoomInIcon, ZoomOutIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { protectedImageUrl } from "@/lib/api";
import { DECISION_LABEL, DECISION_STROKE } from "@/lib/labels";
import type { DetectionOut, RosterEntry } from "@/lib/types";

type Photo = {
  url: string;
  /** A smaller copy: what the page shows. The original loads when the photo is opened. */
  previewUrl?: string | null;
  /** Size of the original, the coordinates of the boxes. */
  width: number;
  height: number;
  detections: DetectionOut[];
  roster: RosterEntry[];
};

function useProtectedImage(url: string): string | null {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let objectUrl: string | null = null;
    let gone = false;
    protectedImageUrl(url)
      .then((u) => {
        if (gone) return URL.revokeObjectURL(u);
        objectUrl = u;
        setSrc(u);
      })
      .catch(() => setSrc(null));
    return () => {
      gone = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url]);
  return src;
}

/** A class photo with a box around each face. Tap it to see the original, larger. */
export function PhotoWithBoxes(props: Photo) {
  const [open, setOpen] = useState(false);
  const src = useProtectedImage(props.previewUrl ?? props.url);
  if (!src) return <Skeleton className="w-full rounded-xl" style={{ aspectRatio: `${props.width} / ${props.height}` }} />;
  return (
    <>
      <button
        type="button"
        aria-label="Xem ảnh lớn"
        onClick={() => setOpen(true)}
        className="block w-full cursor-zoom-in overflow-hidden rounded-xl border bg-muted outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <Boxes {...props} src={src} animate />
      </button>
      {open && <PhotoViewer {...props} preview={src} onClose={() => setOpen(false)} />}
    </>
  );
}

const ZOOMS = [1, 2, 3.5];

function PhotoViewer({ preview, onClose, ...photo }: Photo & { preview: string; onClose: () => void }) {
  const full = useProtectedImage(photo.url);
  const [zoom, setZoom] = useState(0);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[100dvh] max-w-[100vw] grid-cols-[minmax(0,1fr)] gap-3 p-3 sm:max-w-[min(1200px,96vw)] sm:p-5">
        <DialogHeader className="pr-10">
          <DialogTitle>Ảnh lớp</DialogTitle>
          <DialogDescription>{full ? "Phóng to rồi kéo để xem từng khuôn mặt." : "Đang tải ảnh gốc…"}</DialogDescription>
        </DialogHeader>
        <div className="max-h-[75dvh] overflow-auto rounded-lg bg-muted">
          <div style={{ width: `${ZOOMS[zoom] * 100}%` }}>
            <Boxes {...photo} src={full ?? preview} />
          </div>
        </div>
        <div className="flex justify-center gap-2">
          <Button variant="outline" disabled={zoom === 0} onClick={() => setZoom(zoom - 1)}>
            <ZoomOutIcon /> Thu nhỏ
          </Button>
          <Button variant="outline" disabled={zoom === ZOOMS.length - 1} onClick={() => setZoom(zoom + 1)}>
            <ZoomInIcon /> Phóng to
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Boxes({ src, width, height, detections, roster, animate = false }: Photo & { src: string; animate?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  // Boxes "lock on" one after another once the photo is shown.
  useGSAP(
    () => {
      if (!animate) return;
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

  return (
    <div ref={ref} className="relative" style={{ aspectRatio: `${width} / ${height}` }}>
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
