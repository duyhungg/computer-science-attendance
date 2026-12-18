"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Shell } from "@/components/Shell";
import { Badge, Button, Card, ErrorText } from "@/components/ui";
import { api, downloadFile } from "@/lib/api";
import { formatTime } from "@/lib/labels";
import type { ClassOut, RosterEntry, SessionOut } from "@/lib/types";

function ClassDetail({ classId }: { classId: string }) {
  const router = useRouter();
  const [cls, setCls] = useState<ClassOut | null>(null);
  const [roster, setRoster] = useState<RosterEntry[]>([]);
  const [sessions, setSessions] = useState<SessionOut[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      api<ClassOut>(`/classes/${classId}`),
      api<RosterEntry[]>(`/classes/${classId}/roster`),
      api<SessionOut[]>(`/classes/${classId}/sessions`),
    ])
      .then(([c, r, s]) => {
        setCls(c);
        setRoster(r);
        setSessions(s);
      })
      .catch((e: Error) => setError(e.message));
  }, [classId]);

  async function openSession() {
    try {
      const s = await api<SessionOut>(`/classes/${classId}/sessions`, { method: "POST", body: "{}" });
      router.push(`/lecturer/sessions/${s.id}`);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const missingFace = roster.filter((r) => !r.has_face);

  return (
    <>
      <ErrorText error={error} />
      {cls && (
        <Card
          title={`${cls.course_code} · ${cls.name}`}
          actions={
            <div className="flex gap-2">
              <Button
                variant="secondary"
                onClick={() => downloadFile(`/classes/${classId}/report.xlsx`, `chuyen-can-${cls.course_code}.xlsx`)}
              >
                Xuất Excel
              </Button>
              <Button onClick={openSession}>Mở buổi học</Button>
            </div>
          }
        >
          <p className="text-sm text-slate-600">
            {roster.length} sinh viên · tính trễ sau {cls.late_after_minutes} phút
          </p>
          {missingFace.length > 0 && (
            <p className="mt-2 rounded-lg bg-amber-50 p-2 text-sm text-amber-800">
              {missingFace.length} sinh viên chưa đăng ký khuôn mặt:{" "}
              {missingFace.map((s) => s.student_code).join(", ")}
            </p>
          )}
        </Card>
      )}
      <Card title="Các buổi học">
        {sessions.length === 0 && <p className="text-sm text-slate-500">Chưa có buổi nào.</p>}
        <ul className="divide-y">
          {sessions.map((s) => (
            <li key={s.id}>
              <Link href={`/lecturer/sessions/${s.id}`} className="flex justify-between py-3 hover:text-indigo-600">
                <span>{formatTime(s.started_at)}</span>
                <span className="flex items-center gap-2 text-sm text-slate-500">
                  {s.rounds?.length ?? 0} lượt
                  <Badge className={s.status === "closed" ? "bg-slate-100" : "bg-emerald-100 text-emerald-800"}>
                    {s.status === "closed" ? "Đã chốt" : "Đang mở"}
                  </Badge>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </Card>
      <Card title="Danh sách lớp">
        <table className="w-full text-sm">
          <tbody className="divide-y">
            {roster.map((r) => (
              <tr key={r.id}>
                <td className="py-2">{r.student_code}</td>
                <td>{r.full_name}</td>
                <td className="text-right">
                  {r.has_face ? (
                    <Badge className="bg-emerald-100 text-emerald-800">Đã đăng ký mặt</Badge>
                  ) : (
                    <Badge className="bg-amber-100 text-amber-800">Chưa đăng ký</Badge>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}

function WithParams() {
  const { id } = useParams<{ id: string }>();
  return <Shell role="lecturer">{() => <ClassDetail classId={id} />}</Shell>;
}

export default function ClassPage() {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-slate-500">Đang tải…</p>}>
      <WithParams />
    </Suspense>
  );
}
