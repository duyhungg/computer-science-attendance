"use client";

import { Loader2Icon, UserPlusIcon } from "lucide-react";
import { useState } from "react";
import { ErrorAlert } from "@/components/app";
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
import { type GoogleSignup, signupWithGoogle } from "@/lib/api";

/** First Google sign-in with no account: create a student account (ADR 0005). */
export function GoogleSignupDialog({
  signup,
  onClose,
  onDone,
}: {
  signup: GoogleSignup | null;
  onClose: () => void;
  onDone: () => void;
}) {
  return (
    <Dialog open={!!signup} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        {/* Keyed so each Google account starts from a fresh form. */}
        {signup && <SignupForm key={signup.credential} signup={signup} onClose={onClose} onDone={onDone} />}
      </DialogContent>
    </Dialog>
  );
}

function SignupForm({ signup, onClose, onDone }: { signup: GoogleSignup; onClose: () => void; onDone: () => void }) {
  const [code, setCode] = useState("");
  const [name, setName] = useState(signup.full_name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await signupWithGoogle(signup.credential, code.trim(), name.trim());
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không tạo được tài khoản");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <DialogHeader>
        <DialogTitle>Tạo tài khoản sinh viên</DialogTitle>
        <DialogDescription>
          <b className="text-foreground">{signup.email}</b> chưa có tài khoản. Nhập MSSV để tạo tài khoản sinh viên, sau đó tìm
          lớp và gửi yêu cầu tham gia cho giảng viên duyệt.
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-2">
        <Label htmlFor="signup-code">Mã số sinh viên</Label>
        <Input
          id="signup-code"
          required
          autoFocus
          autoCapitalize="characters"
          inputMode="text"
          pattern="[A-Za-z0-9._\-]{3,50}"
          title="3–50 ký tự: chữ, số, dấu chấm, gạch dưới hoặc gạch ngang"
          placeholder="Ví dụ: 21110123"
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
        <p className="text-xs text-muted-foreground">Nhập đúng MSSV của bạn; mỗi MSSV chỉ có một tài khoản.</p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="signup-name">Họ và tên</Label>
        <Input id="signup-name" required minLength={2} maxLength={255} value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <ErrorAlert error={error} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Huỷ
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? <Loader2Icon className="animate-spin" /> : <UserPlusIcon />} Tạo tài khoản
        </Button>
      </DialogFooter>
    </form>
  );
}
