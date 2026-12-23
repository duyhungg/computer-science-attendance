"use client";

import { CameraIcon, CheckIcon, ImagePlusIcon, Loader2Icon, SwitchCameraIcon, XIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

type Facing = "environment" | "user";

// Front-camera shots are saved as the real (unmirrored) image, which is what the face engine
// and the classroom camera see. The viewfinder is a mirror, though, so show these shots
// mirrored too, or they look flipped left-right to the student. Display only.
const frontCameraShots = new WeakSet<File>();

export function markFrontCameraShot(file: File): void {
  frontCameraShots.add(file);
}

/** Whether to show this file mirrored: a front-camera shot taken in the live viewfinder. */
export function showMirrored(file: File): boolean {
  return frontCameraShots.has(file);
}

/** Live camera needs getUserMedia and a secure context (HTTPS or localhost). */
export function liveCameraSupported(): boolean {
  return typeof window !== "undefined" && window.isSecureContext && !!navigator.mediaDevices?.getUserMedia;
}

export function cameraError(err: unknown): string {
  const name = err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError" || name === "SecurityError")
    return "Trình duyệt đang chặn camera. Bấm biểu tượng ổ khoá trên thanh địa chỉ để cho phép, hoặc dùng camera của máy bên dưới.";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "Không tìm thấy camera trên thiết bị này.";
  if (name === "NotReadableError") return "Camera đang được ứng dụng khác sử dụng. Đóng ứng dụng đó rồi thử lại.";
  return "Không mở được camera.";
}

type CameraOptions = {
  facing: Facing;
  max: number;
  /** Fewer shots than this: remind the user to take another one. They may still finish. */
  recommended?: number;
  onCapture: (files: File[]) => void;
  title: string;
  hint?: string;
};

/**
 * Opens the camera from any control: with a live camera a viewfinder that can take several
 * shots in a row, otherwise (old browser, HTTP) the phone's own camera app. Render `element`.
 */
export function useCameraCapture({ facing, max, recommended, onCapture, title, hint }: CameraOptions) {
  const [open, setOpen] = useState(false);
  const native = useRef<HTMLInputElement>(null);
  const start = useCallback(() => (liveCameraSupported() ? setOpen(true) : native.current?.click()), []);
  const element = (
    <>
      <input
        ref={native}
        type="file"
        accept="image/*"
        capture={facing}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          onCapture(Array.from(e.target.files ?? []).slice(0, max));
          e.target.value = "";
        }}
      />
      {open && (
        <CameraDialog
          facing={facing}
          max={max}
          recommended={recommended}
          title={title}
          hint={hint}
          onClose={() => setOpen(false)}
          onDone={(files) => {
            setOpen(false);
            if (files.length) onCapture(files);
          }}
          onFallback={() => {
            setOpen(false);
            native.current?.click();
          }}
        />
      )}
    </>
  );
  return { start, element };
}

/** "Open camera" button: see useCameraCapture. */
export function CameraButton({
  disabled,
  label = "Mở camera",
  variant = "default",
  className,
  ...options
}: CameraOptions & {
  disabled?: boolean;
  label?: string;
  variant?: "default" | "outline";
  className?: string;
}) {
  const camera = useCameraCapture(options);
  return (
    <>
      <Button type="button" variant={variant} disabled={disabled || options.max <= 0} onClick={camera.start} className={className}>
        <CameraIcon /> {label}
      </Button>
      {camera.element}
    </>
  );
}

function CameraDialog({
  facing: initialFacing,
  max,
  recommended = 0,
  title,
  hint,
  onClose,
  onDone,
  onFallback,
}: {
  facing: Facing;
  max: number;
  recommended?: number;
  title: string;
  hint?: string;
  onClose: () => void;
  onDone: (files: File[]) => void;
  onFallback: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [facing, setFacing] = useState<Facing>(initialFacing);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [canSwitch, setCanSwitch] = useState(false);
  const [shots, setShots] = useState<File[]>([]);
  const [flash, setFlash] = useState(false);
  const previews = useMemo(() => shots.map((f) => URL.createObjectURL(f)), [shots]);
  useEffect(() => () => previews.forEach((u) => URL.revokeObjectURL(u)), [previews]);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let cancelled = false;
    // Class photos want as many pixels as the camera gives (faces at the back are small).
    const size = facing === "environment" ? { width: { ideal: 3840 }, height: { ideal: 2160 } } : { width: { ideal: 1920 }, height: { ideal: 1080 } };
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: { ideal: facing }, ...size }, audio: false })
      .then(async (s) => {
        if (cancelled) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        const el = video.current;
        if (!el) return;
        el.srcObject = s;
        await el.play().catch(() => undefined);
        setReady(true);
        const devices = await navigator.mediaDevices.enumerateDevices();
        setCanSwitch(devices.filter((d) => d.kind === "videoinput").length > 1);
      })
      .catch((e: unknown) => !cancelled && setError(cameraError(e)));
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [facing]);

  const shoot = useCallback(() => {
    const el = video.current;
    if (!el || !el.videoWidth || shots.length >= max) return;
    const canvas = document.createElement("canvas");
    canvas.width = el.videoWidth;
    canvas.height = el.videoHeight;
    canvas.getContext("2d")?.drawImage(el, 0, 0); // the real (unmirrored) image
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const file = new File([blob], `camera-${Date.now()}.jpg`, { type: "image/jpeg" });
        if (facing === "user") frontCameraShots.add(file);
        setShots((prev) => [...prev, file].slice(0, max));
      },
      "image/jpeg",
      0.92,
    );
    setFlash(true);
    setTimeout(() => setFlash(false), 120);
  }, [facing, max, shots.length]);

  const full = shots.length >= max;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[100dvh] gap-3 overflow-y-auto p-4 sm:max-w-3xl sm:p-6">
        <DialogHeader className="pr-8">
          <DialogTitle>{title}</DialogTitle>
          {hint && <DialogDescription>{hint}</DialogDescription>}
        </DialogHeader>

        <div className="relative overflow-hidden rounded-xl bg-black">
          <video
            ref={video}
            playsInline
            muted
            className={cn("max-h-[60dvh] w-full object-contain", facing === "user" && "-scale-x-100", !ready && "opacity-0")}
          />
          {!ready && !error && (
            <div className="absolute inset-0 grid place-items-center text-sm text-white/80">
              <span className="flex items-center gap-2">
                <Loader2Icon className="size-4 animate-spin" /> Đang mở camera…
              </span>
            </div>
          )}
          {error && (
            <div className="grid min-h-60 place-items-center p-6 text-center text-sm text-white/90">
              <div className="space-y-3">
                <p>{error}</p>
                <Button type="button" variant="outline" className="text-foreground" onClick={onFallback}>
                  <ImagePlusIcon /> Dùng camera của máy
                </Button>
              </div>
            </div>
          )}
          <div className={cn("pointer-events-none absolute inset-0 bg-white transition-opacity duration-100", flash ? "opacity-70" : "opacity-0")} />
          {ready && (
            <span className="absolute top-2 left-2 rounded-full bg-black/60 px-2.5 py-1 text-xs font-medium text-white tabular-nums">
              {shots.length}/{max} ảnh
            </span>
          )}
        </div>

        {shots.length > 0 && (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {previews.map((url, i) => (
              <div key={url} className="relative size-16 shrink-0 overflow-hidden rounded-lg border">
                {/* eslint-disable-next-line @next/next/no-img-element -- local preview */}
                <img
                  src={url}
                  alt={`Ảnh đã chụp ${i + 1}`}
                  className={cn("size-full object-cover", showMirrored(shots[i]) && "-scale-x-100")}
                />
                <button
                  type="button"
                  aria-label="Bỏ ảnh này"
                  onClick={() => setShots(shots.filter((_, j) => j !== i))}
                  className="absolute top-0.5 right-0.5 grid size-5 place-items-center rounded-full bg-black/60 text-white"
                >
                  <XIcon className="size-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="flex items-center justify-between gap-2">
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Đổi camera trước/sau"
            disabled={!canSwitch || !ready}
            onClick={() => {
              setReady(false);
              setError(null);
              setFacing(facing === "user" ? "environment" : "user");
            }}
          >
            <SwitchCameraIcon />
          </Button>
          <button
            type="button"
            aria-label="Chụp"
            disabled={!ready || full}
            onClick={shoot}
            className="grid size-16 place-items-center rounded-full border-4 border-primary/30 bg-primary text-primary-foreground shadow-lg transition-transform active:scale-90 disabled:opacity-40"
          >
            <CameraIcon className="size-7" />
          </button>
          <Button type="button" disabled={!shots.length} onClick={() => onDone(shots)}>
            <CheckIcon /> Xong{shots.length ? ` (${shots.length})` : ""}
          </Button>
        </div>
        {shots.length > 0 && shots.length < recommended && (
          <p className="text-center text-sm font-medium text-amber-700">
            Chụp thêm {recommended - shots.length} ảnh từ góc khác để nhận ra nhiều người hơn.
          </p>
        )}
        {full && <p className="text-center text-xs text-muted-foreground">Đã đủ {max} ảnh. Bấm Xong để dùng.</p>}
      </DialogContent>
    </Dialog>
  );
}
