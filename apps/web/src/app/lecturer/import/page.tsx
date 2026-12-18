"use client";

import Link from "next/link";
import { useState } from "react";
import { Shell } from "@/components/Shell";
import { Badge, Button, Card, ErrorText } from "@/components/ui";
import { api } from "@/lib/api";
import type { RosterImportResult, RosterPreview } from "@/lib/types";

function csvCell(v: string): string {
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

function downloadAccounts(result: RosterImportResult): void {
  const rows = [["MSSV", "Họ tên", "Tài khoản", "Mật khẩu"]];
  for (const a of result.accounts) {
    rows.push([a.student_code, a.full_name, a.login, a.password ?? "(đã có tài khoản)"]);
  }
  // BOM so Excel opens the Vietnamese text as UTF-8
  const csv = "\uFEFF" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `tai-khoan-${result.class.course_code}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

const input = "mt-1 w-full rounded-lg border border-slate-300 px-3 py-2";

function ImportRoster() {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<RosterPreview | null>(null);
  const [form, setForm] = useState({ course_code: "", name: "", semester: "", semester_end: "" });
  const [result, setResult] = useState<RosterImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function choose(f: File | null) {
    setFile(f);
    setPreview(null);
    setResult(null);
    setError(null);
    if (!f) return;
    setBusy(true);
    try {
      const body = new FormData();
      body.append("file", f);
      const p = await api<RosterPreview>("/classes/import/preview", { method: "POST", body });
      setPreview(p);
      setForm({
        course_code: p.course_code,
        name: p.name,
        semester: p.semester,
        semester_end: p.semester_end ?? "",
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const body = new FormData();
      body.append("file", file);
      for (const [k, v] of Object.entries(form)) body.append(k, v);
      const r = await api<RosterImportResult>("/classes/import", { method: "POST", body });
      setResult(r);
      if (r.created > 0) downloadAccounts(r);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (result) {
    return (
      <Card title="Đã tạo lớp">
        <div className="space-y-3 text-sm">
          <p>
            Lớp <b>{result.class.course_code}</b> · {result.class.name} đã được tạo với{" "}
            {result.accounts.length} sinh viên ({result.created} tài khoản mới, {result.existing} đã có).
          </p>
          {result.created > 0 && (
            <p className="rounded-lg bg-amber-50 p-2 text-amber-800">
              File <b>tai-khoan-{result.class.course_code}.csv</b> chứa mật khẩu của sinh viên mới và chỉ
              hiện một lần. Hãy lưu lại và gửi riêng cho từng sinh viên. Sinh viên đăng nhập bằng MSSV.
            </p>
          )}
          <div className="flex gap-2">
            {result.created > 0 && (
              <Button variant="secondary" onClick={() => downloadAccounts(result)}>
                Tải lại file tài khoản
              </Button>
            )}
            <Link href={`/lecturer/classes/${result.class.id}`}>
              <Button>Mở lớp</Button>
            </Link>
          </div>
        </div>
      </Card>
    );
  }

  return (
    <Card title="Tạo lớp từ file Excel">
      <div className="space-y-4 text-sm">
        <p className="text-slate-600">
          Chọn file danh sách lớp (.xls hoặc .xlsx) xuất từ phòng đào tạo. File cần có cột “Mã SV” và họ tên.
        </p>
        <input
          type="file"
          accept=".xls,.xlsx,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={(e) => choose(e.target.files?.[0] ?? null)}
        />
        <ErrorText error={error} />
        {busy && !preview && <p className="text-slate-500">Đang đọc file…</p>}
        {preview && (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <label>
                Mã môn
                <input className={input} value={form.course_code} onChange={(e) => setForm({ ...form, course_code: e.target.value })} />
              </label>
              <label>
                Tên lớp
                <input className={input} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </label>
              <label>
                Học kỳ
                <input className={input} value={form.semester} onChange={(e) => setForm({ ...form, semester: e.target.value })} />
              </label>
              <label>
                Ngày kết thúc học kỳ
                <input
                  type="date"
                  className={input}
                  value={form.semester_end}
                  onChange={(e) => setForm({ ...form, semester_end: e.target.value })}
                />
              </label>
            </div>
            <p className="text-slate-500">
              Ảnh và dữ liệu khuôn mặt chưa nhận ra sẽ được xoá 30 ngày sau ngày kết thúc học kỳ.
              {preview.lecturer_name && <> Giảng viên trong file: {preview.lecturer_name}.</>}
            </p>
            <div className="max-h-96 overflow-auto rounded-lg border">
              <table className="w-full text-left">
                <thead className="sticky top-0 bg-slate-50">
                  <tr>
                    <th className="p-2">#</th>
                    <th className="p-2">MSSV</th>
                    <th className="p-2">Họ tên</th>
                    <th className="p-2">Lớp</th>
                    <th className="p-2"></th>
                  </tr>
                </thead>
                <tbody>
                  {preview.students.map((s, i) => (
                    <tr key={s.student_code} className="border-t">
                      <td className="p-2 text-slate-400">{i + 1}</td>
                      <td className="p-2 font-mono">{s.student_code}</td>
                      <td className="p-2">{s.full_name}</td>
                      <td className="p-2 text-slate-500">{s.admin_class}</td>
                      <td className="p-2">
                        {s.exists && <Badge className="bg-slate-100 text-slate-600">đã có tài khoản</Badge>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Button
              disabled={busy || !form.course_code || !form.name || !form.semester || !form.semester_end}
              onClick={submit}
            >
              {busy ? "Đang tạo…" : `Tạo lớp với ${preview.students.length} sinh viên`}
            </Button>
          </>
        )}
      </div>
    </Card>
  );
}

export default function ImportPage() {
  return <Shell role="lecturer">{() => <ImportRoster />}</Shell>;
}
