"use client";

import { CameraIcon, CheckCheckIcon, CheckIcon, ChevronDownIcon, ImagePlusIcon, ImageUpIcon, LightbulbIcon, Loader2Icon, SearchIcon, SparklesIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ErrorAlert } from "@/components/app";
import { liveCameraSupported, useCameraCapture } from "@/components/CameraCapture";
import { ReviewFaces, UnknownFaces, matchesQuery, type ReviewFace } from "@/components/FaceReview";
import { useFaceSheets } from "@/components/FaceTile";
import { PhotoWithBoxes } from "@/components/PhotoWithBoxes";
import { ShootOrUpload } from "@/components/ShootOrUpload";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { isImage, uploadClassPhotos } from "@/lib/classPhotos";
import { DECISION_LABEL, DECISION_STROKE, ROUND_STATUS_LABEL, formatClock } from "@/lib/labels";
import type { DetectionOut, RoundOut, RoundResult } from "@/lib/types";
import { cn } from "@/lib/utils";

const NONE: DetectionOut[] = [];

type Filter = "missing" | "seen" | "all";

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
  // What the lecturer changed, on top of what the AI proposes: adding a photo proposes again
  // and must not lose it.
  const [manual, setManual] = useState<Map<number, boolean>>(new Map());
  // Answers about single faces: the student it is, or null for "not who the AI proposed".
  const [faces, setFaces] = useState<Map<number, number | null>>(new Map());
  const [filter, setFilter] = useState<Filter>("missing");
  // The names of a confirmed round stay folded: the session result below lists everybody.
  const [namesOpen, setNamesOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState<{ done: number; total: number } | null>(null);
  const [query, setQuery] = useState("");
  const [dragging, setDragging] = useState(false);

  const load = useCallback(
    () =>
      api<RoundResult>(`/rounds/${round.id}/result`)
        .then(setResult)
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
    const list = Array.from(files ?? []).filter(isImage);
    if (!list.length) return;
    setError(null);
    setUploading({ done: 0, total: list.length });
    try {
      await uploadClassPhotos(round.id, list, (done, total) => setUploading({ done, total }));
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
    recommended: 2,
    onCapture: (files) => void upload(files),
    title: `Chụp ảnh lớp · Lượt ${round.round_no}`,
    hint: "Nên chụp ít nhất 2 ảnh từ góc khác nhau, lớp đông thì 3–4 ảnh chồng lên nhau: ai có mặt trong 2 ảnh dễ được nhận ra hơn. Chụp xong bấm Xong.",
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

  const detections = result?.detections ?? NONE;
  const editable = result?.round.status === "review" && !sessionClosed;
  // Cut-out faces are only needed while there is something to decide.
  const toLookAt = editable ? detections.filter((d) => d.decision === "review" || d.decision === "unknown") : NONE;
  const sheets = useFaceSheets([...new Set(toLookAt.map((d) => d.photo_id))].sort((a, b) => a - b), detections);

  async function confirm(present: number[]) {
    setBusy(true);
    setError(null);
    try {
      await api(`/rounds/${round.id}/confirm`, {
        method: "POST",
        body: JSON.stringify({
          present_student_ids: present,
          // A photo added later may have settled a face in the meantime: leave that one out.
          faces: toLookAt
            .filter((d) => faces.has(d.id) && (faces.get(d.id) === null) === (d.decision === "review"))
            .map((d) => ({ detection_id: d.id, student_id: faces.get(d.id) ?? null })),
        }),
      });
      toast.success(`Đã xác nhận lượt ${round.round_no}: ${present.length} sinh viên có mặt`);
      setManual(new Map());
      setFaces(new Map());
      setFilter("all");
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
  const hasPhotos = result.photos.length > 0;
  const review = new Set(result.needs_review_ids);
  const proposed = new Set(result.proposed_present_ids);
  const prev = new Set(result.previously_seen_ids);
  const byId = new Map(result.roster.map((s) => [s.id, s]));
  const checked = new Set(result.roster.filter((s) => manual.get(s.id) ?? proposed.has(s.id)).map((s) => s.id));
  const reviewFaces: ReviewFace[] = toLookAt.flatMap((d) => {
    const student = d.decision === "review" && d.matched_student_id ? byId.get(d.matched_student_id) : undefined;
    if (!student) return [];
    return [{ detection: d, student, answer: faces.get(d.id) === null ? "no" : checked.has(student.id) ? "yes" : null }];
  });
  const open = new Set(reviewFaces.filter((f) => f.answer === null).map((f) => f.student.id));
  // Groups follow the AI, not the ticks, so a row does not vanish when it is ticked.
  const groups: Record<Filter, (id: number) => boolean> = {
    missing: (id) => !proposed.has(id),
    seen: (id) => proposed.has(id),
    all: () => true,
  };
  const roster = result.roster
    .filter((s) => (query.trim() ? matchesQuery(s, query) : groups[filter](s.id)))
    // Uncertain first, so the lecturer looks at them before confirming.
    .sort((a, b) => Number(review.has(b.id)) - Number(review.has(a.id)));
  const decisionCounts = Object.keys(DECISION_LABEL)
    .map((k) => [k, result.detections.filter((d) => d.decision === k).length] as const)
    .filter(([, n]) => n > 0);
  /** Tick or untick a student; null = back to what the AI proposes. */
  function mark(id: number, on: boolean | null) {
    setManual((cur) => {
      const next = new Map(cur);
      if (on === null) next.delete(id);
      else next.set(id, on);
      return next;
    });
  }
  function setFace(detectionId: number, value: number | null | undefined) {
    setFaces((cur) => {
      const next = new Map(cur);
      if (value === undefined) next.delete(detectionId);
      else next.set(detectionId, value);
      return next;
    });
  }
  function toggle(id: number, on: boolean) {
    mark(id, on);
    // Unticking a student also takes back the face they were given.
    if (!on) for (const [d, s] of faces) if (s === id) setFace(d, undefined);
  }
  function answer(f: ReviewFace, a: "yes" | "no" | null) {
    setFace(f.detection.id, a === "no" ? null : undefined);
    mark(f.student.id, a === "yes" ? true : null);
  }
  function nameFace(detectionId: number, studentId: number | null) {
    const before = faces.get(detectionId);
    if (before) mark(before, null);
    setFace(detectionId, studentId ?? undefined);
    if (studentId !== null) mark(studentId, true);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-base font-semibold">Lượt {result.round.round_no}</span>
        <span className="text-muted-foreground">lúc {formatClock(result.round.taken_at)}</span>
        <Badge variant={status === "confirmed" ? "success" : status === "review" ? "warning" : "secondary"}>
          {status === "processing" && result.photos.length > 0 && <Loader2Icon className="animate-spin" />}
          {ROUND_STATUS_LABEL[status] ?? status}
        </Badge>
        {canUpload && hasPhotos && (
          <span className="ml-auto">
            <ShootOrUpload onCamera={camera.start} onFiles={(files) => void upload(files)}>
              <Button variant="outline" disabled={!!uploading}>
                {uploading ? <Loader2Icon className="animate-spin" /> : <ImagePlusIcon />}
                {uploading ? `Đang tải ${uploading.done}/${uploading.total}` : "Thêm ảnh"}
                <ChevronDownIcon className="opacity-70" />
              </Button>
            </ShootOrUpload>
          </span>
        )}
      </div>
      {camera.element}

      {canUpload && !hasPhotos && (
        <div className="space-y-2">
        <Button type="button" disabled={!!uploading} onClick={camera.start} className="h-12 w-full text-base">
          <CameraIcon /> Mở camera chụp ảnh lớp
        </Button>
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
            Từ thư viện ảnh hoặc kéo thả vào đây. Nên chọn ít nhất 2 ảnh khác góc, lớp đông thì 3–4 ảnh chồng lên nhau. Một sinh viên có trong nhiều ảnh chỉ được tính một lần.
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
        // On a phone the photos sit side by side: swipe instead of scrolling past them all.
        <div
          className={cn(
            "-mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-1 *:shrink-0 *:snap-center md:mx-0 md:grid md:grid-cols-2 md:overflow-visible md:px-0 *:md:w-auto",
            result.photos.length > 1 ? "*:w-[88%]" : "*:w-full",
          )}
        >
          {result.photos.map((p) =>
            p.url && p.width && p.height ? (
              <div key={p.id}>
              <PhotoWithBoxes
                url={p.url}
                previewUrl={p.preview_url}
                width={p.width}
                height={p.height}
                detections={result.detections.filter((d) => d.photo_id === p.id)}
                roster={result.roster}
              />
              </div>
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

      {canUpload && !uploading && status === "review" && result.photos.length === 1 && (
        <Alert>
          <LightbulbIcon />
          <AlertTitle>Mới có 1 ảnh</AlertTitle>
          <AlertDescription className="space-y-2">
            <p>Thêm 1 ảnh từ góc khác, chụp trùm lên những bạn đã có trong ảnh này: hệ thống nhận ra nhiều người hơn hẳn.</p>
            <Button size="sm" onClick={camera.start}>
              <CameraIcon /> Chụp thêm 1 ảnh
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {editable && (
        <>
          <ReviewFaces faces={reviewFaces} sheets={sheets} onAnswer={answer} />
          <UnknownFaces
            faces={toLookAt.filter((d) => d.decision === "unknown")}
            sheets={sheets}
            candidates={result.roster.filter((s) => !checked.has(s.id))}
            nameOf={(id) => byId.get(faces.get(id) ?? -1)}
            onName={nameFace}
          />
        </>
      )}

      {status === "confirmed" && (
        <Button variant="outline" aria-expanded={namesOpen} onClick={() => setNamesOpen(!namesOpen)}>
          <ChevronDownIcon className={cn("transition-transform", namesOpen && "rotate-180")} />
          {namesOpen ? "Ẩn danh sách của lượt" : `Xem ai có mặt ở lượt này (${checked.size}/${result.roster.length})`}
        </Button>
      )}
      {(status === "review" || (status === "confirmed" && namesOpen)) && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-1 rounded-lg bg-muted p-1" role="group" aria-label="Lọc danh sách sinh viên">
              {(
                [
                  ["missing", "Chưa thấy"],
                  ["seen", "Đã thấy"],
                  ["all", "Tất cả"],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={filter === k}
                  onClick={() => setFilter(k)}
                  className={cn(
                    "min-h-8 rounded-md px-3 text-sm font-medium text-muted-foreground transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 pointer-coarse:min-h-11",
                    filter === k && "bg-card text-foreground shadow-sm",
                  )}
                >
                  {label} <span className="tabular-nums">{result.roster.filter((s) => groups[k](s.id)).length}</span>
                </button>
              ))}
            </div>
            {editable && (
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setManual(new Map());
                    setFaces(new Map());
                  }}
                >
                  <SparklesIcon /> Làm lại theo AI
                </Button>
                <Button size="sm" variant="outline" onClick={() => setManual(new Map(result.roster.map((s) => [s.id, true])))}>
                  <CheckCheckIcon /> Tích hết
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
          {roster.length === 0 && (
            <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
              {query.trim() ? "Không tìm thấy sinh viên." : filter === "missing" ? "Đã thấy tất cả sinh viên của lớp." : "Chưa thấy sinh viên nào."}
            </p>
          )}
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 2xl:grid-cols-3">
            {roster.map((s) => {
              const on = checked.has(s.id);
              return (
                <li key={s.id}>
                  <label
                    className={cn(
                      "flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-sm transition-colors",
                      on ? "border-primary/40 bg-accent/50" : "hover:bg-muted/50",
                      open.has(s.id) && "border-amber-400 bg-amber-50",
                      !editable && "cursor-default",
                    )}
                  >
                    <Checkbox checked={on} disabled={!editable} onCheckedChange={(v) => toggle(s.id, v === true)} />
                    <span className="min-w-15 shrink-0 font-mono text-xs text-muted-foreground">{s.student_code}</span>
                    <span className="min-w-0 flex-1 truncate">{s.full_name}</span>
                    {open.has(s.id) && <Badge variant="warning">kiểm tra</Badge>}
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
                {open.size > 0 && <span className="block text-xs text-amber-700">Còn {open.size} mặt cần kiểm tra</span>}
              </span>
              <Button onClick={() => void confirm([...checked])} disabled={busy}>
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
