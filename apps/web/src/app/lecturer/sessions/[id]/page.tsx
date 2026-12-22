"use client";

import { ArrowLeftIcon, CameraIcon, ChevronDownIcon, LockIcon, SearchIcon, SparklesIcon, UserCheckIcon } from "lucide-react";
import Link from "next/link";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ErrorAlert, PageHeader, StatusBadge } from "@/components/app";
import { StatusBar } from "@/components/charts";
import { RoundPanel } from "@/components/RoundPanel";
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
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { ShootOrUpload } from "@/components/ShootOrUpload";
import { api } from "@/lib/api";
import { newRound, roundToShoot, uploadWithToast } from "@/lib/classPhotos";
import { STATUS_LABEL, STATUS_ORDER, formatClock, formatTime } from "@/lib/labels";
import type { AttendanceRow, SessionOut, SuggestionOut } from "@/lib/types";
import { SessionAppeals } from "@/components/appeals";
import { cn } from "@/lib/utils";

function SessionDetail({ sessionId }: { sessionId: string }) {
  const [sess, setSess] = useState<SessionOut | null>(null);
  const [rows, setRows] = useState<AttendanceRow[]>([]);
  const [suggestions, setSuggestions] = useState<SuggestionOut[]>([]);
  const [active, setActive] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [closeOpen, setCloseOpen] = useState(false);
  // null = the lecturer has not chosen: see showRows.
  const [rowsOpen, setRowsOpen] = useState<boolean | null>(null);
  // ?camera=1 (from "Điểm danh ngay"): go straight to the camera, on a new round if needed.
  const [cameraRound, setCameraRound] = useState<number | null>(null);
  const wantsCamera = useSearchParams().get("camera") === "1";
  const router = useRouter();
  const pathname = usePathname();
  const cameraHandled = useRef(false);

  const load = useCallback(
    () =>
      Promise.all([
        api<SessionOut>(`/sessions/${sessionId}`),
        api<AttendanceRow[]>(`/sessions/${sessionId}/attendance`),
        api<SuggestionOut[]>(`/sessions/${sessionId}/suggestions`),
      ])
        .then(([s, a, g]) => {
          setSess(s);
          setRows(a);
          setSuggestions(g);
          setActive((cur) => cur ?? s.rounds?.at(-1)?.id ?? null);
          return s;
        })
        .catch((e: Error) => setError(e.message)),
    [sessionId],
  );

  useEffect(() => {
    void load().then((s) => {
      if (!s || !wantsCamera || cameraHandled.current) return;
      cameraHandled.current = true;
      // Drop the flag so a reload does not reopen the camera.
      router.replace(pathname, { scroll: false });
      if (s.status === "closed") return;
      // The last round while it is not confirmed, else a new one.
      return roundToShoot(s)
        .then(async (id) => {
          setActive(id);
          setCameraRound(id);
          await load();
        })
        .catch((e: Error) => toast.error(e.message));
    });
  }, [load, wantsCamera, router, pathname, sessionId]);


  async function run(fn: () => Promise<unknown>, ok?: string) {
    setError(null);
    try {
      await fn();
      if (ok) toast.success(ok);
      await load();
      return true;
    } catch (e) {
      toast.error((e as Error).message);
      return false;
    }
  }

  if (!sess) {
    return error ? (
      <ErrorAlert error={error} />
    ) : (
      <div className="space-y-4">
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-96" />
      </div>
    );
  }
  const closed = sess.status === "closed";
  const rounds = sess.rounds ?? [];
  const activeRound = rounds.find((r) => r.id === active);
  const unconfirmed = rounds.filter((r) => r.status !== "confirmed");
  // While a round waits to be confirmed its own list is on screen; a second one only makes the
  // page twice as long.
  const showRows = rowsOpen ?? unconfirmed.length === 0;
  const nameOf = (id: number) => rows.find((r) => r.student_id === id)?.full_name ?? `#${id}`;
  const counts = rows.reduce<Record<string, number>>((acc, r) => {
    acc[r.status] = (acc[r.status] ?? 0) + 1;
    return acc;
  }, {});
  const q = query.trim().toLowerCase();
  const visibleRows = q
    ? rows.filter((r) => r.student_code.toLowerCase().includes(q) || r.full_name.toLowerCase().includes(q))
    : rows;

  return (
    <>
      <PageHeader
        eyebrow={
          <Link href={`/lecturer/classes/${sess.class_id}`} className="inline-flex items-center gap-1 hover:text-foreground">
            <ArrowLeftIcon className="size-4" /> Về lớp
          </Link>
        }
        title={`Buổi học ${formatTime(sess.started_at)}`}
        description={
          closed
            ? `Đã chốt lúc ${formatTime(sess.closed_at)}. Sửa sau khi chốt chỉ qua khiếu nại hoặc quản trị viên.`
            : `Tính trễ sau ${sess.late_after_minutes} phút đầu buổi.`
        }
        actions={
          closed ? (
            <Badge variant="secondary" className="h-8 px-3 text-sm">
              <LockIcon /> Đã chốt
            </Badge>
          ) : (
            <>
              <ShootOrUpload
                onCamera={() =>
                  void run(async () => {
                    const r = await newRound(sessionId);
                    setActive(r.id);
                    setCameraRound(r.id);
                  })
                }
                onFiles={(files) =>
                  void run(async () => {
                    const r = await newRound(sessionId);
                    // The round panel opens once its photos are in, so it starts polling them.
                    await uploadWithToast(r.id, files, toast);
                    setActive(r.id);
                  })
                }
              >
                <Button variant="outline">
                  <CameraIcon /> {rounds.length ? "Điểm danh lại" : "Điểm danh"}
                  <ChevronDownIcon className="opacity-70" />
                </Button>
              </ShootOrUpload>
              <Dialog open={closeOpen} onOpenChange={setCloseOpen}>
                <DialogTrigger asChild>
                  <Button variant="destructive">
                    <LockIcon /> Chốt buổi
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Chốt buổi học?</DialogTitle>
                    <DialogDescription>
                      Sau khi chốt sẽ không mở thêm lượt và không sửa tay được nữa. Kết quả hiện tại:
                    </DialogDescription>
                  </DialogHeader>
                  <StatusBar counts={counts} />
                  {unconfirmed.length > 0 && (
                    <Alert variant="warning">
                      <AlertDescription>
                        Còn {unconfirmed.length} lượt chưa xác nhận (lượt {unconfirmed.map((r) => r.round_no).join(", ")}). Hãy xác nhận trước khi chốt.
                      </AlertDescription>
                    </Alert>
                  )}
                  <DialogFooter>
                    <DialogClose asChild>
                      <Button variant="outline">Để sau</Button>
                    </DialogClose>
                    <Button
                      variant="destructive"
                      disabled={unconfirmed.length > 0}
                      onClick={async () => {
                        if (await run(() => api(`/sessions/${sessionId}/close`, { method: "POST" }), "Đã chốt buổi học")) {
                          setCloseOpen(false);
                        }
                      }}
                    >
                      Chốt buổi
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            </>
          )
        }
      />
      <ErrorAlert error={error} />

      <Card>
        <CardHeader>
          <CardTitle>Các lượt điểm danh</CardTitle>
          <CardDescription>Mỗi lượt là một lần chụp. Sinh viên xuất hiện lần đầu ở lượt sau được tính là đi trễ.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
            {rounds.map((r) => (
              <button
                key={r.id}
                onClick={() => setActive(r.id)}
                className={cn(
                  "flex shrink-0 items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-all pointer-coarse:min-h-11",
                  active === r.id ? "border-primary bg-accent text-accent-foreground shadow-sm" : "hover:bg-muted/60",
                )}
              >
                <span
                  className={cn(
                    "size-2 rounded-full",
                    r.status === "confirmed" ? "bg-emerald-500" : r.status === "review" ? "bg-amber-500" : "bg-slate-400",
                  )}
                />
                Lượt {r.round_no}
                <span className="text-muted-foreground">{formatClock(r.taken_at)}</span>
              </button>
            ))}
            {rounds.length === 0 && (
              <p className="text-sm text-muted-foreground">Bấm “Điểm danh” để chụp hoặc tải ảnh lớp lên.</p>
            )}
          </div>
          {activeRound && (
            <RoundPanel
              key={activeRound.id}
              round={activeRound}
              sessionClosed={closed}
              onConfirmed={() => void load()}
              autoCamera={cameraRound === activeRound.id}
            />
          )}
        </CardContent>
      </Card>

      {suggestions.length > 0 && (
        <Card className="border-primary/30">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <SparklesIcon className="size-4 text-primary" /> Đề xuất bổ sung
            </CardTitle>
            <CardDescription>
              Sinh viên đăng ký khuôn mặt muộn có thể đã có trong ảnh. Chỉ được tính khi bạn đồng ý.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y text-sm">
              {suggestions.map((s) => (
                <li key={s.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <span>
                    <span className="font-medium">{nameOf(s.student_id)}</span> có thể xuất hiện ở lượt{" "}
                    {rounds.find((r) => r.id === s.round_id)?.round_no}{" "}
                    <span className="text-muted-foreground">(độ khớp {s.score.toFixed(2)})</span>
                  </span>
                  <span className="flex gap-2">
                    <Button
                      size="sm"
                      onClick={() =>
                        void run(
                          () => api(`/suggestions/${s.id}/decision`, { method: "POST", body: JSON.stringify({ accept: true }) }),
                          "Đã thêm vào lượt điểm danh",
                        )
                      }
                    >
                      <UserCheckIcon /> Đúng
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        void run(() =>
                          api(`/suggestions/${s.id}/decision`, { method: "POST", body: JSON.stringify({ accept: false }) }),
                        )
                      }
                    >
                      Không phải
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <SessionAppeals sessionId={sessionId} onChanged={() => void load()} />

      <Card>
        <CardHeader>
          <CardTitle>Kết quả buổi học</CardTitle>
          <CardDescription>Chỉ tính các lượt đã xác nhận. Trạng thái bạn sửa tay luôn được ưu tiên.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <StatusBar counts={counts} />
          <Button variant="outline" aria-expanded={showRows} onClick={() => setRowsOpen(!showRows)}>
            <ChevronDownIcon className={cn("transition-transform", showRows && "rotate-180")} />
            {showRows ? "Ẩn danh sách" : `Xem và sửa ${rows.length} sinh viên`}
          </Button>
          {showRows && (
            <>
              <div className="relative max-w-sm">
                <SearchIcon className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input placeholder="Tìm sinh viên" className="pl-9" value={query} onChange={(e) => setQuery(e.target.value)} />
              </div>
              <ul className="divide-y border-y">
                {visibleRows.map((r) => (
                  <li key={r.student_id} className="flex items-center gap-3 py-2 text-sm">
                    <div className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-4">
                      <p className="truncate font-medium sm:order-2 sm:flex-1">{r.full_name}</p>
                      <p className="font-mono text-xs text-muted-foreground sm:w-24">{r.student_code}</p>
                      <p className="text-xs text-muted-foreground sm:order-3 sm:w-28">
                        {r.check_in_at && `${formatClock(r.check_in_at)} · lượt ${r.first_seen_round_no}`}
                      </p>
                    </div>
                    <span className="flex shrink-0 flex-col items-end gap-0.5 sm:w-36 sm:flex-row sm:items-center sm:gap-1.5">
                      <StatusBadge status={r.status} />
                      {r.overridden && <span className="text-xs text-muted-foreground">sửa tay</span>}
                    </span>
                    <select
                      aria-label={`Sửa trạng thái của ${r.full_name}`}
                      value={r.overridden ? r.status : ""}
                      disabled={closed}
                      onChange={(e) =>
                        void run(() =>
                          api(`/sessions/${sessionId}/attendance`, {
                            method: "PATCH",
                            body: JSON.stringify({ items: [{ student_id: r.student_id, status: e.target.value || null }] }),
                          }),
                        )
                      }
                      className="h-9 w-26 shrink-0 rounded-md border border-input bg-card px-2 text-sm shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40 disabled:opacity-50 pointer-coarse:h-11"
                    >
                      <option value="">Tự động</option>
                      {STATUS_ORDER.map((k) => (
                        <option key={k} value={k}>
                          {STATUS_LABEL[k]}
                        </option>
                      ))}
                    </select>
                  </li>
                ))}
              </ul>
            </>
          )}
        </CardContent>
      </Card>
    </>
  );
}

function WithParams() {
  const { id } = useParams<{ id: string }>();
  return <Shell role="lecturer">{() => <SessionDetail sessionId={id} />}</Shell>;
}

export default function SessionPage() {
  return (
    <Suspense fallback={null}>
      <WithParams />
    </Suspense>
  );
}
