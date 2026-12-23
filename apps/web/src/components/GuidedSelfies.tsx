"use client";

import {
  CameraIcon,
  CheckIcon,
  ChevronsDownIcon,
  ChevronsLeftIcon,
  ChevronsRightIcon,
  ChevronsUpIcon,
  Loader2Icon,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { cameraError, markFrontCameraShot } from "@/components/CameraCapture";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { currentStep, nextStep, observe, startGuide, type GuideState, type GuideView, type PoseId, type PoseStep } from "@/lib/faceGuide";
import { loadFaceLandmarker, measureFrame } from "@/lib/faceLandmarker";
import { cn } from "@/lib/utils";

export type PoseShot = { pose: PoseId; file: File };

/** The viewfinder is a mirror, so the student's left is the left of the screen. */
const ARROWS: Partial<Record<PoseId, { icon: LucideIcon; place: string }>> = {
  left: { icon: ChevronsLeftIcon, place: "left-1 top-1/2 -translate-y-1/2" },
  right: { icon: ChevronsRightIcon, place: "right-1 top-1/2 -translate-y-1/2" },
  up: { icon: ChevronsUpIcon, place: "top-1 left-1/2 -translate-x-1/2" },
  down: { icon: ChevronsDownIcon, place: "bottom-1 left-1/2 -translate-x-1/2" },
};

// The viewfinder and the photos are the middle 3:4 of the camera picture.
const ASPECT = 3 / 4;
/** Height of the picture the face model looks at: enough for it, and quick on a phone. */
const ANALYSE_HEIGHT = 480;
const FRAME_MS = 66;

function crop(video: HTMLVideoElement) {
  const { videoWidth: vw, videoHeight: vh } = video;
  const w = Math.min(vw, vh * ASPECT);
  const h = w / ASPECT;
  return { x: (vw - w) / 2, y: (vh - h) / 2, w, h };
}

function draw(video: HTMLVideoElement, canvas: HTMLCanvasElement, height: number): void {
  const c = crop(video);
  canvas.height = Math.round(Math.min(height, c.h));
  canvas.width = Math.round(canvas.height * ASPECT);
  canvas.getContext("2d")?.drawImage(video, c.x, c.y, c.w, c.h, 0, 0, canvas.width, canvas.height);
}

const START: GuideView = { message: "", good: false, progress: 0, done: false, stuck: false };

/**
 * Takes one selfie per pose by itself: the student turns their head, the photo is taken once the
 * pose is right and still, and the next pose follows. No countdown and nothing to press.
 */
export function GuidedSelfies({
  steps,
  optionalFrom,
  onDone,
  onManual,
}: {
  steps: PoseStep[];
  /** Steps from this one on may be skipped. */
  optionalFrom: number;
  /** All steps done, or closed early: with the photos taken so far. */
  onDone: (shots: PoseShot[]) => void;
  /** Take the photos by hand instead; `failed` when this browser cannot run the guide. */
  onManual: (shots: PoseShot[], failed: boolean) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [modelReady, setModelReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [view, setView] = useState<GuideView>(START);
  const [flash, setFlash] = useState(false);
  const guide = useRef<GuideState>(startGuide(steps));
  const best = useRef<{ canvas: HTMLCanvasElement; sharpness: number } | null>(null);
  const shots = useRef<PoseShot[]>([]);
  const callbacks = useRef({ onDone, onManual });
  useEffect(() => {
    callbacks.current = { onDone, onManual };
  });

  useEffect(() => {
    let stream: MediaStream | null = null;
    let cancelled = false;
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: { ideal: "user" }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false })
      .then(async (s) => {
        if (cancelled) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        const el = video.current;
        if (!el) return;
        el.srcObject = s;
        await el.play().catch(() => undefined);
        if (!cancelled) setCameraReady(true);
      })
      .catch((e: unknown) => !cancelled && setError(cameraError(e)));
    loadFaceLandmarker()
      .then(() => !cancelled && setModelReady(true))
      .catch(() => !cancelled && callbacks.current.onManual(shots.current, true));
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  /** Keep the photo on this canvas (none = the step was skipped) and show the next step. */
  const finishStep = useCallback((pose: PoseId, canvas: HTMLCanvasElement | null) => {
    best.current = null;
    const after = guide.current.index;
    setIndex(after);
    setView(START);
    const last = after >= guide.current.steps.length;
    if (!canvas) {
      if (last) callbacks.current.onDone(shots.current);
      return;
    }
    setFlash(true);
    setTimeout(() => setFlash(false), 150);
    navigator.vibrate?.(40);
    canvas.toBlob(
      (blob) => {
        if (blob) {
          const file = new File([blob], `selfie-${pose}.jpg`, { type: "image/jpeg" });
          markFrontCameraShot(file);
          shots.current = [...shots.current, { pose, file }];
        }
        if (last) callbacks.current.onDone(shots.current);
      },
      "image/jpeg",
      0.92,
    );
  }, []);

  useEffect(() => {
    if (!cameraReady || !modelReady) return;
    let raf = 0;
    let stopped = false;
    let lastRun = 0;
    const small = document.createElement("canvas");
    void loadFaceLandmarker().then((landmarker) => {
      const tick = (now: number) => {
        if (stopped) return;
        raf = requestAnimationFrame(tick);
        const el = video.current;
        const step = currentStep(guide.current);
        if (!el?.videoWidth || !step || now - lastRun < FRAME_MS) return;
        lastRun = now;
        draw(el, small, ANALYSE_HEIGHT);
        let measured: ReturnType<typeof measureFrame>;
        try {
          measured = measureFrame(landmarker, small, now);
        } catch {
          stopped = true;
          callbacks.current.onManual(shots.current, true);
          return;
        }
        const r = observe(guide.current, measured.observation, now);
        guide.current = r.state;
        if (r.view.good) {
          // Of the frames held still, the sharpest one is kept.
          if (measured.sharpness >= (best.current?.sharpness ?? -1)) {
            const canvas = best.current?.canvas ?? document.createElement("canvas");
            draw(el, canvas, Infinity);
            best.current = { canvas, sharpness: measured.sharpness };
          }
        } else if (r.state.heldSince === null) {
          best.current = null;
        }
        if (r.view.done) finishStep(step.id, best.current?.canvas ?? null);
        else setView(r.view);
      };
      if (!stopped) raf = requestAnimationFrame(tick);
    });
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
    };
  }, [cameraReady, modelReady, finishStep]);

  /** For a pose the guide will not accept: take it as it is, or leave it out. */
  function byHand(take: boolean) {
    const step = currentStep(guide.current);
    if (!step) return;
    let canvas: HTMLCanvasElement | null = null;
    if (take && video.current?.videoWidth) {
      canvas = document.createElement("canvas");
      draw(video.current, canvas, Infinity);
    }
    guide.current = nextStep(guide.current);
    finishStep(step.id, canvas);
  }

  const step = steps[index];
  const running = cameraReady && modelReady && !error;
  const arrow = step && running && !view.good ? ARROWS[step.id] : undefined;
  return (
    <Dialog open onOpenChange={(o) => !o && onDone(shots.current)}>
      <DialogContent className="max-h-[100dvh] grid-cols-[minmax(0,1fr)] gap-3 overflow-y-auto p-4 sm:max-w-md sm:p-6" onOpenAutoFocus={(e) => e.preventDefault()}>
        <DialogHeader className="pr-10">
          <DialogTitle>Chụp khuôn mặt</DialogTitle>
          <DialogDescription>Làm theo hướng dẫn, ảnh tự chụp khi đúng tư thế.</DialogDescription>
        </DialogHeader>

        <ol className="flex gap-1.5" aria-label="Các tư thế">
          {steps.map((s, i) => (
            <li
              key={s.id}
              aria-current={i === index ? "step" : undefined}
              className={cn("h-1.5 flex-1 rounded-full bg-muted-foreground/20", i < index && "bg-emerald-500", i === index && "bg-primary")}
            >
              <span className="sr-only">
                {s.label}
                {i < index && " (xong)"}
              </span>
            </li>
          ))}
        </ol>

        <p aria-live="polite" className={cn("min-h-7 text-center font-semibold sm:text-lg", view.good && "text-emerald-700")}>
          {error ? "" : !running ? "Đang chuẩn bị…" : view.message || step?.instruction || "Xong!"}
        </p>

        <div className="relative mx-auto aspect-[3/4] max-h-[58dvh] w-full max-w-[43.5dvh] overflow-hidden rounded-xl bg-black">
          <video ref={video} playsInline muted className={cn("size-full -scale-x-100 object-cover", !cameraReady && "opacity-0")} />
          {!error && (
            <svg viewBox="0 0 300 400" className="pointer-events-none absolute inset-0 size-full" aria-hidden>
              <path d="M0 0H300V400H0Z M150 62A104 138 0 1 0 150 338A104 138 0 1 0 150 62Z" fillRule="evenodd" fill="rgb(0 0 0 / 0.45)" />
              <ellipse cx="150" cy="200" rx="104" ry="138" fill="none" stroke="rgb(255 255 255 / 0.55)" strokeWidth="5" />
              <path
                d="M150 62A104 138 0 1 1 150 338A104 138 0 1 1 150 62"
                pathLength={100}
                strokeDasharray={`${view.progress * 100} 100`}
                fill="none"
                strokeWidth="7"
                strokeLinecap="round"
                className={cn("transition-[stroke-dasharray] duration-100", view.good ? "stroke-emerald-400" : "stroke-amber-300", view.progress === 0 && "opacity-0")}
              />
            </svg>
          )}
          {arrow && (
            <span className={cn("absolute text-amber-300 drop-shadow", arrow.place)}>
              <arrow.icon className="size-14 motion-safe:animate-pulse" strokeWidth={2.5} />
            </span>
          )}
          {!running && !error && (
            <div className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-white">
              <span className="flex flex-col items-center gap-2">
                <Loader2Icon className="size-6 animate-spin" />
                {cameraReady ? "Đang tải phần hướng dẫn. Lần đầu khoảng 7 MB, những lần sau mở ngay." : "Đang mở camera…"}
              </span>
            </div>
          )}
          {error && (
            <div className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-white">
              <p>{error}</p>
            </div>
          )}
          <div className={cn("pointer-events-none absolute inset-0 grid place-items-center bg-white/80 transition-opacity duration-150", flash ? "opacity-100" : "opacity-0")}>
            <CheckIcon className="size-20 text-emerald-600" strokeWidth={3} />
          </div>
        </div>

        <div className="flex min-h-11 flex-wrap items-center justify-center gap-2">
          {running && view.stuck && step ? (
            <>
              <Button type="button" onClick={() => byHand(true)}>
                <CameraIcon /> Chụp luôn
              </Button>
              {index >= optionalFrom && (
                <Button type="button" variant="outline" onClick={() => byHand(false)}>
                  Bỏ qua bước này
                </Button>
              )}
            </>
          ) : (
            <Button type="button" variant="ghost" size="sm" onClick={() => onManual(shots.current, false)}>
              Tự chụp từng ảnh
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
