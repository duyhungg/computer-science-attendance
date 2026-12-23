"use client";

import {
  CalendarCheckIcon,
  CameraIcon,
  CheckCircle2Icon,
  ImageUpIcon,
  Loader2Icon,
  MessageSquareWarningIcon,
  ScanFaceIcon,
  ShieldCheckIcon,
  Trash2Icon,
  UserRoundIcon,
  XIcon,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { EmptyState, ErrorAlert, PageHeader, StatusBadge } from "@/components/app";
import { liveCameraSupported, showMirrored, useCameraCapture } from "@/components/CameraCapture";
import { GuidedSelfies, type PoseShot } from "@/components/GuidedSelfies";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { StatusBar } from "@/components/charts";
import { JoinClassCard } from "@/components/join";
import { StudentTimetable } from "@/components/StudentTimetable";
import { Shell } from "@/components/Shell";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { api, upload } from "@/lib/api";
import { POSE_STEPS, type PoseId } from "@/lib/faceGuide";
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
const POSES = POSE_STEPS.map((s) => s.label);

// The pose of a photo taken by the guide, so taking one out only asks for that one again.
const poseOfFile = new WeakMap<File, PoseId>();
const poseOrder = (f: File) => {
  const pose = poseOfFile.get(f);
  return pose ? POSE_STEPS.findIndex((s) => s.id === pose) : POSE_STEPS.length;
};

function SelfiePicker({ files, setFiles }: { files: File[]; setFiles: (f: File[]) => void }) {
  const previews = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files]);
  useEffect(() => () => previews.forEach((u) => URL.revokeObjectURL(u)), [previews]);
  const add = (more: File[]) => setFiles([...files, ...more].slice(0, MAX_PHOTOS));
  const camera = useCameraCapture({
    facing: "user",
    max: MAX_PHOTOS - files.length,
    onCapture: add,
    title: "Chụp ảnh khuôn mặt",
    hint: `Chụp ${MIN_PHOTOS}–${MAX_PHOTOS} ảnh, mỗi ảnh một tư thế: ${POSES.join(", ").toLowerCase()}. Đủ sáng, không đeo khẩu trang hay kính râm.`,
  });
  const picker = useRef<HTMLInputElement>(null);
  const [guided, setGuided] = useState(false);
  const taken = new Set(files.map((f) => poseOfFile.get(f)));
  // What is still to be taken. Photos chosen from the phone have no known pose: they just count.
  const missing = POSE_STEPS.filter((s) => !taken.has(s.id)).slice(0, MAX_PHOTOS - files.length);

  function addShots(shots: PoseShot[]) {
    if (!shots.length) return;
    for (const s of shots) poseOfFile.set(s.file, s.pose);
    // Looking straight goes first: the server compares the others with the first photo.
    setFiles([...files, ...shots.map((s) => s.file)].sort((a, b) => poseOrder(a) - poseOrder(b)).slice(0, MAX_PHOTOS));
  }
  const start = () => (liveCameraSupported() ? setGuided(true) : camera.start());

  return (
    <div className="space-y-3">
      {files.length < MAX_PHOTOS && (
        <Button type="button" variant={files.length < MIN_PHOTOS ? "default" : "outline"} className="h-12 w-full text-base" onClick={start}>
          <ScanFaceIcon className="size-5" />
          {files.length === 0 ? "Bắt đầu chụp khuôn mặt" : `Chụp tiếp ${missing.length} tư thế còn lại`}
        </Button>
      )}
      <div className="grid grid-cols-5 gap-1.5 sm:gap-2">
        {Array.from({ length: MAX_PHOTOS }, (_, i) => {
          const url = previews[i];
          if (url) {
            return (
              <div key={i} className="group relative aspect-square overflow-hidden rounded-lg border">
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
            );
          }
          const slot = (
            <button
              type="button"
              disabled={i > files.length}
              className={cn(
                "flex aspect-square w-full flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed p-1 text-center text-[10px] leading-tight sm:text-[11px] text-muted-foreground transition-colors hover:border-primary/50 hover:bg-accent/40 disabled:pointer-events-none disabled:opacity-40",
                i === files.length && "border-primary/50 bg-accent/30 text-accent-foreground",
              )}
            >
              <CameraIcon className="size-5" />
              {missing[i - files.length]?.label ?? POSES[i]}
              {i >= MIN_PHOTOS && <span className="opacity-70">(tuỳ chọn)</span>}
            </button>
          );
          return i === files.length ? (
            <DropdownMenu key={i} modal={false}>
              <DropdownMenuTrigger asChild>{slot}</DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-52">
                <DropdownMenuItem onSelect={start}>
                  <ScanFaceIcon /> Chụp theo hướng dẫn
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={camera.start}>
                  <CameraIcon /> Tự chụp từng ảnh
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => picker.current?.click()}>
                  <ImageUpIcon /> Tải ảnh có sẵn lên
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <div key={i}>{slot}</div>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">
        {files.length === 0
          ? "Chỉ cần quay mặt theo hướng dẫn, ảnh tự chụp khi đúng tư thế. Muốn tự chụp hoặc tải ảnh có sẵn: bấm vào ô trống đầu tiên."
          : "Xem lại ảnh. Ảnh nào chưa ổn thì bấm dấu × để chụp lại, xong rồi bấm gửi."}
      </p>
      <input
        ref={picker}
        type="file"
        accept="image/*,.heic,.heif"
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          add(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
      {camera.element}
      {guided && (
        <GuidedSelfies
          steps={missing}
          optionalFrom={Math.max(0, MIN_PHOTOS - files.length)}
          onDone={(shots) => {
            setGuided(false);
            addShots(shots);
          }}
          onManual={(shots, failed) => {
            setGuided(false);
            addShots(shots);
            if (failed) toast.info("Máy này chưa dùng được chụp theo hướng dẫn. Bạn tự chụp từng ảnh nhé.");
            camera.start();
          }}
        />
      )}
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

function InfoRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7.5rem_1fr] items-center gap-3 px-4 py-2.5 text-sm sm:px-5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate font-medium">{children}</dd>
    </div>
  );
}

/** The portal's "Thông tin sinh viên" block: picture and name, then a label/value table. */
function ProfileCard({ me, status }: { me: Me; status: EnrollStatus | null }) {
  return (
    <Card className="gap-0 py-0">
      <div className="flex items-center gap-4 border-b px-4 py-4 sm:px-5 lg:flex-col lg:py-5 lg:text-center">
        <span className="grid size-16 shrink-0 place-items-center rounded-full bg-[#c4c9cf] text-white ring-4 ring-muted lg:size-24">
          <UserRoundIcon className="size-9 lg:size-14" />
        </span>
        <div className="min-w-0">
          <p className="truncate text-base font-semibold">{me.full_name}</p>
          <p className="text-sm text-muted-foreground">Sinh viên · {me.student_code}</p>
        </div>
      </div>
      <dl className="divide-y">
        <InfoRow label="Mã sinh viên">{me.student_code}</InfoRow>
        <InfoRow label="Họ tên">{me.full_name}</InfoRow>
        <InfoRow label="Email">
          <span title={me.email}>{me.email}</span>
        </InfoRow>
        <InfoRow label="Khuôn mặt">
          {status === null ? (
            <span className="text-muted-foreground">…</span>
          ) : status.enrolled ? (
            <Badge variant="success">Đã đăng ký</Badge>
          ) : (
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <Badge variant="warning">Chưa đăng ký</Badge>
              <Link href="/student?tab=khuon-mat" className="text-primary underline underline-offset-4">
                Đăng ký ngay
              </Link>
            </span>
          )}
        </InfoRow>
      </dl>
    </Card>
  );
}

/** The parts of the student area, by ?tab= (the side menu); no tab is the overview. */
const TAB_TITLE: Record<string, string> = {
  "lich-hoc": "Lịch học",
  "lich-su": "Lịch sử điểm danh",
  "khuon-mat": "Khuôn mặt của tôi",
  "tham-gia-lop": "Tham gia lớp",
};

function StudentHome({ me }: { me: Me }) {
  const param = useSearchParams().get("tab") ?? "";
  const tab = param in TAB_TITLE ? param : "";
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
      <PageHeader title={TAB_TITLE[tab] ?? "Thông tin sinh viên"} />
      <ErrorAlert error={error} />

      {/* Every part stays mounted, only hidden: switching is instant, and selfies being chosen
          or uploaded are not lost. */}
      <div
        hidden={tab !== "" && tab !== "lich-hoc"}
        className={cn(!tab && "grid items-start gap-4 lg:grid-cols-[300px_minmax(0,1fr)] xl:grid-cols-[340px_minmax(0,1fr)]")}
      >
        {!tab && <ProfileCard me={me} status={status} />}
        <div>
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
      </div>

      <div hidden={tab !== "khuon-mat"} className="max-w-3xl">
        <Card>
          <CardHeader>
            <CardDescription>
              {!status ? (
                "Đang tải…"
              ) : enrolled ? (
                <span className="inline-flex items-center gap-1.5 text-emerald-700">
                  <CheckCircle2Icon className="size-4" /> Đã đăng ký ({status?.profiles} mẫu)
                </span>
              ) : (
                "Chưa đăng ký: bạn sẽ được điểm danh tay"
              )}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {!status ? (
              <Skeleton className="h-52" />
            ) : !consent ? (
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

      </div>

      <div hidden={tab !== "lich-su"}>
        <Card>
          <CardContent className="space-y-4">
            <dl className="grid grid-cols-4 divide-x rounded-lg bg-muted/60 py-2.5 text-center">
              {[
                ["Chuyên cần", rate === null ? "–" : `${Math.round(rate * 100)}%`],
                ["Đã học", history ? history.length : "–"],
                ["Đi trễ", history ? (summary.late ?? 0) : "–"],
                ["Vắng", history ? (summary.absent ?? 0) : "–"],
              ].map(([label, value], i) => (
                <div key={label} className="px-1">
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className={cn("text-xl font-semibold tabular-nums", i === 0 && "text-primary")}>{value}</dd>
                </div>
              ))}
            </dl>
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

      <div hidden={tab !== "tham-gia-lop"}>
        <JoinClassCard />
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
  return (
    <Shell role="student">
      {(me) => (
        <Suspense fallback={null}>
          <StudentHome me={me} />
        </Suspense>
      )}
    </Shell>
  );
}
