"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ChartBarIcon, TableIcon } from "lucide-react";
import { useRef, useState } from "react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { Button } from "@/components/ui/button";
import { ChartContainer, ChartLegend, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { STATUS_FILL, STATUS_LABEL, STATUS_ORDER, attendanceRate, formatDate, formatTime, type Status } from "@/lib/labels";
import type { SessionStat, StatusCounts, StudentStat } from "@/lib/types";
import { cn } from "@/lib/utils";

const statusConfig: ChartConfig = Object.fromEntries(
  STATUS_ORDER.map((k) => [k, { label: STATUS_LABEL[k], color: STATUS_FILL[k] }]),
);

/** Chart ⇄ table switch: every chart has a table view (colour is never the only channel). */
function ViewToggle({ table, onChange }: { table: boolean; onChange: (table: boolean) => void }) {
  return (
    <div className="flex rounded-lg bg-muted p-0.5">
      <Button
        size="sm"
        variant="ghost"
        aria-pressed={!table}
        className={cn("h-7 px-2", !table && "bg-card shadow-sm")}
        onClick={() => onChange(false)}
      >
        <ChartBarIcon /> <span className="sr-only sm:not-sr-only">Biểu đồ</span>
      </Button>
      <Button
        size="sm"
        variant="ghost"
        aria-pressed={table}
        className={cn("h-7 px-2", table && "bg-card shadow-sm")}
        onClick={() => onChange(true)}
      >
        <TableIcon /> <span className="sr-only sm:not-sr-only">Bảng</span>
      </Button>
    </div>
  );
}

/** Stacked bars: how each closed session split into statuses. */
export function SessionTrendChart({ sessions }: { sessions: SessionStat[] }) {
  const [table, setTable] = useState(false);
  const data = sessions.map((s) => ({ label: formatDate(s.started_at), full: formatTime(s.started_at), ...s.counts }));
  const top: Status = "absent";

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">Số sinh viên theo trạng thái, mỗi cột là một buổi đã chốt</p>
        <ViewToggle table={table} onChange={setTable} />
      </div>
      {table ? (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Buổi</TableHead>
              {STATUS_ORDER.map((k) => (
                <TableHead key={k} className="text-right">
                  {STATUS_LABEL[k]}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.map((d) => (
              <TableRow key={d.full}>
                <TableCell>{d.full}</TableCell>
                {STATUS_ORDER.map((k) => (
                  <TableCell key={k} className="text-right tabular-nums">
                    {d[k]}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <ChartContainer config={statusConfig} className="aspect-auto h-64 w-full">
          <BarChart data={data} margin={{ top: 8, right: 4, left: -16, bottom: 0 }} barCategoryGap="28%">
            <CartesianGrid vertical={false} strokeDasharray="3 3" />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={12} />
            <YAxis tickLine={false} axisLine={false} allowDecimals={false} width={40} />
            <ChartTooltip
              cursor={{ fill: "var(--muted)", opacity: 0.6 }}
              content={({ active, payload, label }) => (
                <ChartTooltipContent
                  active={active}
                  payload={payload as never}
                  label={label as string}
                  labelFormatter={() => data.find((d) => d.label === label)?.full ?? String(label)}
                />
              )}
            />
            {STATUS_ORDER.map((k) => (
              <Bar
                key={k}
                dataKey={k}
                stackId="s"
                fill={`var(--color-${k})`}
                stroke="var(--card)"
                strokeWidth={2}
                radius={k === top ? [4, 4, 0, 0] : 0}
                maxBarSize={36}
                isAnimationActive
                animationDuration={700}
              />
            ))}
          </BarChart>
        </ChartContainer>
      )}
      {!table && <ChartLegend config={statusConfig} keys={STATUS_ORDER} />}
    </div>
  );
}

/** One horizontal 100% bar with labelled segments: the split of a single session. */
export function StatusBar({ counts, className }: { counts: StatusCounts | Record<string, number>; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const c = counts as Record<string, number>;
  const total = STATUS_ORDER.reduce((n, k) => n + (c[k] ?? 0), 0);
  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        gsap.from("[data-seg]", { scaleX: 0, transformOrigin: "left center", duration: 0.6, ease: "power3.out", stagger: 0.06 });
      });
      return () => mm.revert();
    },
    { scope: ref, dependencies: [total] },
  );
  return (
    <div ref={ref} className={cn("space-y-3", className)}>
      <div className="flex h-3 w-full gap-0.5 overflow-hidden rounded-full bg-muted">
        {total > 0 &&
          STATUS_ORDER.filter((k) => (c[k] ?? 0) > 0).map((k) => (
            <div
              key={k}
              data-seg
              title={`${STATUS_LABEL[k]}: ${c[k]}`}
              className="h-full first:rounded-l-full last:rounded-r-full"
              style={{ width: `${((c[k] ?? 0) / total) * 100}%`, background: STATUS_FILL[k] }}
            />
          ))}
      </div>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm sm:flex sm:flex-wrap sm:gap-x-5">
        {STATUS_ORDER.map((k) => (
          <li key={k} className="flex items-center gap-2 whitespace-nowrap">
            <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: STATUS_FILL[k] }} />
            <span className="text-muted-foreground">{STATUS_LABEL[k]}</span>
            <span className="ml-auto font-medium tabular-nums sm:ml-0">{c[k] ?? 0}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Students with the most absences: a ranked list with inline bars (single series). */
export function AbsenceRanking({ students, limit = 8 }: { students: StudentStat[]; limit?: number }) {
  const ref = useRef<HTMLOListElement>(null);
  const ranked = students
    .map((s) => ({ ...s, absent: s.counts.absent ?? 0, rate: attendanceRate(s.counts as unknown as Record<string, number>) }))
    .filter((s) => s.absent > 0)
    .sort((a, b) => b.absent - a.absent || a.student_code.localeCompare(b.student_code))
    .slice(0, limit);
  const max = Math.max(1, ...ranked.map((s) => s.absent));
  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        gsap.from("[data-rank-bar]", { scaleX: 0, transformOrigin: "left center", duration: 0.6, ease: "power3.out", stagger: 0.05 });
      });
      return () => mm.revert();
    },
    { scope: ref, dependencies: [ranked.length] },
  );
  if (!ranked.length) {
    return <p className="py-6 text-center text-sm text-muted-foreground">Chưa có sinh viên nào vắng.</p>;
  }
  return (
    <ol ref={ref} className="space-y-2.5">
      {ranked.map((s) => (
        <li key={s.student_id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 text-sm">
          <span className="truncate">
            <span className="text-muted-foreground">{s.student_code}</span> · {s.full_name}
          </span>
          <span className="text-right text-xs text-muted-foreground tabular-nums">
            {s.rate === null ? "" : `chuyên cần ${Math.round(s.rate * 100)}%`}
          </span>
          <div className="col-span-2 flex items-center gap-2">
            <div className="h-2 flex-1 rounded-full bg-muted">
              <div
                data-rank-bar
                className="h-2 rounded-full"
                style={{ width: `${(s.absent / max) * 100}%`, background: STATUS_FILL.absent }}
              />
            </div>
            <span className="w-14 text-right text-xs font-medium tabular-nums">{s.absent} vắng</span>
          </div>
        </li>
      ))}
    </ol>
  );
}
