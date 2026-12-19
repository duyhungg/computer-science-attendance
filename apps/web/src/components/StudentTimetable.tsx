"use client";

import {
  CalendarClockIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  MapPinIcon,
  MessageSquareWarningIcon,
  TriangleAlertIcon,
  UserIcon,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { EmptyState, ErrorAlert, StatusBadge } from "@/components/app";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { addDays, formatClock, formatDay, mondayOf, shortDay, todayLocal } from "@/lib/labels";
import type { MyMeeting } from "@/lib/types";
import { cn } from "@/lib/utils";

function timeRange(m: MyMeeting): string {
  return m.end ? `${formatClock(m.start)}–${formatClock(m.end)}` : `từ ${formatClock(m.start)}`;
}

/** What the student needs to know about one meeting, most important first. */
function MeetingState({ m, now }: { m: MyMeeting; now: number }) {
  if (m.cancelled) return <Badge variant="secondary">Nghỉ</Badge>;
  if (m.my_status) {
    return (
      <span className="inline-flex items-center gap-1.5">
        <StatusBadge status={m.my_status} />
        {m.my_status === "late" && m.check_in_at && (
          <span className="text-xs text-muted-foreground">vào lúc {formatClock(m.check_in_at)}</span>
        )}
      </span>
    );
  }
  if (m.session_id) return <Badge variant="info">Đang điểm danh</Badge>;
  const start = new Date(m.start).getTime();
  const end = m.end ? new Date(m.end).getTime() : start;
  if (now < start) return <Badge variant="outline">Sắp tới</Badge>;
  if (now <= end) return <Badge variant="accent">Đang diễn ra</Badge>;
  return <Badge variant="secondary">Chưa có điểm danh</Badge>;
}

/** The student's own week across all their classes, with their attendance per meeting. */
export function StudentTimetable({ onAppeal }: { onAppeal: (m: MyMeeting) => void }) {
  const thisWeek = mondayOf(todayLocal());
  const [weekStart, setWeekStart] = useState(thisWeek);
  const [data, setData] = useState<{ week: string; items: MyMeeting[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let live = true;
    const load = () =>
      api<MyMeeting[]>(`/students/me/timetable?from=${weekStart}&to=${addDays(weekStart, 6)}`)
        .then((items) => live && (setData({ week: weekStart, items }), setError(null)))
        .catch((e: Error) => live && setError(e.message));
    void load();
    // Statuses change while the class is held: refresh every minute.
    const t = setInterval(() => {
      setNow(Date.now());
      void load();
    }, 60_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [weekStart]);

  const items = data?.week === weekStart ? data.items : null;
  const days = useMemo(() => {
    const by = new Map<string, MyMeeting[]>();
    for (const m of items ?? []) by.set(m.local_date, [...(by.get(m.local_date) ?? []), m]);
    return [...by.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [items]);
  const next = items?.find((m) => !m.cancelled && new Date(m.end ?? m.start).getTime() >= now);
  const clashes = items?.filter((m) => m.clash).length ?? 0;
  const today = todayLocal();

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2">
            <CalendarClockIcon className="size-5 text-primary" /> Thời khoá biểu
            <span className="text-sm font-normal text-muted-foreground">
              {shortDay(weekStart)} – {shortDay(addDays(weekStart, 6))}
            </span>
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
        <CardDescription>Lịch của tất cả các lớp bạn đang học và kết quả điểm danh từng buổi. Giờ Việt Nam.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <ErrorAlert error={error} />
        {items === null && !error && <Skeleton className="h-40" />}
        {items?.length === 0 && (
          <EmptyState
            icon={CalendarClockIcon}
            title="Tuần này không có buổi học"
            description="Chuyển sang tuần khác, hoặc chờ giảng viên thêm lịch cho lớp."
          />
        )}
        {weekStart === thisWeek && next && (
          <div className="rounded-xl border border-primary/30 bg-accent/40 px-4 py-3 text-sm">
            <div className="text-xs font-medium tracking-wide text-primary uppercase">
              {new Date(next.start).getTime() <= now ? "Đang học" : "Buổi tiếp theo"}
            </div>
            <div className="mt-0.5 font-medium">{next.class_name}</div>
            <div className="text-muted-foreground">
              {formatDay(next.local_date)} · {timeRange(next)}
              {next.room && ` · Phòng ${next.room}`}
            </div>
          </div>
        )}
        {clashes > 0 && (
          <p className="flex items-center gap-2 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">
            <TriangleAlertIcon className="size-4 shrink-0" />
            Có {clashes} buổi trùng giờ nhau trong tuần. Hãy hỏi giảng viên hoặc phòng đào tạo.
          </p>
        )}
        {days.map(([day, list]) => (
          <section key={day} className="space-y-1">
            <h3 className={cn("text-sm font-semibold", day === today && "text-primary")}>
              {formatDay(day)}
              {day === today && <span className="ml-2 text-xs font-normal">Hôm nay</span>}
            </h3>
            <ul className="divide-y rounded-lg border">
              {list.map((m) => (
                <li
                  key={`${m.class_id}-${m.schedule_id ?? "s"}-${m.occurrence_date ?? m.session_id}`}
                  className={cn("flex flex-wrap items-start gap-x-3 gap-y-1.5 px-3 py-2.5 text-sm", m.clash && "bg-rose-50/60")}
                >
                  <div className="w-24 shrink-0 tabular-nums">
                    <span className={cn("font-medium", m.cancelled && "text-muted-foreground line-through")}>{timeRange(m)}</span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className={cn("font-medium", m.cancelled && "text-muted-foreground")}>
                      {m.class_name} <span className="font-normal text-muted-foreground">· {m.course_code}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
                      {m.room && (
                        <span className="inline-flex items-center gap-1">
                          <MapPinIcon className="size-3" /> {m.room}
                        </span>
                      )}
                      {m.lecturer_name && (
                        <span className="inline-flex items-center gap-1">
                          <UserIcon className="size-3" /> {m.lecturer_name}
                        </span>
                      )}
                    </div>
                    {m.note && <p className="text-xs text-muted-foreground">{m.note}</p>}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <MeetingState m={m} now={now} />
                    {m.moved && m.occurrence_date && <Badge variant="warning">Dời từ {shortDay(m.occurrence_date)}</Badge>}
                    {m.clash && !m.cancelled && (
                      <Badge variant="danger">
                        <TriangleAlertIcon className="size-3" /> Trùng giờ
                      </Badge>
                    )}
                    {(m.my_status === "absent" || m.my_status === "late") && (
                      <Button size="sm" variant="ghost" className="h-7" onClick={() => onAppeal(m)}>
                        <MessageSquareWarningIcon /> <span className="hidden sm:inline">Khiếu nại</span>
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </CardContent>
    </Card>
  );
}
