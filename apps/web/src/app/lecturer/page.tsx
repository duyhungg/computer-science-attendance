"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Shell } from "@/components/Shell";
import { Card, ErrorText } from "@/components/ui";
import { api } from "@/lib/api";
import type { ClassOut } from "@/lib/types";

function ClassList() {
  const [classes, setClasses] = useState<ClassOut[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<ClassOut[]>("/classes").then(setClasses).catch((e: Error) => setError(e.message));
  }, []);
  return (
    <Card
      title="Lớp của tôi"
      actions={
        <Link href="/lecturer/import" className="text-sm text-indigo-600">
          + Tạo lớp từ Excel
        </Link>
      }
    >
      <ErrorText error={error} />
      {classes?.length === 0 && <p className="text-sm text-slate-500">Chưa có lớp nào.</p>}
      <ul className="divide-y">
        {classes?.map((c) => (
          <li key={c.id}>
            <Link href={`/lecturer/classes/${c.id}`} className="flex justify-between py-3 hover:text-indigo-600">
              <span>
                <span className="font-medium">{c.course_code}</span> · {c.name}
              </span>
              <span className="text-sm text-slate-500">{c.semester}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export default function LecturerHome() {
  return <Shell role="lecturer">{() => <ClassList />}</Shell>;
}
