"use client";

import {
  ArrowLeftIcon,
  CalendarClockIcon,
  CalendarIcon,
  ChartColumnIcon,
  ChevronRightIcon,
  DownloadIcon,
  PlayIcon,
  ScanFaceIcon,
  SearchIcon,
  UserPlusIcon,
  UsersIcon,
} from "lucide-react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { AddStudentDialog } from "@/components/AddStudentDialog";
import { JoinRequestsTab } from "@/components/join";
import { MissingFaceAlert } from "@/components/MissingFaceAlert";
import { ScheduleTab, startMeeting } from "@/components/schedule";
import { EmptyState, ErrorAlert, PageHeader, StatTile } from "@/components/app";
import { AbsenceRanking, SessionTrendChart, StatusBar } from "@/components/charts";
import { Shell } from "@/components/Shell";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api, downloadFile } from "@/lib/api";
import { STATUS_ORDER, attendanceRate, formatTime } from "@/lib/labels";
import type { ClassOut, ClassStats, Occurrence, RosterEntry, SessionOut } from "@/lib/types";

const TABS = ["overview", "sessions", "students", "schedule", "requests"];

function ClassDetail({ classId, initialTab }: { classId: string; initialTab: string }) {
  const router = useRouter();
  const [cls, setCls] = useState<ClassOut | null>(null);
  const [roster, setRoster] = useState<RosterEntry[]>([]);
  const [sessions, setSessions] = useState<SessionOut[]>([]);
  const [stats, setStats] = useState<ClassStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [opening, setOpening] = useState(false);
  const [pendingJoins, setPendingJoins] = useState<number | null>(null);
  // Tabs that load their own data stay mounted once opened: switching back shows them at once
  // instead of a short skeleton that collapses the page and makes it jump.
  const [tab, setTab] = useState(initialTab);
  const [opened, setOpened] = useState(() => new Set([initialTab]));
  const keep = (value: string) => ({
    forceMount: opened.has(value) ? (true as const) : undefined,
    className: "data-[state=inactive]:hidden",
  });
  const reloadRoster = useCallback(
    () =>
      void api<RosterEntry[]>(`/classes/${classId}/roster`)
        .then(setRoster)
        .catch((e: Error) => setError(e.message)),
    [classId],
  );

  useEffect(() => {
    api<{ id: number }[]>(`/classes/${classId}/join-requests?status=pending`)
      .then((r) => setPendingJoins(r.length))
      .catch(() => setPendingJoins(null));
  }, [classId]);

  useEffect(() => {
    Promise.all([
      api<ClassOut>(`/classes/${classId}`),
      api<RosterEntry[]>(`/classes/${classId}/roster`),
      api<SessionOut[]>(`/classes/${classId}/sessions`),
      api<ClassStats>(`/classes/${classId}/stats`),
    ])
      .then(([c, r, s, st]) => {
        setCls(c);
        setRoster(r);
        setSessions(s);
        setStats(st);
      })
      .catch((e: Error) => setError(e.message));
  }, [classId]);

  async function openSession() {
    setOpening(true);
    try {
      // A timetable meeting in its start window is opened as that meeting (late rule from its
      // scheduled start, ADR 0004); otherwise the session is ad hoc.
      const due = (await api<Occurrence[]>(`/classes/${classId}/occurrences`)).find((o) => o.can_open);
      const s = due ? await startMeeting(due) : await api<SessionOut>(`/classes/${classId}/sessions`, { method: "POST", body: "{}" });
      router.push(`/lecturer/sessions/${s.id}?camera=1`);
    } catch (e) {
      toast.error((e as Error).message);
      setOpening(false);
    }
  }

  const totals = useMemo(() => {
    const out: Record<string, number> = {};
    for (const s of stats?.sessions ?? []) for (const k of STATUS_ORDER) out[k] = (out[k] ?? 0) + (s.counts[k] ?? 0);
    return out;
  }, [stats]);
  const perStudent = useMemo(() => new Map(stats?.students.map((s) => [s.student_id, s.counts]) ?? []), [stats]);
  const rate = attendanceRate(totals);
  const missingFace = roster.filter((r) => !r.has_face);
  const openSessions = sessions.filter((s) => s.status !== "closed");
  const q = query.trim().toLowerCase();
  const filtered = q
    ? roster.filter((r) => r.student_code.toLowerCase().includes(q) || r.full_name.toLowerCase().includes(q))
    : roster;

  if (!cls) {
    return error ? (
      <ErrorAlert error={error} />
    ) : (
      <div className="space-y-4">
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-28" />
        <Skeleton className="h-72" />
      </div>
    );
  }

  return (
    <>
      <PageHeader
        eyebrow={
          <Link href="/lecturer" className="inline-flex items-center gap-1 hover:text-foreground">
            <ArrowLeftIcon className="size-4" /> Lớp học
          </Link>
        }
        title={
          <span className="flex items-center gap-2">
            <Badge variant="accent" className="text-sm">
              {cls.course_code}
            </Badge>
            {cls.name}
          </span>
        }
        description={`Học kỳ ${cls.semester} · tính trễ sau ${cls.late_after_minutes} phút`}
        actions={
          <>
            <Button
              variant="outline"
              onClick={() =>
                downloadFile(`/classes/${classId}/report.xlsx`, `chuyen-can-${cls.course_code}.xlsx`).catch((e: Error) =>
                  toast.error(e.message),
                )
              }
            >
              <DownloadIcon /> Xuất Excel
            </Button>
            <Button onClick={() => void openSession()} disabled={opening}>
              <PlayIcon /> Mở buổi học
            </Button>
          </>
        }
      />
      <ErrorAlert error={error} />

      {openSessions.length > 0 && (
        <Alert variant="info">
          <CalendarIcon />
          <AlertTitle>Có buổi học đang mở</AlertTitle>
          <AlertDescription>
            <Link href={`/lecturer/sessions/${openSessions[0].id}`} className="font-medium underline underline-offset-4">
              Tiếp tục buổi {formatTime(openSessions[0].started_at)}
            </Link>
          </AlertDescription>
        </Alert>
      )}
      <MissingFaceAlert students={missingFace} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Sinh viên" value={roster.length} icon={UsersIcon} />
        <StatTile label="Đã đăng ký mặt" value={roster.length - missingFace.length} icon={ScanFaceIcon} hint={`trên ${roster.length}`} />
        <StatTile label="Buổi đã chốt" value={stats?.closed_sessions ?? null} icon={CalendarIcon} />
        <StatTile
          label="Tỉ lệ chuyên cần"
          value={rate === null ? null : Math.round(rate * 100)}
          suffix="%"
          icon={ChartColumnIcon}
          tone="primary"
        />
      </div>

      {/* min-h: the page never gets shorter than the screen below the tabs, so the browser does
          not pull the scroll position up while a tab is still loading. */}
      <Tabs
        value={tab}
        onValueChange={(v) => {
          setTab(v);
          setOpened((prev) => (prev.has(v) ? prev : new Set(prev).add(v)));
        }}
        className="min-h-svh"
      >
        <TabsList className="max-w-full justify-start overflow-x-auto">
          <TabsTrigger value="overview">
            <ChartColumnIcon /> Tổng quan
          </TabsTrigger>
          <TabsTrigger value="sessions">
            <CalendarIcon /> Buổi học ({sessions.length})
          </TabsTrigger>
          <TabsTrigger value="students">
            <UsersIcon /> Sinh viên
          </TabsTrigger>
          <TabsTrigger value="schedule">
            <CalendarClockIcon /> Lịch học
          </TabsTrigger>
          <TabsTrigger value="requests">
            <UserPlusIcon /> Yêu cầu tham gia
            {!!pendingJoins && <Badge className="ml-1 h-5 px-1.5">{pendingJoins}</Badge>}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="grid content-start items-start gap-4 lg:grid-cols-[1.6fr_1fr]">
          <Card>
            <CardHeader>
              <CardTitle>Chuyên cần theo buổi</CardTitle>
            </CardHeader>
            <CardContent>
              {stats && stats.sessions.length > 0 ? (
                <SessionTrendChart sessions={stats.sessions} />
              ) : (
                <EmptyState icon={ChartColumnIcon} title="Chưa có buổi nào được chốt" description="Biểu đồ xuất hiện sau khi bạn chốt buổi học đầu tiên." />
              )}
            </CardContent>
          </Card>
          <div className="grid content-start gap-4">
            <Card>
              <CardHeader>
                <CardTitle>Tổng cả học kỳ</CardTitle>
                <CardDescription>Lượt sinh viên theo trạng thái</CardDescription>
              </CardHeader>
              <CardContent>
                <StatusBar counts={totals} />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Vắng nhiều nhất</CardTitle>
                <CardDescription>Cần liên hệ sớm</CardDescription>
              </CardHeader>
              <CardContent>
                <AbsenceRanking students={stats?.students ?? []} />
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="sessions">
          <Card className="py-2">
            {sessions.length === 0 ? (
              <CardContent className="py-4">
                <EmptyState
                  icon={CalendarIcon}
                  title="Chưa có buổi học"
                  description="Bấm “Mở buổi học” khi bắt đầu tiết để chụp ảnh điểm danh."
                />
              </CardContent>
            ) : (
              <ul className="divide-y">
                {sessions.map((s) => (
                  <li key={s.id}>
                    <Link
                      href={`/lecturer/sessions/${s.id}`}
                      className="flex items-center gap-3 px-5 py-3.5 transition-colors hover:bg-muted/50"
                    >
                      <div className="grid size-10 shrink-0 place-items-center rounded-lg bg-accent text-accent-foreground">
                        <CalendarIcon className="size-5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="font-medium">{formatTime(s.started_at)}</div>
                        <div className="text-xs text-muted-foreground">{s.rounds?.length ?? 0} lượt điểm danh</div>
                      </div>
                      <Badge variant={s.status === "closed" ? "secondary" : "success"}>
                        {s.status === "closed" ? "Đã chốt" : "Đang mở"}
                      </Badge>
                      <ChevronRightIcon className="size-4 text-muted-foreground" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </TabsContent>

        <TabsContent value="students">
          <Card>
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative w-full max-w-sm">
                <SearchIcon className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input placeholder="Tìm theo mã hoặc tên" className="pl-9" value={query} onChange={(e) => setQuery(e.target.value)} />
              </div>
              <AddStudentDialog classId={classId} onAdded={reloadRoster} />
            </CardHeader>
            <CardContent className="px-2 sm:px-5">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="hidden sm:table-cell">Mã SV</TableHead>
                    <TableHead>Họ tên</TableHead>
                    <TableHead className="text-right">Có mặt</TableHead>
                    <TableHead className="text-right">Trễ</TableHead>
                    <TableHead className="text-right">Vắng</TableHead>
                    <TableHead className="hidden text-right sm:table-cell">Khuôn mặt</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((r) => {
                    const c = perStudent.get(r.id);
                    return (
                      <TableRow key={r.id}>
                        <TableCell className="hidden font-mono text-xs sm:table-cell">{r.student_code}</TableCell>
                        <TableCell className="whitespace-normal">
                          {r.full_name}
                          <p className="text-xs text-muted-foreground sm:hidden">
                            <span className="font-mono">{r.student_code}</span>
                            {!r.has_face && <span className="text-amber-700"> · chưa đăng ký mặt</span>}
                          </p>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{c?.present ?? 0}</TableCell>
                        <TableCell className="text-right tabular-nums">{c?.late ?? 0}</TableCell>
                        <TableCell className="text-right font-medium tabular-nums">{c?.absent ?? 0}</TableCell>
                        <TableCell className="hidden text-right sm:table-cell">
                          {r.has_face ? (
                            <Badge variant="success">Đã đăng ký</Badge>
                          ) : (
                            <Badge variant="warning">Chưa đăng ký</Badge>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              {filtered.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">Không tìm thấy sinh viên.</p>}
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="schedule" {...keep("schedule")}>
          <ScheduleTab classId={classId} />
        </TabsContent>
        <TabsContent value="requests" {...keep("requests")}>
          <JoinRequestsTab cls={cls} onClassChange={setCls} onApproved={reloadRoster} onPendingCount={setPendingJoins} />
        </TabsContent>
      </Tabs>
    </>
  );
}

function WithParams() {
  const { id } = useParams<{ id: string }>();
  const tab = useSearchParams().get("tab") ?? "";
  return <Shell role="lecturer">{() => <ClassDetail classId={id} initialTab={TABS.includes(tab) ? tab : "overview"} />}</Shell>;
}

export default function ClassPage() {
  return (
    <Suspense fallback={null}>
      <WithParams />
    </Suspense>
  );
}
