"use client";

import {
  CalendarClockIcon,
  CameraIcon,
  CalendarOffIcon,
  CalendarSyncIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
  Loader2Icon,
  MapPinIcon,
  PlayIcon,
  PlusIcon,
  SearchIcon,
  Trash2Icon,
  Undo2Icon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { EmptyState, ErrorAlert, StatusBadge } from "@/components/app";
import { StatusBar } from "@/components/charts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ShootOrUpload } from "@/components/ShootOrUpload";
import { api } from "@/lib/api";
import { roundToShoot, uploadWithToast } from "@/lib/classPhotos";
import {
  STATUS_LABEL,
  STATUS_ORDER,
  WEEKDAY_LABEL,
  addDays,
  formatClock,
  formatDay,
  hhmm,
  localDay,
  mondayOf,
  shortDay,
  todayLocal,
} from "@/lib/labels";
import type { AttendanceRow, Occurrence, Schedule, SessionOut } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Start a timetable meeting; the session's start is the scheduled time (ADR 0004). */
export async function startMeeting(o: Occurrence): Promise<SessionOut> {
  return api<SessionOut>(`/classes/${o.class_id}/sessions`, {
    method: "POST",
    body: JSON.stringify({ schedule_id: o.schedule_id, occurrence_date: o.occurrence_date }),
  });
}

function timeRange(o: Occurrence): string {
  return `${formatClock(o.start)}–${formatClock(o.end)}`;
}

function MeetingState({ o, now }: { o: Occurrence; now: number }) {
  if (o.cancelled) return <Badge variant="secondary">Nghỉ</Badge>;
  if (o.session_id) {
    return o.session_status === "closed" ? <Badge variant="success">Đã chốt</Badge> : <Badge variant="info">Đang điểm danh</Badge>;
  }
  if (new Date(o.end).getTime() < now) return <Badge variant="warning">Chưa điểm danh</Badge>;
  if (o.can_open) return <Badge variant="accent">Đến giờ học</Badge>;
  return null;
}

// ---------------------------------------------------------------- dashboard: today

/** Today's meetings of the lecturer's classes, with a one-tap start. */
export function TodaySchedule({ onReady }: { onReady?: () => void }) {
  const router = useRouter();
  const [items, setItems] = useState<Occurrence[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(() => {
    api<Occurrence[]>("/schedule/today")
      .then(setItems)
      .catch(() => setItems([]))
      .finally(() => onReady?.());
  }, [onReady]);
  useEffect(() => {
    load();
    // The start window opens while the page is open: refresh every minute.
    const t = setInterval(() => {
      setNow(Date.now());
      load();
    }, 60_000);
    return () => clearInterval(t);
  }, [load]);

  if (items === null) return <Skeleton className="h-28" />;
  if (items.length === 0) return null;

  /** Opens the meeting's session if needed, then the camera, or uploads the chosen photos. */
  async function start(o: Occurrence, files?: File[]) {
    setBusy(`${o.schedule_id}-${o.occurrence_date}`);
    try {
      const id = o.session_id ?? (await startMeeting(o)).id;
      if (!files) return router.push(`/lecturer/sessions/${id}?camera=1`);
      const round = await roundToShoot(await api<SessionOut>(`/sessions/${id}`));
      await uploadWithToast(round, files, toast);
      router.push(`/lecturer/sessions/${id}`);
    } catch (e) {
      toast.error((e as Error).message);
      setBusy(null);
      load();
    }
  }

  // The meeting to take attendance in now: in its start window, or started and not closed yet.
  const due = items.find(
    (o) =>
      !o.cancelled &&
      (o.session_id ? o.session_status !== "closed" && new Date(o.end).getTime() >= now : o.can_open),
  );
  const dueKey = due && `${due.schedule_id}-${due.occurrence_date}`;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <CalendarClockIcon className="size-5 text-primary" /> Lịch dạy hôm nay
        </CardTitle>
        <CardDescription>Đến giờ dạy, bấm “Điểm danh ngay” để mở buổi rồi chụp hoặc tải ảnh lớp lên.</CardDescription>
      </CardHeader>
      {due && (
        <div className="mx-4 flex flex-col gap-3 rounded-lg bg-primary p-4 text-primary-foreground sm:mx-5 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold tracking-wide text-amber-300 uppercase">
              {due.session_id ? "Đang điểm danh" : "Đến giờ dạy"}
            </p>
            <p className="mt-0.5 truncate text-lg font-semibold">{due.class_name}</p>
            <p className="text-sm text-white/80 tabular-nums">
              {timeRange(due)}
              {due.room && ` · Phòng ${due.room}`} · {due.course_code}
            </p>
          </div>
          <ShootOrUpload onCamera={() => void start(due)} onFiles={(files) => void start(due, files)}>
            <Button
              size="lg"
              variant="outline"
              className="h-12 border-transparent bg-white text-base text-primary hover:bg-white/90 hover:text-primary sm:w-auto"
              disabled={busy !== null}
            >
              {busy === dueKey ? <Loader2Icon className="animate-spin" /> : <CameraIcon />}
              {due.session_id ? "Điểm danh lại" : "Điểm danh ngay"}
              <ChevronDownIcon className="opacity-70" />
            </Button>
          </ShootOrUpload>
        </div>
      )}
      <CardContent className="divide-y">
        {items.map((o) => {
          const key = `${o.schedule_id}-${o.occurrence_date}`;
          return (
            <div key={key} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={cn("font-medium", o.cancelled && "text-muted-foreground line-through")}>{o.class_name}</span>
                  <MeetingState o={o} now={now} />
                  {o.moved && !o.cancelled && <Badge variant="warning">Đã dời</Badge>}
                </div>
                <div className="mt-0.5 flex flex-wrap gap-x-3 text-sm text-muted-foreground">
                  <span className="flex items-center gap-1 tabular-nums">
                    <ClockIcon className="size-3.5" /> {timeRange(o)}
                  </span>
                  {o.room && (
                    <span className="flex items-center gap-1">
                      <MapPinIcon className="size-3.5" /> {o.room}
                    </span>
                  )}
                  <span>{o.course_code}</span>
                  {o.note && <span>· {o.note}</span>}
                </div>
              </div>
              {o.session_id ? (
                <Button asChild variant="outline" size="sm">
                  <Link href={`/lecturer/sessions/${o.session_id}`}>Vào buổi</Link>
                </Button>
              ) : o.can_open ? (
                <Button size="sm" disabled={busy !== null} onClick={() => void start(o)}>
                  {busy === key ? <Loader2Icon className="animate-spin" /> : <PlayIcon />} Bắt đầu buổi
                </Button>
              ) : !o.cancelled && new Date(o.start).getTime() > now ? (
                <span className="text-xs text-muted-foreground">Mở được từ {formatClock(o.opens_at)}</span>
              ) : null}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------- class page: timetable tab

function AddSlotForm({ classId, onDone }: { classId: string; onDone: () => void }) {
  const [days, setDays] = useState<number[]>([]);
  const [start, setStart] = useState("18:00");
  const [end, setEnd] = useState("20:30");
  const [room, setRoom] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!days.length) return setError("Chọn ít nhất một thứ trong tuần");
    setBusy(true);
    setError(null);
    const failed: string[] = [];
    for (const weekday of days) {
      try {
        await api<Schedule>(`/classes/${classId}/schedules`, {
          method: "POST",
          body: JSON.stringify({ weekday, start_time: start, end_time: end, room: room.trim() || null }),
        });
      } catch (err) {
        failed.push(`${WEEKDAY_LABEL[weekday]}: ${(err as Error).message}`);
      }
    }
    setBusy(false);
    if (failed.length) setError(failed.join("\n"));
    if (failed.length < days.length) {
      toast.success("Đã lưu lịch học");
      setDays([]);
      onDone();
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="space-y-2">
        <Label>Thứ trong tuần</Label>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Thứ trong tuần">
          {WEEKDAY_LABEL.map((label, i) => {
            const on = days.includes(i);
            return (
              <button
                key={label}
                type="button"
                aria-pressed={on}
                onClick={() => setDays(on ? days.filter((d) => d !== i) : [...days, i].sort())}
                className={cn(
                  "h-9 pointer-coarse:h-11 min-w-14 rounded-md border px-3 text-sm font-medium transition-colors",
                  on ? "border-primary bg-primary text-primary-foreground" : "hover:bg-accent",
                )}
              >
                {label.replace("Chủ nhật", "CN")}
              </button>
            );
          })}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="space-y-2">
          <Label htmlFor="slot-start">Bắt đầu</Label>
          <Input id="slot-start" type="time" required value={start} onChange={(e) => setStart(e.target.value)} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="slot-end">Kết thúc</Label>
          <Input id="slot-end" type="time" required value={end} onChange={(e) => setEnd(e.target.value)} />
        </div>
        <div className="col-span-2 space-y-2 sm:col-span-1">
          <Label htmlFor="slot-room">Phòng (tuỳ chọn)</Label>
          <Input id="slot-room" maxLength={50} placeholder="vd: A5-202" value={room} onChange={(e) => setRoom(e.target.value)} />
        </div>
      </div>
      {error && <ErrorAlert error={error} />}
      <Button type="submit" disabled={busy}>
        {busy ? <Loader2Icon className="animate-spin" /> : <PlusIcon />} Thêm vào lịch
      </Button>
    </form>
  );
}

function MoveDialog({ o, onClose, onDone }: { o: Occurrence | null; onClose: () => void; onDone: () => void }) {
  return (
    <Dialog open={!!o} onOpenChange={(v) => !v && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Dời buổi học</DialogTitle>
          <DialogDescription>{o && `Buổi ${formatDay(o.occurrence_date)} theo lịch. Các buổi khác giữ nguyên.`}</DialogDescription>
        </DialogHeader>
        {o && <MoveForm key={`${o.schedule_id}-${o.occurrence_date}`} o={o} onDone={onDone} />}
      </DialogContent>
    </Dialog>
  );
}

function MoveForm({ o, onDone }: { o: Occurrence; onDone: () => void }) {
  const [day, setDay] = useState(() => localDay(o.start));
  const [start, setStart] = useState(() => formatClock(o.start));
  const [end, setEnd] = useState(() => formatClock(o.end));
  const [room, setRoom] = useState(o.room ?? "");
  const [note, setNote] = useState(o.note ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api(`/schedules/${o.schedule_id}/exceptions`, {
        method: "PUT",
        body: JSON.stringify({
          on_date: o.occurrence_date,
          kind: "moved",
          new_date: day,
          new_start: start,
          new_end: end,
          new_room: room.trim() || null,
          note: note.trim() || null,
        }),
      });
      toast.success("Đã dời buổi học");
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid grid-cols-2 gap-3">
      <div className="col-span-2 space-y-2">
        <Label htmlFor="mv-day">Ngày học mới</Label>
        <Input id="mv-day" type="date" required value={day} onChange={(e) => setDay(e.target.value)} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="mv-start">Bắt đầu</Label>
        <Input id="mv-start" type="time" required value={start} onChange={(e) => setStart(e.target.value)} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="mv-end">Kết thúc</Label>
        <Input id="mv-end" type="time" required value={end} onChange={(e) => setEnd(e.target.value)} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="mv-room">Phòng</Label>
        <Input id="mv-room" maxLength={50} value={room} onChange={(e) => setRoom(e.target.value)} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="mv-note">Ghi chú</Label>
        <Input id="mv-note" maxLength={255} placeholder="vd: Dạy bù" value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      <div className="col-span-2">
        <ErrorAlert error={error} />
      </div>
      <DialogFooter className="col-span-2">
        <Button type="submit" disabled={busy}>
          {busy && <Loader2Icon className="animate-spin" />} Lưu
        </Button>
      </DialogFooter>
    </form>
  );
}

/** One meeting: each student's attendance status (or why there is none). */
function MeetingDialog({ o, now, onClose }: { o: Occurrence | null; now: number; onClose: () => void }) {
  return (
    <Dialog open={!!o} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[100dvh] overflow-y-auto sm:max-w-2xl">
        {o && <MeetingDetail key={`${o.schedule_id}-${o.occurrence_date}`} o={o} now={now} />}
      </DialogContent>
    </Dialog>
  );
}

function MeetingDetail({ o, now }: { o: Occurrence; now: number }) {
  const [rows, setRows] = useState<AttendanceRow[] | null>(o.session_id ? null : []);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  useEffect(() => {
    if (!o.session_id) return;
    api<AttendanceRow[]>(`/sessions/${o.session_id}/attendance`)
      .then(setRows)
      .catch((e: Error) => setError(e.message));
  }, [o.session_id]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of rows ?? []) c[r.status] = (c[r.status] ?? 0) + 1;
    return c;
  }, [rows]);
  const q = query.trim().toLowerCase();
  const shown = (rows ?? [])
    .filter((r) => !status || r.status === status)
    .filter((r) => !q || r.student_code.toLowerCase().includes(q) || r.full_name.toLowerCase().includes(q))
    // Absent first: those are the ones a lecturer looks for.
    .sort((a, b) => STATUS_ORDER.indexOf(b.status as never) - STATUS_ORDER.indexOf(a.status as never) || a.student_code.localeCompare(b.student_code));

  const past = new Date(o.end).getTime() < now;
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {formatDay(localDay(o.start))} · {timeRange(o)}
        </DialogTitle>
        <DialogDescription className="flex flex-wrap items-center gap-2">
          <span>{o.class_name}</span>
          {o.room && <span>· {o.room}</span>}
          <MeetingState o={o} now={now} />
          {o.session_status === "open" && <span>· kết quả tạm tính, chưa chốt</span>}
        </DialogDescription>
      </DialogHeader>

      {o.cancelled ? (
        <EmptyState icon={CalendarOffIcon} title="Buổi nghỉ" description={o.note ?? "Buổi này được đánh dấu nghỉ, không điểm danh."} />
      ) : !o.session_id ? (
        <EmptyState
          icon={CalendarClockIcon}
          title={past ? "Buổi này chưa được điểm danh" : "Buổi học chưa diễn ra"}
          description={past ? "Không có dữ liệu điểm danh cho buổi này." : `Có thể bắt đầu điểm danh từ ${formatClock(o.opens_at)}.`}
        />
      ) : error ? (
        <ErrorAlert error={error} />
      ) : rows === null ? (
        <Skeleton className="h-64" />
      ) : (
        <div className="space-y-3">
          <StatusBar counts={counts} />
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" variant={status === null ? "default" : "outline"} className="h-7" onClick={() => setStatus(null)}>
              Tất cả {rows.length}
            </Button>
            {STATUS_ORDER.filter((k) => counts[k]).map((k) => (
              <Button key={k} size="sm" variant={status === k ? "default" : "outline"} className="h-7" onClick={() => setStatus(status === k ? null : k)}>
                {STATUS_LABEL[k]} {counts[k]}
              </Button>
            ))}
          </div>
          <div className="relative">
            <SearchIcon className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input placeholder="Tìm theo MSSV hoặc tên" className="pl-9" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="hidden sm:table-cell">MSSV</TableHead>
                <TableHead>Họ tên</TableHead>
                <TableHead>Trạng thái</TableHead>
                <TableHead className="hidden text-right sm:table-cell">Giờ vào</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((r) => (
                <TableRow key={r.student_id}>
                  <TableCell className="hidden font-mono text-xs sm:table-cell">{r.student_code}</TableCell>
                  <TableCell className="whitespace-normal">
                    {r.full_name}
                    <p className="text-xs text-muted-foreground sm:hidden">
                      <span className="font-mono">{r.student_code}</span>
                      {r.check_in_at && ` · ${formatClock(r.check_in_at)}`}
                      {r.first_seen_round_no && ` · lượt ${r.first_seen_round_no}`}
                    </p>
                    {r.note && <p className="text-xs text-muted-foreground">{r.note}</p>}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-1">
                      <StatusBadge status={r.status} />
                      {r.overridden && <span className="text-xs text-muted-foreground">sửa tay</span>}
                    </div>
                  </TableCell>
                  <TableCell className="hidden text-right text-xs tabular-nums sm:table-cell">
                    {r.check_in_at ? formatClock(r.check_in_at) : "—"}
                    {r.first_seen_round_no && <span className="text-muted-foreground"> · lượt {r.first_seen_round_no}</span>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {shown.length === 0 && <p className="py-4 text-center text-sm text-muted-foreground">Không có sinh viên phù hợp.</p>}
          <DialogFooter>
            <Button asChild variant="outline">
              <Link href={`/lecturer/sessions/${o.session_id}`}>Mở buổi học để sửa điểm danh</Link>
            </Button>
          </DialogFooter>
        </div>
      )}
    </>
  );
}

/** Weekly slots of a class, and its next four weeks with cancel / move / undo per meeting. */
export function ScheduleTab({ classId, onChange }: { classId: string; onChange?: () => void }) {
  const [slots, setSlots] = useState<Schedule[] | null>(null);
  const [meetings, setMeetings] = useState<Occurrence[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [moving, setMoving] = useState<Occurrence | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [viewing, setViewing] = useState<Occurrence | null>(null);
  const [now] = useState(() => Date.now());
  const [weekStart, setWeekStart] = useState(() => mondayOf(todayLocal()));
  const weekEnd = addDays(weekStart, 6);
  const thisWeek = mondayOf(todayLocal());

  const load = useCallback(() => {
    Promise.all([
      api<Schedule[]>(`/classes/${classId}/schedules`),
      api<Occurrence[]>(`/classes/${classId}/occurrences?from=${weekStart}&to=${addDays(weekStart, 6)}`),
    ])
      .then(([s, m]) => {
        setSlots(s);
        setMeetings(m);
      })
      .catch((e: Error) => setError(e.message));
  }, [classId, weekStart]);
  useEffect(load, [load]);
  const changed = () => {
    load();
    onChange?.();
  };

  async function run(key: string, fn: () => Promise<unknown>, ok: string) {
    setBusy(key);
    try {
      await fn();
      toast.success(ok);
      changed();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  if (slots === null) return error ? <ErrorAlert error={error} /> : <Skeleton className="h-48" />;

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
      <Card>
        <CardHeader>
          <CardTitle>Lịch hằng tuần</CardTitle>
          <CardDescription>Áp dụng đến hết học kỳ. Giờ theo giờ Việt Nam.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {slots.length > 0 && (
            <ul className="divide-y rounded-lg border">
              {slots.map((s) => (
                <li key={s.id} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                  <span className="w-16 font-medium">{WEEKDAY_LABEL[s.weekday]}</span>
                  <span className="tabular-nums">
                    {hhmm(s.start_time)}–{hhmm(s.end_time)}
                  </span>
                  {s.room && <span className="text-muted-foreground">{s.room}</span>}
                  <Button
                    variant="ghost"
                    size="icon"
                    className="ml-auto size-8"
                    aria-label={`Xoá lịch ${WEEKDAY_LABEL[s.weekday]}`}
                    disabled={busy !== null}
                    onClick={() => {
                      if (!window.confirm("Xoá lịch này? Các buổi đã điểm danh vẫn được giữ.")) return;
                      void run(`slot-${s.id}`, () => api(`/schedules/${s.id}`, { method: "DELETE" }), "Đã xoá lịch");
                    }}
                  >
                    <Trash2Icon />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <AddSlotForm classId={classId} onDone={changed} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>
              Tuần {shortDay(weekStart)} – {shortDay(weekEnd)}
            </CardTitle>
            <div className="flex items-center gap-1">
              <Button variant="outline" size="icon" className="size-8" aria-label="Tuần trước" onClick={() => setWeekStart(addDays(weekStart, -7))}>
                <ChevronLeftIcon />
              </Button>
              <Button variant="outline" size="sm" className="h-8" disabled={weekStart === thisWeek} onClick={() => setWeekStart(thisWeek)}>
                Tuần này
              </Button>
              <Button variant="outline" size="icon" className="size-8" aria-label="Tuần sau" onClick={() => setWeekStart(addDays(weekStart, 7))}>
                <ChevronRightIcon />
              </Button>
            </div>
          </div>
          <CardDescription>Bấm vào một buổi để xem điểm danh của từng sinh viên. Có thể đánh dấu nghỉ hoặc dời buổi.</CardDescription>
        </CardHeader>
        <CardContent>
          {meetings.length === 0 ? (
            <EmptyState
              icon={CalendarClockIcon}
              title={slots.length ? "Tuần này không có buổi học" : "Chưa có lịch học"}
              description={slots.length ? "Chuyển sang tuần khác bằng các nút ở trên." : "Thêm lịch hằng tuần ở bên trái."}
            />
          ) : (
            <ul className="divide-y">
              {meetings.map((o) => {
                const key = `${o.schedule_id}-${o.occurrence_date}`;
                const held = o.session_id !== null;
                return (
                  <li key={key} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5 text-sm">
                    <button
                      type="button"
                      onClick={() => setViewing(o)}
                      className="-mx-2 min-w-0 flex-1 rounded-md px-2 py-1 text-left transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={cn("font-medium", o.cancelled && "text-muted-foreground line-through")}>
                          {formatDay(localDay(o.start))}
                        </span>
                        <span className="text-muted-foreground tabular-nums">{timeRange(o)}</span>
                        {o.room && <span className="text-muted-foreground">{o.room}</span>}
                        <MeetingState o={o} now={now} />
                        {o.moved && <Badge variant="warning">Dời từ {formatDay(o.occurrence_date)}</Badge>}
                      </div>
                      {o.note && <p className="text-xs text-muted-foreground">{o.note}</p>}
                    </button>
                    {!held && (
                      <div className="flex gap-1">
                        {o.exception_id !== null ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={busy !== null}
                            onClick={() =>
                              void run(key, () => api(`/schedule-exceptions/${o.exception_id}`, { method: "DELETE" }), "Đã hoàn tác")
                            }
                          >
                            <Undo2Icon /> Hoàn tác
                          </Button>
                        ) : (
                          <>
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={busy !== null}
                              onClick={() => {
                                const note = window.prompt("Lý do nghỉ (tuỳ chọn), vd: Nghỉ lễ", "") ?? null;
                                if (note === null) return;
                                void run(
                                  key,
                                  () =>
                                    api(`/schedules/${o.schedule_id}/exceptions`, {
                                      method: "PUT",
                                      body: JSON.stringify({ on_date: o.occurrence_date, kind: "cancelled", note: note.trim() || null }),
                                    }),
                                  "Đã đánh dấu nghỉ",
                                );
                              }}
                            >
                              <CalendarOffIcon /> Nghỉ
                            </Button>
                            <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => setMoving(o)}>
                              <CalendarSyncIcon /> Dời
                            </Button>
                          </>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
      <MeetingDialog o={viewing} now={now} onClose={() => setViewing(null)} />
      <MoveDialog
        o={moving}
        onClose={() => setMoving(null)}
        onDone={() => {
          setMoving(null);
          changed();
        }}
      />
    </div>
  );
}
