"use client";

import { ChevronDownIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { RosterEntry } from "@/lib/types";

const PREVIEW = 6;

/** Students without a face profile, as "MSSV  Họ tên" (they need manual attendance). */
export function MissingFaceAlert({ students }: { students: RosterEntry[] }) {
  const [open, setOpen] = useState(false);
  if (students.length === 0) return null;
  const sorted = [...students].sort((a, b) => a.student_code.localeCompare(b.student_code));
  const shown = open ? sorted : sorted.slice(0, PREVIEW);
  return (
    <Alert variant="warning">
      <TriangleAlertIcon />
      <AlertTitle>{students.length} sinh viên chưa đăng ký khuôn mặt</AlertTitle>
      <AlertDescription className="space-y-2">
        <p>Những sinh viên này sẽ cần điểm danh tay cho đến khi đăng ký.</p>
        <ul className={open ? "grid max-h-72 gap-x-6 gap-y-1 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3" : "grid gap-x-6 gap-y-1 sm:grid-cols-2 lg:grid-cols-3"}>
          {shown.map((s) => (
            <li key={s.id} className="flex min-w-0 gap-2">
              <span className="shrink-0 font-mono text-xs leading-5 tabular-nums">{s.student_code}</span>
              <span className="truncate text-foreground" title={s.full_name}>
                {s.full_name}
              </span>
            </li>
          ))}
        </ul>
        {sorted.length > PREVIEW && (
          <Button type="button" variant="ghost" size="sm" className="-ml-2 h-7" aria-expanded={open} onClick={() => setOpen(!open)}>
            <ChevronDownIcon className={open ? "rotate-180 transition-transform" : "transition-transform"} />
            {open ? "Thu gọn" : `Xem tất cả ${sorted.length} sinh viên`}
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}
