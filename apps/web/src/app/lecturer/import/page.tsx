"use client";

import { ArrowLeftIcon, CheckCircle2Icon, DownloadIcon, FileSpreadsheetIcon, KeyRoundIcon, Loader2Icon, UploadCloudIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { ErrorAlert, PageHeader } from "@/components/app";
import { Shell } from "@/components/Shell";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api, csvCell } from "@/lib/api";
import type { RosterImportResult, RosterPreview } from "@/lib/types";
import { cn } from "@/lib/utils";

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

const STEPS = ["Chọn file", "Kiểm tra", "Hoàn tất"];

function Steps({ current }: { current: number }) {
  return (
    <ol className="flex items-center gap-2 text-sm">
      {STEPS.map((s, i) => (
        <li key={s} className="flex items-center gap-2">
          <span
            className={cn(
              "grid size-7 place-items-center rounded-full border text-xs font-semibold transition-colors",
              i < current && "border-primary bg-primary text-primary-foreground",
              i === current && "border-primary text-primary",
              i > current && "text-muted-foreground",
            )}
          >
            {i < current ? <CheckCircle2Icon className="size-4" /> : i + 1}
          </span>
          <span className={cn("hidden sm:inline", i === current ? "font-medium" : "text-muted-foreground")}>{s}</span>
          {i < STEPS.length - 1 && <span className="h-px w-6 bg-border sm:w-10" />}
        </li>
      ))}
    </ol>
  );
}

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
      setForm({ course_code: p.course_code, name: p.name, semester: p.semester, semester_end: p.semester_end ?? "" });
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

  const step = result ? 2 : preview ? 1 : 0;
  const field = (key: keyof typeof form, label: string, type = "text") => (
    <div className="space-y-2">
      <Label htmlFor={key}>{label}</Label>
      <Input id={key} type={type} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </div>
  );

  return (
    <>
      <PageHeader
        eyebrow={
          <Link href="/lecturer" className="inline-flex items-center gap-1 hover:text-foreground">
            <ArrowLeftIcon className="size-4" /> Lớp học
          </Link>
        }
        title="Tạo lớp từ file Excel"
        description="Dùng file danh sách lớp (.xls, .xlsx) xuất từ phòng đào tạo, có cột “Mã SV” và họ tên."
        actions={<Steps current={step} />}
      />
      <ErrorAlert error={error} />

      {result ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CheckCircle2Icon className="size-5 text-emerald-600" /> Đã tạo lớp {result.class.course_code}
            </CardTitle>
            <CardDescription>
              {result.class.name} · {result.accounts.length} sinh viên ({result.created} tài khoản mới, {result.existing} đã có)
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {result.created > 0 && (
              <Alert variant="warning">
                <KeyRoundIcon />
                <AlertTitle>Lưu file mật khẩu ngay</AlertTitle>
                <AlertDescription>
                  <p>
                    File <b>tai-khoan-{result.class.course_code}.csv</b> chứa mật khẩu tạm của sinh viên mới và chỉ hiện một lần.
                    Gửi riêng cho từng sinh viên; các em đăng nhập bằng MSSV và phải đổi mật khẩu ở lần đầu.
                  </p>
                </AlertDescription>
              </Alert>
            )}
            <div className="flex flex-wrap gap-2">
              {result.created > 0 && (
                <Button variant="outline" onClick={() => downloadAccounts(result)}>
                  <DownloadIcon /> Tải lại file tài khoản
                </Button>
              )}
              <Button asChild>
                <Link href={`/lecturer/classes/${result.class.id}`}>Mở lớp</Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <>
          <Card>
            <CardContent>
              <label
                className={cn(
                  "flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed px-4 py-10 text-center transition-colors hover:border-primary/50 hover:bg-accent/40",
                  busy && !preview && "pointer-events-none opacity-70",
                )}
              >
                <span className="grid size-12 place-items-center rounded-full bg-accent text-accent-foreground">
                  {busy && !preview ? <Loader2Icon className="size-6 animate-spin" /> : file ? <FileSpreadsheetIcon className="size-6" /> : <UploadCloudIcon className="size-6" />}
                </span>
                <span className="font-medium">{file ? file.name : "Chọn file danh sách lớp"}</span>
                <span className="text-xs text-muted-foreground">{file ? "Bấm để chọn file khác" : ".xls hoặc .xlsx, tối đa 5 MB"}</span>
                <input
                  type="file"
                  className="sr-only"
                  accept=".xls,.xlsx,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  onChange={(e) => void choose(e.target.files?.[0] ?? null)}
                />
              </label>
            </CardContent>
          </Card>

          {preview && (
            <div className="grid gap-4 lg:grid-cols-[1fr_1.4fr]">
              <Card>
                <CardHeader>
                  <CardTitle>Thông tin lớp</CardTitle>
                  <CardDescription>
                    Ảnh và khuôn mặt chưa nhận ra được xoá 30 ngày sau khi học kỳ kết thúc.
                    {preview.lecturer_name && <> Giảng viên trong file: {preview.lecturer_name}.</>}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  {field("course_code", "Mã môn")}
                  {field("name", "Tên lớp")}
                  <div className="grid grid-cols-2 gap-3">
                    {field("semester", "Học kỳ")}
                    {field("semester_end", "Kết thúc học kỳ", "date")}
                  </div>
                  <Button
                    className="w-full"
                    disabled={busy || !form.course_code || !form.name || !form.semester || !form.semester_end}
                    onClick={() => void submit()}
                  >
                    {busy && <Loader2Icon className="animate-spin" />}
                    Tạo lớp với {preview.students.length} sinh viên
                  </Button>
                </CardContent>
              </Card>
              <Card className="pb-0">
                <CardHeader>
                  <CardTitle>{preview.students.length} sinh viên</CardTitle>
                  <CardDescription>
                    {preview.students.filter((s) => s.exists).length} đã có tài khoản, sẽ được thêm vào lớp mà không đổi mật khẩu.
                  </CardDescription>
                </CardHeader>
                <div className="max-h-[28rem] overflow-auto border-t">
                  <Table>
                    <TableHeader className="sticky top-0 bg-card">
                      <TableRow>
                        <TableHead>#</TableHead>
                        <TableHead>MSSV</TableHead>
                        <TableHead>Họ tên</TableHead>
                        <TableHead>Lớp</TableHead>
                        <TableHead />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {preview.students.map((s, i) => (
                        <TableRow key={s.student_code}>
                          <TableCell className="text-muted-foreground">{i + 1}</TableCell>
                          <TableCell className="font-mono text-xs">{s.student_code}</TableCell>
                          <TableCell>{s.full_name}</TableCell>
                          <TableCell className="text-muted-foreground">{s.admin_class}</TableCell>
                          <TableCell>{s.exists && <Badge variant="secondary">đã có</Badge>}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </Card>
            </div>
          )}
        </>
      )}
    </>
  );
}

export default function ImportPage() {
  return <Shell role="lecturer">{() => <ImportRoster />}</Shell>;
}
