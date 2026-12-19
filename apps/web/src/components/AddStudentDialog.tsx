"use client";

import { CheckIcon, CopyIcon, DownloadIcon, Loader2Icon, UserPlusIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { ErrorAlert } from "@/components/app";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { api, csvCell } from "@/lib/api";
import type { AddStudentsResult, ImportedAccount } from "@/lib/types";

type Row = { student_code: string; full_name: string; email: string | null };
const CODE = /^[A-Za-z0-9._-]+$/;
const MAX_ROWS = 300;

/**
 * One student per line: "MSSV <tab> Họ tên <tab> email", as copied from Excel / Google Sheets,
 * or typed with commas or semicolons. The email is optional and may be in any column.
 */
export function parseStudentLines(text: string): { rows: Row[]; bad: string[] } {
  const rows: Row[] = [];
  const bad: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const cells = (line.includes("\t") ? line.split("\t") : line.split(/[;,]/)).map((c) => c.trim()).filter(Boolean);
    if (/^(mssv|mã|ma\b|stt|student)/i.test(cells[0] ?? "")) continue; // header row
    const email = cells.find((c) => c.includes("@")) ?? null;
    const rest = cells.filter((c) => c !== email);
    // A leading row number ("1  2621319  Nguyễn Văn A") is skipped when a code follows.
    if (rest.length >= 3 && /^\d{1,3}$/.test(rest[0]) && CODE.test(rest[1])) rest.shift();
    const [code, ...name] = rest;
    if (!code || !CODE.test(code) || !name.length) {
      bad.push(line);
      continue;
    }
    rows.push({ student_code: code, full_name: name.join(" "), email });
  }
  return { rows, bad };
}

function downloadAccounts(accounts: ImportedAccount[]): void {
  const rows = [["MSSV", "Họ tên", "Tài khoản", "Mật khẩu", "Email"]];
  for (const a of accounts) rows.push([a.student_code, a.full_name, a.login, a.password ?? "(đã có tài khoản)", a.email ?? ""]);
  // BOM so Excel opens the Vietnamese text as UTF-8
  const csv = "\uFEFF" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "tai-khoan-sinh-vien.csv";
  a.click();
  URL.revokeObjectURL(url);
}

/** Add students to an existing class by hand. New accounts' passwords are shown once, here. */
export function AddStudentDialog({ classId, onAdded }: { classId: string; onAdded: () => void }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState("one");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [pasted, setPasted] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [single, setSingle] = useState<ImportedAccount | null>(null);
  const [bulk, setBulk] = useState<AddStudentsResult | null>(null);
  const [copied, setCopied] = useState(false);
  const parsed = useMemo(() => parseStudentLines(pasted), [pasted]);

  function toggle(next: boolean) {
    setOpen(next);
    if (!next) {
      setCode("");
      setName("");
      setEmail("");
      setPasted("");
      setError(null);
      setSingle(null);
      setBulk(null);
      setCopied(false);
    }
  }

  async function addOne(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<ImportedAccount>(`/classes/${classId}/students`, {
        method: "POST",
        body: JSON.stringify({ student_code: code.trim(), full_name: name.trim(), email: email.trim() || null }),
      });
      setSingle(r);
      onAdded();
      toast.success(`Đã thêm ${r.full_name} vào lớp`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function addMany() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<AddStudentsResult>(`/classes/${classId}/students/bulk`, {
        method: "POST",
        body: JSON.stringify({ students: parsed.rows }),
      });
      setBulk(r);
      if (r.added.length) {
        onAdded();
        toast.success(`Đã thêm ${r.added.length} sinh viên vào lớp`);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function copy(r: ImportedAccount) {
    await navigator.clipboard.writeText(`Đăng nhập: ${r.login}\nMật khẩu tạm: ${r.password ?? ""}`);
    setCopied(true);
  }

  const done = single ?? bulk;
  return (
    <>
      <Button type="button" onClick={() => setOpen(true)}>
        <UserPlusIcon /> Thêm sinh viên
      </Button>
      <Dialog open={open} onOpenChange={toggle}>
        <DialogContent className="max-h-[100dvh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{done ? "Kết quả thêm sinh viên" : "Thêm sinh viên vào lớp"}</DialogTitle>
            <DialogDescription>
              {done
                ? "Mật khẩu tạm chỉ hiện một lần. Sinh viên phải đổi mật khẩu ở lần đăng nhập đầu."
                : "Sinh viên chưa có tài khoản sẽ được tạo tài khoản mới với mật khẩu tạm."}
            </DialogDescription>
          </DialogHeader>

          {single && (
            <div className="space-y-3 text-sm">
              {single.password ? (
                <Alert variant="info">
                  <AlertDescription className="space-y-1">
                    <p>
                      Đăng nhập: <span className="font-mono font-medium">{single.login}</span>
                    </p>
                    <p>
                      Mật khẩu tạm: <span className="font-mono font-medium">{single.password}</span>
                    </p>
                  </AlertDescription>
                </Alert>
              ) : (
                <p className="text-muted-foreground">
                  {single.full_name} ({single.student_code}) đã có tài khoản từ trước, dùng tài khoản đó để đăng nhập.
                </p>
              )}
              {single.email && (
                <p className="text-muted-foreground">
                  Email tài khoản: <span className="font-medium text-foreground">{single.email}</span>. Nếu đây là email Google
                  của sinh viên, sinh viên có thể bấm “Đăng nhập với Google” ngay.
                </p>
              )}
              <DialogFooter>
                {single.password && (
                  <Button type="button" variant="outline" onClick={() => void copy(single)}>
                    {copied ? <CheckIcon /> : <CopyIcon />} {copied ? "Đã sao chép" : "Sao chép thông tin"}
                  </Button>
                )}
                <Button type="button" onClick={() => toggle(false)}>
                  Xong
                </Button>
              </DialogFooter>
            </div>
          )}

          {bulk && (
            <div className="space-y-3 text-sm">
              <p>
                Đã thêm <span className="font-semibold">{bulk.added.length}</span> sinh viên
                {bulk.added.some((a) => a.password) && `, trong đó ${bulk.added.filter((a) => a.password).length} tài khoản mới`}.
              </p>
              {bulk.errors.length > 0 && (
                <Alert variant="destructive">
                  <AlertDescription>
                    <p className="font-medium">{bulk.errors.length} dòng không thêm được:</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4">
                      {bulk.errors.map((e, i) => (
                        <li key={i}>
                          <span className="font-mono">{e.student_code}</span>: {e.message}
                        </li>
                      ))}
                    </ul>
                  </AlertDescription>
                </Alert>
              )}
              <DialogFooter>
                {bulk.added.length > 0 && (
                  <Button type="button" variant="outline" onClick={() => downloadAccounts(bulk.added)}>
                    <DownloadIcon /> Tải danh sách tài khoản (CSV)
                  </Button>
                )}
                <Button type="button" onClick={() => toggle(false)}>
                  Xong
                </Button>
              </DialogFooter>
            </div>
          )}

          {!done && (
            <Tabs value={mode} onValueChange={setMode}>
              <TabsList className="w-full">
                <TabsTrigger value="one">Một sinh viên</TabsTrigger>
                <TabsTrigger value="many">Dán danh sách</TabsTrigger>
              </TabsList>

              <TabsContent value="one">
                <form onSubmit={addOne} className="space-y-4 pt-2">
                  <div className="space-y-2">
                    <Label htmlFor="add-code">Mã sinh viên</Label>
                    <Input
                      id="add-code"
                      required
                      maxLength={50}
                      pattern="[A-Za-z0-9._\-]+"
                      autoCapitalize="characters"
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="add-name">Họ và tên</Label>
                    <Input id="add-name" required maxLength={255} value={name} onChange={(e) => setName(e.target.value)} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="add-email">Email Google (tuỳ chọn)</Label>
                    <Input
                      id="add-email"
                      type="email"
                      autoCapitalize="none"
                      placeholder="vd: tensinhvien@gmail.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                    <p className="text-xs text-muted-foreground">
                      Chỉ dùng khi tạo tài khoản mới. Sinh viên đã có tài khoản thì tự liên kết Google trong trang Tài khoản &
                      bảo mật.
                    </p>
                  </div>
                  <ErrorAlert error={error} />
                  <DialogFooter>
                    <Button type="submit" disabled={busy}>
                      {busy ? <Loader2Icon className="animate-spin" /> : <UserPlusIcon />} Thêm vào lớp
                    </Button>
                  </DialogFooter>
                </form>
              </TabsContent>

              <TabsContent value="many" className="space-y-3 pt-2">
                <Label htmlFor="add-paste">Mỗi dòng một sinh viên: MSSV, họ tên, email (tuỳ chọn)</Label>
                <Textarea
                  id="add-paste"
                  rows={8}
                  className="font-mono text-xs"
                  placeholder={"2621319, Nguyễn Văn An, an@gmail.com\n2621320, Trần Thị Bình\n\nHoặc copy các cột MSSV / Họ tên / Email từ Excel, Google Sheets rồi dán vào đây."}
                  value={pasted}
                  onChange={(e) => setPasted(e.target.value)}
                />
                {pasted.trim() && (
                  <p className="text-xs text-muted-foreground">
                    Nhận được <span className="font-medium text-foreground">{parsed.rows.length}</span> sinh viên
                    {parsed.rows.filter((r) => r.email).length > 0 && `, ${parsed.rows.filter((r) => r.email).length} có email`}.
                    {parsed.rows.length > MAX_ROWS && ` Tối đa ${MAX_ROWS} dòng mỗi lần.`}
                  </p>
                )}
                {parsed.bad.length > 0 && (
                  <Alert variant="warning">
                    <AlertDescription>
                      <p className="font-medium">{parsed.bad.length} dòng không đọc được (cần ít nhất MSSV và họ tên):</p>
                      <ul className="mt-1 list-disc pl-4 font-mono text-xs">
                        {parsed.bad.slice(0, 5).map((l, i) => (
                          <li key={i} className="truncate">
                            {l}
                          </li>
                        ))}
                      </ul>
                    </AlertDescription>
                  </Alert>
                )}
                <ErrorAlert error={error} />
                <DialogFooter>
                  <Button
                    type="button"
                    disabled={busy || parsed.rows.length === 0 || parsed.rows.length > MAX_ROWS}
                    onClick={() => void addMany()}
                  >
                    {busy ? <Loader2Icon className="animate-spin" /> : <UserPlusIcon />} Thêm {parsed.rows.length || ""} sinh viên
                  </Button>
                </DialogFooter>
              </TabsContent>
            </Tabs>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
