"use client";

import {
  CalendarCheckIcon,
  CameraIcon,
  CheckCircle2Icon,
  ClockIcon,
  HistoryIcon,
  Loader2Icon,
  MessageSquareWarningIcon,
  PercentIcon,
  ScanFaceIcon,
  ShieldCheckIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { EmptyState, ErrorAlert, PageHeader, StatTile, StatusBadge } from "@/components/app";
import { CameraButton, showMirrored } from "@/components/CameraCapture";
import { StatusBar } from "@/components/charts";
import { JoinClassCard } from "@/components/join";
import { StudentTimetable } from "@/components/StudentTimetable";
import { Shell } from "@/components/Shell";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import { api, upload } from "@/lib/api";
import { shrinkImage } from "@/lib/image";
import { attendanceRate, formatClock, formatTime } from "@/lib/labels";
import type { AppealOut, Me, MyAttendanceRow } from "@/lib/types";
import { APPEAL_STATE } from "@/components/appeals";
import { cn } from "@/lib/utils";

type Consent = { version: string; accepted_at: string } | null;
type EnrollStatus = {
  enrolled: boolean;
  profiles: number;
  last_job: { id: number; status: string; message: string | null } | null;
  // Other students' selfie jobs ahead of last_job in the queue; null unless it is pending.
  queue_ahead?: number | null;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MIN_PHOTOS = 3;
const MAX_PHOTOS = 5;
const POSES = ["Nhìn thẳng", "Hơi quay trái", "Hơi quay phải", "Hơi ngẩng lên", "Hơi cúi xuống"];

function SelfiePicker({ files, setFiles }: { files: File[]; setFiles: (f: File[]) => void }) {
  const previews = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files]);
  useEffect(() => () => previews.forEach((u) => URL.revokeObjectURL(u)), [previews]);
  return (
    <div className="space-y-2">
    <CameraButton
      facing="user"
      max={MAX_PHOTOS - files.length}
      onCapture={(shot) => setFiles([...files, ...shot].slice(0, MAX_PHOTOS))}
      title="Chụp ảnh khuôn mặt"
      hint={`Chụp ${MIN_PHOTOS}–${MAX_PHOTOS} ảnh, mỗi ảnh một tư thế: ${POSES.join(", ").toLowerCase()}. Đủ sáng, không đeo khẩu trang hay kính râm.`}
      label={files.length ? "Chụp thêm bằng camera" : "Mở camera chụp selfie"}
      className="w-full"
    />
    <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
      {Array.from({ length: MAX_PHOTOS }, (_, i) => {
        const url = previews[i];
        return url ? (
          <div key={i} className="group relative aspect-square overflow-hidden rounded-xl border">
            {/* eslint-disable-next-line @next/next/no-img-element -- local preview */}
            <img
              src={url}
              alt={`Ảnh ${i + 1}`}
              className={cn("size-full object-cover", showMirrored(files[i]) && "-scale-x-100")}
            />
            <button
              type="button"
              aria-label="Bỏ ảnh"
              onClick={() => setFiles(files.filter((_, j) => j !== i))}
              className="absolute top-1 right-1 grid size-6 place-items-center rounded-full bg-black/60 text-white"
            >
              <XIcon className="size-3.5" />
            </button>
          </div>
        ) : (
          <label
            key={i}
            className={cn(
              "flex aspect-square cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed p-1 text-center text-[11px] text-muted-foreground transition-colors hover:border-primary/50 hover:bg-accent/40",
              i === files.length && "border-primary/50 bg-accent/30 text-accent-foreground",
              i > files.length && "pointer-events-none opacity-40",
            )}
          >
            <CameraIcon className="size-5" />
            {POSES[i]}
            {i >= MIN_PHOTOS && <span className="opacity-70">(tuỳ chọn)</span>}
            <input
              type="file"
              accept="image/*,.heic,.heif"
              multiple
              className="sr-only"
              onChange={(e) => {
                setFiles([...files, ...Array.from(e.target.files ?? [])].slice(0, MAX_PHOTOS));
                e.target.value = "";
              }}
            />
          </label>
        );
      })}
    </div>
    <p className="text-xs text-muted-foreground">Hoặc bấm vào ô trống để chọn ảnh có sẵn.</p>
    </div>
  );
}

function AppealDialog({ row, onClose, onSent }: { row: MyAttendanceRow | null; onClose: () => void; onSent: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={!!row} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Khiếu nại điểm danh</DialogTitle>
          <DialogDescription>
            {row && `${row.class_name} · ${formatTime(row.started_at)}. Giảng viên sẽ xem và phản hồi trong vòng 48 giờ sau buổi học.`}
          </DialogDescription>
        </DialogHeader>
        <Textarea
          placeholder="Ví dụ: Em ngồi bàn cuối, bị che khuất trong ảnh lượt 1."
          value={reason}
          maxLength={1000}
          onChange={(e) => setReason(e.target.value)}
          rows={4}
        />
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Huỷ</Button>
          </DialogClose>
          <Button
            disabled={busy || reason.trim().length < 5 || !row}
            onClick={async () => {
              if (!row) return;
              setBusy(true);
              try {
                await api(`/students/me/attendance/${row.session_id}/appeals`, {
                  method: "POST",
                  body: JSON.stringify({ reason: reason.trim() }),
                });
                toast.success("Đã gửi khiếu nại");
                setReason("");
                onSent();
              } catch (e) {
                toast.error((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy && <Loader2Icon className="animate-spin" />} Gửi khiếu nại
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AppealNote({ appeal }: { appeal: AppealOut | undefined }) {
  if (!appeal) return null;
  const state = APPEAL_STATE[appeal.status];
  return (
    <div className="mt-1 text-xs">
      <Badge variant={state?.variant ?? "secondary"} className="mr-1.5">
        Khiếu nại: {state?.label ?? appeal.status}
      </Badge>
      {appeal.response}
    </div>
  );
}

function StudentHome({ me }: { me: Me }) {
  const [consent, setConsent] = useState<Consent>(null);
  const [status, setStatus] = useState<EnrollStatus | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [history, setHistory] = useState<MyAttendanceRow[] | null>(null);
  const [appeals, setAppeals] = useState<Map<number, AppealOut>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | "consent" | "enroll" | "revoke">(null);
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState("");
  const [appealFor, setAppealFor] = useState<MyAttendanceRow | null>(null);

  const load = useCallback(
    () =>
      Promise.all([
        api<Consent>("/students/me/consent"),
        api<EnrollStatus>("/students/me/face-enrollment"),
        api<MyAttendanceRow[]>("/students/me/attendance"),
        api<AppealOut[]>("/students/me/appeals"),
      ]).then(([c, e, h, a]) => {
        setConsent(c);
        setStatus(e);
        setHistory(h);
        // Newest first from the API: keep the latest appeal of each session.
        setAppeals(new Map([...a].reverse().map((x) => [x.session_id, x])));
        return e;
      }),
    [],
  );

  useEffect(() => {
    load()
      .then((e) => {
        // Selfies sent earlier (page closed or reloaded meanwhile) are still in the queue: wait here.
        const job = e?.last_job;
        if (job?.status === "pending") void act("enroll", () => waitForJob(job.id), "Đăng ký khuôn mặt thành công");
      })
      .catch((e: Error) => setError(e.message));
    // Only on first load: `act` reloads afterwards, which must not start another wait.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  async function act(kind: "consent" | "enroll" | "revoke", fn: () => Promise<unknown>, ok?: string) {
    setBusy(kind);
    setError(null);
    try {
      await fn();
      if (ok) toast.success(ok);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
      setProgress(0);
    }
  }

  /** Waits for the worker to finish a selfie job, showing the place in the queue meanwhile. */
  async function waitForJob(jobId: number) {
    setProgress((p) => Math.max(p, 62));
    const deadline = Date.now() + 10 * 60_000;
    while (Date.now() < deadline) {
      const st = await api<EnrollStatus>("/students/me/face-enrollment");
      const job = st.last_job;
      if (job?.id !== jobId) throw new Error("Đã có lượt gửi ảnh mới hơn, vui lòng tải lại trang");
      if (job.status === "failed") throw new Error(job.message ?? "Ảnh không hợp lệ");
      if (job.status !== "pending") return;
      const ahead = st.queue_ahead ?? 0;
      setStage(ahead > 0 ? `Đang xếp hàng, còn ${ahead} người phía trước…` : "Đang kiểm tra khuôn mặt…");
      setProgress((p) => (ahead > 0 ? p : Math.min(95, p + 3)));
      // Polling less often while queued keeps a whole class from hammering the API.
      await sleep(ahead > 3 ? 3000 : 1000);
    }
    throw new Error("Ảnh vẫn đang chờ xử lý. Bạn có thể đóng trang, quay lại sau để xem kết quả.");
  }

  async function enroll() {
    await act(
      "enroll",
      async () => {
        setStage("Đang nén ảnh…");
        setProgress(2);
        const small = await Promise.all(files.map((f) => shrinkImage(f)));
        const fd = new FormData();
        small.forEach((f) => fd.append("files", f));
        setStage("Đang tải ảnh lên…");
        const job = await upload<{ id: number }>("/students/me/face-enrollment", fd, (p) =>
          setProgress(Math.round(5 + p * 55)),
        );
        await waitForJob(job.id);
        setFiles([]);
      },
      "Đăng ký khuôn mặt thành công",
    );
  }

  const summary = useMemo(() => {
    const c: Record<string, number> = {};
    for (const h of history ?? []) c[h.status] = (c[h.status] ?? 0) + 1;
    return c;
  }, [history]);
  const rate = attendanceRate(summary);
  const enrolled = status?.enrolled ?? false;

  return (
    <>
      <PageHeader
        eyebrow={me.student_code}
        title={`Xin chào, ${me.full_name.split(" ").at(-1)}`}
        description="Đăng ký khuôn mặt một lần, sau đó giảng viên chỉ cần chụp ảnh lớp."
      />
      <ErrorAlert error={error} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Chuyên cần" value={rate === null ? null : Math.round(rate * 100)} suffix="%" icon={PercentIcon} tone="primary" />
        <StatTile label="Buổi đã học" value={history ? history.length : null} icon={CalendarCheckIcon} />
        <StatTile label="Đi trễ" value={history ? (summary.late ?? 0) : null} icon={ClockIcon} />
        <StatTile label="Vắng" value={history ? (summary.absent ?? 0) : null} icon={XIcon} />
      </div>

      <div id="lich-hoc" className="scroll-mt-20">
        <StudentTimetable
          onAppeal={(m) =>
            m.session_id &&
            setAppealFor({
              session_id: m.session_id,
              class_id: m.class_id,
              class_name: m.class_name,
              started_at: m.start,
              status: m.my_status ?? "absent",
              check_in_at: m.check_in_at,
            })
          }
        />
      </div>

      <div id="tham-gia-lop" className="scroll-mt-20">
        <JoinClassCard />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
        <Card id="khuon-mat" className="scroll-mt-20">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ScanFaceIcon className="size-5 text-primary" /> Khuôn mặt của tôi
            </CardTitle>
            <CardDescription>
              {enrolled ? (
                <span className="inline-flex items-center gap-1.5 text-emerald-700">
                  <CheckCircle2Icon className="size-4" /> Đã đăng ký ({status?.profiles} mẫu)
                </span>
              ) : (
                "Chưa đăng ký: bạn sẽ được điểm danh tay"
              )}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {!consent ? (
              <>
                <Alert variant="info">
                  <ShieldCheckIcon />
                  <AlertDescription>
                    <p>
                      Hệ thống chỉ lưu <b>đặc trưng khuôn mặt đã mã hoá</b>, không lưu ảnh selfie. Bạn có thể rút đồng ý bất kỳ
                      lúc nào; khi đó dữ liệu khuôn mặt bị xoá và bạn được điểm danh tay.
                    </p>
                  </AlertDescription>
                </Alert>
                <Button
                  className="w-full"
                  disabled={!!busy}
                  onClick={() => act("consent", () => api("/students/me/consent", { method: "POST" }), "Cảm ơn bạn đã đồng ý")}
                >
                  {busy === "consent" ? <Loader2Icon className="animate-spin" /> : <ShieldCheckIcon />}
                  Tôi đồng ý cho xử lý khuôn mặt
                </Button>
              </>
            ) : (
              <>
                <p className="text-sm text-muted-foreground">
                  Chụp {MIN_PHOTOS}–{MAX_PHOTOS} ảnh selfie đủ sáng, không đeo khẩu trang hay kính râm.
                </p>
                <SelfiePicker files={files} setFiles={setFiles} />
                {busy === "enroll" && (
                  <div className="space-y-1.5">
                    <Progress value={progress} />
                    <p className="text-xs text-muted-foreground" aria-live="polite">
                      {stage}
                    </p>
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button disabled={!!busy || files.length < MIN_PHOTOS} onClick={() => void enroll()} className="flex-1">
                    {busy === "enroll" ? <Loader2Icon className="animate-spin" /> : <CameraIcon />}
                    {enrolled ? "Đăng ký lại" : `Gửi ${files.length || ""} ảnh`}
                  </Button>
                  <Button
                    variant="ghost"
                    className="text-destructive hover:bg-rose-50 hover:text-destructive"
                    disabled={!!busy}
                    onClick={() =>
                      act("revoke", () => api("/students/me/consent", { method: "DELETE" }), "Đã rút đồng ý và xoá dữ liệu khuôn mặt")
                    }
                  >
                    <Trash2Icon /> Rút đồng ý
                  </Button>
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <Card id="lich-su" className="scroll-mt-20">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <HistoryIcon className="size-5 text-primary" /> Lịch sử điểm danh
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {history && history.length > 0 && <StatusBar counts={summary} />}
            {history?.length === 0 && (
              <EmptyState icon={CalendarCheckIcon} title="Chưa có buổi học nào" description="Kết quả sẽ hiện ở đây sau mỗi buổi." />
            )}
            <ul className="divide-y">
              {history?.map((h) => (
                <li key={h.session_id} className="flex items-center justify-between gap-3 py-3 text-sm">
                  <div className="min-w-0">
                    <div className="truncate font-medium">{h.class_name}</div>
                    <div className="text-xs text-muted-foreground">
                      {formatTime(h.started_at)}
                      {h.check_in_at && h.status === "late" && ` · vào lúc ${formatClock(h.check_in_at)}`}
                    </div>
                    <AppealNote appeal={appeals.get(h.session_id)} />
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <StatusBadge status={h.status} />
                    {(h.status === "absent" || h.status === "late") && appeals.get(h.session_id)?.status !== "pending" && (
                      <Button size="sm" variant="ghost" onClick={() => setAppealFor(h)}>
                        <MessageSquareWarningIcon /> <span className="hidden sm:inline">Khiếu nại</span>
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            {history === null && <Badge variant="secondary">Đang tải…</Badge>}
          </CardContent>
        </Card>
      </div>
      <AppealDialog
        row={appealFor}
        onClose={() => setAppealFor(null)}
        onSent={() => {
          setAppealFor(null);
          void load();
        }}
      />
    </>
  );
}

export default function StudentPage() {
  return <Shell role="student">{(me) => <StudentHome me={me} />}</Shell>;
}
