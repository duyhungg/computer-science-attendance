"use client";

import { ArrowRightIcon, BookOpenIcon, CalendarCheckIcon, PencilLineIcon, PercentIcon, PlusIcon, UsersIcon } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { EmptyState, ErrorAlert, PageHeader, StatTile } from "@/components/app";
import { PendingAppeals } from "@/components/appeals";
import { TodaySchedule } from "@/components/schedule";
import { Shell } from "@/components/Shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { STATUS_ORDER, attendanceRate } from "@/lib/labels";
import type { ClassOut, ClassStats, Me } from "@/lib/types";

type Row = { cls: ClassOut; stats: ClassStats | null };

function sum(stats: ClassStats): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of stats.sessions) {
    for (const k of STATUS_ORDER) out[k] = (out[k] ?? 0) + (s.counts[k] ?? 0);
  }
  return out;
}

function greeting(): string {
  const h = Number(new Date().toLocaleString("en-US", { timeZone: "Asia/Ho_Chi_Minh", hour: "numeric", hour12: false }));
  return h < 11 ? "Chào buổi sáng" : h < 14 ? "Chào buổi trưa" : h < 18 ? "Chào buổi chiều" : "Chào buổi tối";
}

function ClassCard({ row }: { row: Row }) {
  const { cls, stats } = row;
  const rate = stats ? attendanceRate(sum(stats)) : null;
  return (
    <Link href={`/lecturer/classes/${cls.id}`} className="group block">
      <Card className="h-full gap-4 transition-all group-hover:-translate-y-0.5 group-hover:border-primary/40 group-hover:shadow-md">
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <Badge variant="accent">{cls.course_code}</Badge>
            <span className="text-xs text-muted-foreground">{cls.semester}</span>
          </div>
          <CardTitle className="line-clamp-2 pt-1 text-base">{cls.name}</CardTitle>
        </CardHeader>
        <CardContent className="mt-auto space-y-3">
          <div className="flex items-center gap-4 text-sm text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <UsersIcon className="size-4" /> {stats ? stats.students.length : "…"}
            </span>
            <span className="flex items-center gap-1.5">
              <CalendarCheckIcon className="size-4" /> {stats ? `${stats.closed_sessions} buổi` : "…"}
            </span>
          </div>
          <div className="space-y-1.5">
            <div className="flex justify-between text-xs">
              <span className="text-muted-foreground">Tỉ lệ chuyên cần</span>
              <span className="font-medium tabular-nums">{rate === null ? "Chưa có buổi" : `${Math.round(rate * 100)}%`}</span>
            </div>
            <Progress value={rate === null ? 0 : rate * 100} />
          </div>
          <div className="flex items-center gap-1 text-sm font-medium text-primary opacity-0 transition-opacity group-hover:opacity-100">
            Mở lớp <ArrowRightIcon className="size-4" />
          </div>
        </CardContent>
      </Card>
    </Link>
  );
}

function Dashboard({ me }: { me: Me }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Today's schedule and the pending appeals only show when there are some. Wait for both and
  // show the page once, instead of letting each push the rest down when it arrives.
  const [scheduleReady, setScheduleReady] = useState(false);
  const [appealsReady, setAppealsReady] = useState(false);
  const onSchedule = useCallback(() => setScheduleReady(true), []);
  const onAppeals = useCallback(() => setAppealsReady(true), []);
  const ready = scheduleReady && appealsReady && (rows !== null || error !== null);

  useEffect(() => {
    api<ClassOut[]>("/classes")
      .then(async (classes) => {
        setRows(classes.map((cls) => ({ cls, stats: null })));
        const stats = await Promise.all(
          classes.map((c) => api<ClassStats>(`/classes/${c.id}/stats`).catch(() => null)),
        );
        setRows(classes.map((cls, i) => ({ cls, stats: stats[i] })));
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  const totals = useMemo(() => {
    if (!rows || rows.some((r) => !r.stats)) return null;
    const all: Record<string, number> = {};
    let students = 0;
    let sessions = 0;
    for (const r of rows) {
      if (!r.stats) continue;
      students += r.stats.students.length;
      sessions += r.stats.closed_sessions;
      for (const [k, v] of Object.entries(sum(r.stats))) all[k] = (all[k] ?? 0) + v;
    }
    const rate = attendanceRate(all);
    return { students, sessions, rate: rate === null ? null : Math.round(rate * 100) };
  }, [rows]);

  return (
    <>
      <PageHeader
        eyebrow={`${greeting()}, ${me.full_name}`}
        title="Lớp học của tôi"
        description="Mở lớp để bắt đầu buổi học, chụp ảnh và xác nhận điểm danh."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline">
              <Link href="/lecturer/classes/new">
                <PencilLineIcon /> Tạo lớp thủ công
              </Link>
            </Button>
            <Button asChild>
              <Link href="/lecturer/import">
                <PlusIcon /> Tạo lớp từ Excel
              </Link>
            </Button>
          </div>
        }
      />
      <ErrorAlert error={error} />
      {!ready && (
        <div className="space-y-5">
          <Skeleton className="h-24" />
          <Skeleton className="h-64" />
        </div>
      )}
      <div className={ready ? "space-y-5" : "hidden"}>
        <TodaySchedule onReady={onSchedule} />
        <PendingAppeals onReady={onAppeals} />

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatTile label="Lớp đang dạy" value={rows ? rows.length : null} icon={BookOpenIcon} tone="primary" />
          <StatTile label="Sinh viên" value={totals?.students ?? null} icon={UsersIcon} />
          <StatTile label="Buổi đã chốt" value={totals?.sessions ?? null} icon={CalendarCheckIcon} />
          <StatTile
            label="Chuyên cần trung bình"
            value={totals?.rate ?? null}
            suffix="%"
            icon={PercentIcon}
            hint="Có mặt, trễ, có phép hoặc về sớm"
          />
        </div>

        {rows?.length === 0 && (
          <EmptyState
            icon={BookOpenIcon}
            title="Chưa có lớp nào"
            description="Tải file danh sách lớp xuất từ phòng đào tạo, hoặc tạo lớp và nhập sinh viên thủ công."
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Button asChild>
                  <Link href="/lecturer/import">
                    <PlusIcon /> Tạo lớp từ Excel
                  </Link>
                </Button>
                <Button asChild variant="outline">
                  <Link href="/lecturer/classes/new">
                    <PencilLineIcon /> Tạo lớp thủ công
                  </Link>
                </Button>
              </div>
            }
          />
        )}
        {rows && rows.length > 0 && (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {rows.map((r) => (
              <ClassCard key={r.cls.id} row={r} />
            ))}
          </div>
        )}
      </div>
    </>
  );
}

export default function LecturerHome() {
  return <Shell role="lecturer">{(me) => <Dashboard me={me} />}</Shell>;
}
