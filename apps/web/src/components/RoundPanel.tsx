"use client";

import { CameraIcon, CheckCheckIcon, CheckIcon, ImageUpIcon, Loader2Icon, SearchIcon, SparklesIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ErrorAlert } from "@/components/app";
import { liveCameraSupported, useCameraCapture } from "@/components/CameraCapture";
import { PhotoWithBoxes } from "@/components/PhotoWithBoxes";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { DECISION_LABEL, DECISION_STROKE, ROUND_STATUS_LABEL, formatClock } from "@/lib/labels";
import type { RoundOut, RoundResult } from "@/lib/types";
import { cn } from "@/lib/utils";

export function RoundPanel({
  round,
  sessionClosed,
  onConfirmed,
  autoCamera = false,
}: {
  round: RoundOut;
  sessionClosed: boolean;
  onConfirmed: () => void;
  /** Open the camera as soon as the round can take photos (one-tap start from the timetable). */
  autoCamera?: boolean;
}) {
  const [result, setResult] = useState<RoundResult | null>(null);
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState<{ done: number; total: number } | null>(null);
  const [query, setQuery] = useState("");
  const [dragging, setDragging] = useState(false);

  const load = useCallback(
    () =>
      api<RoundResult>(`/rounds/${round.id}/result`)
        .then((r) => {
          setResult(r);
          if (r.round.status !== "processing") setChecked(new Set(r.proposed_present_ids));
        })
        .catch((e: Error) => setError(e.message)),
    [round.id],
  );

  useEffect(() => {
    load();
  }, [load]);

  // Poll every 2 s while photos are being processed.
  const polling = result?.round.status === "processing" && result.photos.length > 0;
  useEffect(() => {
    if (!polling) return;
    const t = setInterval(() => load(), 2000);
    return () => clearInterval(t);
  }, [polling, load]);

  async function upload(files: FileList | File[] | null) {
    const list = Array.from(files ?? []).filter((f) => f.type.startsWith("image/") || /\.(heic|heif)$/i.test(f.name));
    if (!list.length) return;
    setError(null);
    setUploading({ done: 0, total: list.length });
    try {
      for (const [i, f] of list.entries()) {
        const fd = new FormData();
        fd.append("file", f);
        await api(`/rounds/${round.id}/photos`, { method: "POST", body: fd });
        setUploading({ done: i + 1, total: list.length });
      }
      toast.success(`Đã tải ${list.length} ảnh, đang nhận diện…`);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(null);
    }
  }

  const camera = useCameraCapture({
    facing: "environment",
    max: 10,
    onCapture: (files) => void upload(files),
    title: `Chụp ảnh lớp · Lượt ${round.round_no}`,
    hint: "Đứng ở đầu lớp, chụp mỗi ảnh một khu vực. Chụp xong bấm Xong để tải lên.",
  });
  const canUpload = !!result && result.round.status !== "confirmed" && !sessionClosed;
  const startCamera = camera.start;
  const autoStarted = useRef(false);
  useEffect(() => {
    // Only the live viewfinder opens without a tap; the phone's camera app needs one.
    if (!autoCamera || !canUpload || autoStarted.current || !liveCameraSupported()) return;
    autoStarted.current = true;
    startCamera();
  }, [autoCamera, canUpload, startCamera]);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await api(`/rounds/${round.id}/confirm`, {
        method: "POST",
        body: JSON.stringify({ present_student_ids: Array.from(checked) }),
      });
      toast.success(`Đã xác nhận lượt ${round.round_no}: ${checked.size} sinh viên có mặt`);
      await load();
      onConfirmed();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!result) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="aspect-video w-full" />
      </div>
    );
  }
  const status = result.round.status;
  const editable = status === "review" && !sessionClosed;
  const review = new Set(result.needs_review_ids);
  const proposed = new Set(result.proposed_present_ids);
  const prev = new Set(result.previously_seen_ids);
  const q = query.trim().toLowerCase();
  const roster = [...result.roster]
    .filter((s) => !q || s.student_code.toLowerCase().includes(q) || s.full_name.toLowerCase().includes(q))
    // Uncertain first, so the lecturer looks at them before confirming.
    .sort((a, b) => Number(review.has(b.id)) - Number(review.has(a.id)));
  const decisionCounts = Object.keys(DECISION_LABEL)
    .map((k) => [k, result.detections.filter((d) => d.decision === k).length] as const)
    .filter(([, n]) => n > 0);
  const toggle = (id: number, on: boolean) => {
    const next = new Set(checked);
    if (on) next.add(id);
    else next.delete(id);
    setChecked(next);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-base font-semibold">Lượt {result.round.round_no}</span>
        <span className="text-muted-foreground">lúc {formatClock(result.round.taken_at)}</span>
        <Badge variant={status === "confirmed" ? "success" : status === "review" ? "warning" : "secondary"}>
          {status === "processing" && result.photos.length > 0 && <Loader2Icon className="animate-spin" />}
          {ROUND_STATUS_LABEL[status] ?? status}
        </Badge>
      </div>

      {canUpload && (
        <div className="space-y-2">
        <Button type="button" disabled={!!uploading} onClick={camera.start} className="h-12 w-full text-base">
          <CameraIcon /> Mở camera chụp ảnh lớp
        </Button>
        {camera.element}
        <label
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            void upload(e.dataTransfer.files);
          }}
          className={cn(
            "flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed px-4 py-8 text-center transition-colors hover:border-primary/50 hover:bg-accent/40",
            dragging && "border-primary bg-accent/60",
            uploading && "pointer-events-none opacity-80",
          )}
        >
          <span className="grid size-12 place-items-center rounded-full bg-accent text-accent-foreground">
            {uploading ? <Loader2Icon className="size-6 animate-spin" /> : <ImageUpIcon className="size-6" />}
          </span>
          <span className="font-medium">
            {uploading ? `Đang tải ảnh ${uploading.done}/${uploading.total}…` : "Hoặc chọn ảnh có sẵn"}
          </span>
          <span className="max-w-sm text-xs text-muted-foreground">
            Từ thư viện ảnh hoặc kéo thả vào đây. Có thể chọn nhiều ảnh, mỗi ảnh một khu vực của lớp. Một sinh viên xuất hiện ở nhiều ảnh chỉ được tính một lần.
          </span>
          {uploading && <Progress value={(uploading.done / uploading.total) * 100} className="mt-2 max-w-xs" />}
          <input
            type="file"
            accept="image/*,.heic,.heif"
            multiple
            className="sr-only"
            disabled={!!uploading}
            onChange={(e) => {
              void upload(e.target.files);
              e.target.value = "";
            }}
          />
        </label>
        </div>
      )}
      <ErrorAlert error={error} />

      {result.photos.length > 0 && (
        <div className="grid gap-3 md:grid-cols-2">
          {result.photos.map((p) =>
            p.url && p.width && p.height ? (
              <PhotoWithBoxes
                key={p.id}
                url={p.url}
                width={p.width}
                height={p.height}
                detections={result.detections.filter((d) => d.photo_id === p.id)}
                roster={result.roster}
              />
            ) : (
              <div key={p.id} className="flex aspect-video items-center justify-center gap-2 rounded-xl border bg-muted/40 text-sm text-muted-foreground">
                {p.status === "failed" ? (
                  `Ảnh #${p.id} lỗi (${p.error})`
                ) : (
                  <>
                    <Loader2Icon className="size-4 animate-spin" /> Đang nhận diện…
                  </>
                )}
              </div>
            ),
          )}
        </div>
      )}

      {decisionCounts.length > 0 && (
        <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
          {decisionCounts.map(([k, n]) => (
            <span key={k} className="flex items-center gap-1.5 text-muted-foreground">
              <span className="size-3 rounded-[3px] border-2" style={{ borderColor: DECISION_STROKE[k] }} />
              {DECISION_LABEL[k]}
              <span className="font-medium text-foreground tabular-nums">{n}</span>
            </span>
          ))}
        </div>
      )}

      {status !== "processing" && (
        <div className="space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-muted-foreground">
              Tích những sinh viên có mặt. Ô <span className="font-medium text-amber-700">viền vàng</span> là AI chưa chắc chắn.
            </p>
            {editable && (
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => setChecked(new Set(proposed))}>
                  <SparklesIcon /> Theo AI
                </Button>
                <Button size="sm" variant="outline" onClick={() => setChecked(new Set(result.roster.map((s) => s.id)))}>
                  <CheckCheckIcon /> Tất cả
                </Button>
              </div>
            )}
          </div>
          {result.roster.length > 8 && (
            <div className="relative">
              <SearchIcon className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input placeholder="Tìm sinh viên" className="pl-9" value={query} onChange={(e) => setQuery(e.target.value)} />
            </div>
          )}
          <ul className="grid gap-2 sm:grid-cols-2">
            {roster.map((s) => {
              const on = checked.has(s.id);
              return (
                <li key={s.id}>
                  <label
                    className={cn(
                      "flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-sm transition-colors",
                      on ? "border-primary/40 bg-accent/50" : "hover:bg-muted/50",
                      review.has(s.id) && "border-amber-400 bg-amber-50",
                      !editable && "cursor-default",
                    )}
                  >
                    <Checkbox checked={on} disabled={!editable} onCheckedChange={(v) => toggle(s.id, v === true)} />
                    <span className="w-20 shrink-0 font-mono text-xs text-muted-foreground">{s.student_code}</span>
                    <span className="min-w-0 flex-1 truncate">{s.full_name}</span>
                    {review.has(s.id) && <Badge variant="warning">kiểm tra</Badge>}
                    {result.round.round_no > 1 && on && !prev.has(s.id) && <Badge variant="accent">mới</Badge>}
                    {!s.has_face && <Badge variant="secondary">chưa có mặt</Badge>}
                  </label>
                </li>
              );
            })}
          </ul>
          {editable && (
            <div className="sticky bottom-3 z-10 flex items-center justify-between gap-3 rounded-xl border bg-card/95 p-3 shadow-lg backdrop-blur">
              <span className="text-sm">
                <span className="text-lg font-semibold tabular-nums">{checked.size}</span>
                <span className="text-muted-foreground"> / {result.roster.length} có mặt</span>
              </span>
              <Button onClick={() => void confirm()} disabled={busy}>
                {busy ? <Loader2Icon className="animate-spin" /> : <CheckIcon />}
                Xác nhận lượt {result.round.round_no}
              </Button>
            </div>
          )}
        </div>
      )}
      {status === "processing" && result.photos.length === 0 && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <ImageUpIcon className="size-4" /> Chưa có ảnh cho lượt này.
        </p>
      )}
    </div>
  );
}
