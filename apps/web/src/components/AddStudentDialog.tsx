"use client";

import { CheckIcon, CopyIcon, Loader2Icon, UserPlusIcon } from "lucide-react";
import { useState } from "react";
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
import { api } from "@/lib/api";
import type { ImportedAccount } from "@/lib/types";

/** Add one student to an existing class. A new account's password is shown once, here. */
export function AddStudentDialog({ classId, onAdded }: { classId: string; onAdded: () => void }) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportedAccount | null>(null);
  const [copied, setCopied] = useState(false);

  function reset(next: boolean) {
    setOpen(next);
    if (!next) {
      setCode("");
      setName("");
      setEmail("");
      setError(null);
      setResult(null);
      setCopied(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<ImportedAccount>(`/classes/${classId}/students`, {
        method: "POST",
        body: JSON.stringify({ student_code: code.trim(), full_name: name.trim(), email: email.trim() || null }),
      });
      setResult(r);
      onAdded();
      toast.success(`Đã thêm ${r.full_name} vào lớp`);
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

  return (
    <>
      <Button type="button" onClick={() => setOpen(true)}>
        <UserPlusIcon /> Thêm sinh viên
      </Button>
      <Dialog open={open} onOpenChange={reset}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{result ? "Đã thêm vào lớp" : "Thêm sinh viên vào lớp"}</DialogTitle>
            <DialogDescription>
              {result
                ? `${result.full_name} (${result.student_code}) đã có trong danh sách lớp.`
                : "Sinh viên chưa có tài khoản sẽ được tạo tài khoản mới với mật khẩu tạm."}
            </DialogDescription>
          </DialogHeader>

          {result ? (
            <div className="space-y-3 text-sm">
              {result.password ? (
                <Alert variant="info">
                  <AlertDescription className="space-y-1">
                    <p>
                      Đăng nhập: <span className="font-mono font-medium">{result.login}</span>
                    </p>
                    <p>
                      Mật khẩu tạm: <span className="font-mono font-medium">{result.password}</span>
                    </p>
                    <p className="text-xs">Mật khẩu chỉ hiện một lần. Sinh viên phải đổi mật khẩu ở lần đăng nhập đầu.</p>
                  </AlertDescription>
                </Alert>
              ) : (
                <p className="text-muted-foreground">Sinh viên đã có tài khoản từ trước, dùng tài khoản đó để đăng nhập.</p>
              )}
              {result.email && (
                <p className="text-muted-foreground">
                  Email tài khoản: <span className="font-medium text-foreground">{result.email}</span>. Nếu đây là email Google
                  của sinh viên, sinh viên có thể bấm “Đăng nhập với Google” ngay.
                </p>
              )}
              <DialogFooter>
                {result.password && (
                  <Button type="button" variant="outline" onClick={() => void copy(result)}>
                    {copied ? <CheckIcon /> : <CopyIcon />} {copied ? "Đã sao chép" : "Sao chép thông tin"}
                  </Button>
                )}
                <Button type="button" onClick={() => reset(false)}>
                  Xong
                </Button>
              </DialogFooter>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="add-code">Mã sinh viên</Label>
                <Input id="add-code" required maxLength={50} pattern="[A-Za-z0-9._\-]+" autoCapitalize="characters" value={code} onChange={(e) => setCode(e.target.value)} />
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
                  Chỉ dùng khi tạo tài khoản mới. Sinh viên đã có tài khoản thì tự liên kết Google trong trang Tài khoản & bảo mật.
                </p>
              </div>
              <ErrorAlert error={error} />
              <DialogFooter>
                <Button type="submit" disabled={busy}>
                  {busy ? <Loader2Icon className="animate-spin" /> : <UserPlusIcon />} Thêm vào lớp
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
