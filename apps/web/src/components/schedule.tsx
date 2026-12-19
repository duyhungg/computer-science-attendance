"use client";

import {
  CalendarClockIcon,
  CalendarOffIcon,
  CalendarSyncIcon,
  ClockIcon,
  Loader2Icon,
  MapPinIcon,
  PlayIcon,
  PlusIcon,
  Trash2Icon,
  Undo2Icon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { EmptyState, ErrorAlert } from "@/components/app";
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
import { api } from "@/lib/api";
import { WEEKDAY_LABEL, formatClock, formatDay, hhmm, localDay } from "@/lib/labels";
import type { Occurrence, Schedule, SessionOut } from "@/lib/types";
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
export function TodaySchedule() {
  const router = useRouter();
  const [items, setItems] = useState<Occurrence[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(() => {
    api<Occurrence[]>("/schedule/today")
      .then(setItems)
      .catch(() => setItems([]));
  }, []);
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

  async function start(o: Occurrence) {
    setBusy(`${o.schedule_id}-${o.occurrence_date}`);
    try {
      const s = await startMeeting(o);
      router.push(`/lecturer/sessions/${s.id}`);
    } catch (e) {
      toast.error((e as Error).message);
      setBusy(null);
      load();
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <CalendarClockIcon className="size-5 text-primary" /> Lịch dạy hôm nay
        </CardTitle>
        <CardDescription>Bắt đầu buổi theo lịch để giờ tính trễ lấy đúng giờ vào học.</CardDescription>
      </CardHeader>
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
                  "h-9 min-w-14 rounded-md border px-3 text-sm font-medium transition-colors",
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

/** Weekly slots of a class, and its next four weeks with cancel / move / undo per meeting. */
export function ScheduleTab({ classId, onChange }: { classId: string; onChange?: () => void }) {
  const [slots, setSlots] = useState<Schedule[] | null>(null);
  const [meetings, setMeetings] = useState<Occurrence[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [moving, setMoving] = useState<Occurrence | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [now] = useState(() => Date.now());

  const load = useCallback(() => {
    Promise.all([api<Schedule[]>(`/classes/${classId}/schedules`), api<Occurrence[]>(`/classes/${classId}/occurrences`)])
      .then(([s, m]) => {
        setSlots(s);
        setMeetings(m);
      })
      .catch((e: Error) => setError(e.message));
  }, [classId]);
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
          <CardTitle>4 tuần tới</CardTitle>
          <CardDescription>Đánh dấu nghỉ (lễ, Tết, bận) hoặc dời một buổi mà không đổi lịch tuần.</CardDescription>
        </CardHeader>
        <CardContent>
          {meetings.length === 0 ? (
            <EmptyState icon={CalendarClockIcon} title="Chưa có buổi nào" description="Thêm lịch hằng tuần ở bên trái." />
          ) : (
            <ul className="divide-y">
              {meetings.map((o) => {
                const key = `${o.schedule_id}-${o.occurrence_date}`;
                const held = o.session_id !== null;
                return (
                  <li key={key} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5 text-sm">
                    <div className="min-w-0 flex-1">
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
                    </div>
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
