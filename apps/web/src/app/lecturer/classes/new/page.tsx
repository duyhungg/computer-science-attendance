"use client";

import { ArrowLeftIcon, Loader2Icon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ErrorAlert, PageHeader } from "@/components/app";
import { Shell } from "@/components/Shell";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api";
import type { AdminUserPage, ClassOut, Me } from "@/lib/types";

function NewClass({ me }: { me: Me }) {
  const isAdmin = me.role === "admin";
  // Admin: whose class this is. "" = the admin teaches it, as with an Excel import.
  const [lecturerId, setLecturerId] = useState("");
  const [lecturers, setLecturers] = useState<AdminUserPage["items"]>([]);
  useEffect(() => {
    if (!isAdmin) return;
    api<AdminUserPage>("/admin/users?role=lecturer&limit=100")
      .then((p) => setLecturers(p.items.filter((u) => u.is_active)))
      .catch(() => setLecturers([]));
  }, [isAdmin]);
  const router = useRouter();
  const [form, setForm] = useState({
    course_code: "",
    name: "",
    semester: "",
    semester_end: "",
    late_after_minutes: "10",
    detect_left_early: false,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const cls = await api<ClassOut>("/classes", {
        method: "POST",
        body: JSON.stringify({
          course_code: form.course_code.trim(),
          name: form.name.trim(),
          semester: form.semester.trim(),
          semester_end: form.semester_end,
          late_after_minutes: Number(form.late_after_minutes) || 0,
          detect_left_early: form.detect_left_early,
          lecturer_id: isAdmin && lecturerId ? Number(lecturerId) : null,
        }),
      });
      toast.success("Đã tạo lớp. Thêm sinh viên vào lớp ngay bên dưới.");
      router.push(`/lecturer/classes/${cls.id}?tab=students`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <>
      <Button asChild variant="ghost" size="sm" className="-ml-2 w-fit">
        <Link href="/lecturer">
          <ArrowLeftIcon /> Lớp học của tôi
        </Link>
      </Button>
      <PageHeader title="Tạo lớp thủ công" description="Nhập thông tin lớp, sau đó thêm từng sinh viên hoặc dán cả danh sách." />
      <Card className="max-w-xl">
        <CardContent>
          <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="course_code">Mã môn / mã lớp</Label>
              <Input id="course_code" required maxLength={50} placeholder="vd: CSC10003" value={form.course_code} onChange={set("course_code")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="semester">Học kỳ</Label>
              <Input id="semester" required maxLength={20} placeholder="vd: HK2 2026-2027" value={form.semester} onChange={set("semester")} />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="name">Tên lớp</Label>
              <Input id="name" required maxLength={255} placeholder="vd: Khoa học máy tính" value={form.name} onChange={set("name")} />
            </div>
            {isAdmin && (
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="lecturer">Giảng viên phụ trách</Label>
                <select
                  id="lecturer"
                  value={lecturerId}
                  onChange={(e) => setLecturerId(e.target.value)}
                  className="h-9 pointer-coarse:h-11 w-full rounded-md border bg-transparent px-3 text-sm shadow-xs"
                >
                  <option value="">Tôi (quản trị) phụ trách</option>
                  {lecturers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.full_name} ({u.email})
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="semester_end">Kết thúc học kỳ</Label>
              <Input id="semester_end" type="date" required value={form.semester_end} onChange={set("semester_end")} />
              <p className="text-xs text-muted-foreground">Ảnh lớp được xoá sau ngày này 30 ngày.</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="late">Tính trễ sau (phút)</Label>
              <Input id="late" type="number" min={0} max={120} required value={form.late_after_minutes} onChange={set("late_after_minutes")} />
              <p className="text-xs text-muted-foreground">Thấy ở lượt 1 trong khoảng này vẫn tính có mặt.</p>
            </div>
            <label className="flex items-start gap-2 text-sm sm:col-span-2">
              <Checkbox
                checked={form.detect_left_early}
                onCheckedChange={(v) => setForm({ ...form, detect_left_early: v === true })}
                className="mt-0.5"
              />
              <span>
                Ghi nhận <span className="font-medium">về sớm</span>: có mặt ở lượt đầu nhưng không có ở lượt cuối.
              </span>
            </label>
            <div className="sm:col-span-2">
              <ErrorAlert error={error} />
            </div>
            <Button type="submit" disabled={busy} className="sm:col-span-2">
              {busy ? <Loader2Icon className="animate-spin" /> : <PlusIcon />} Tạo lớp
            </Button>
          </form>
        </CardContent>
      </Card>
    </>
  );
}

export default function NewClassPage() {
  return <Shell role="lecturer">{(me) => <NewClass me={me} />}</Shell>;
}
