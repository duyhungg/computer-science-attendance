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

/**
 * First Google sign-in with no account: create a student account (ADR 0005).
 * Required: no close button, Esc or click outside. The only other way out is choosing another
 * Google account, for someone who picked the wrong one.
 */
export function GoogleSignupDialog({
  signup,
  onSwitchAccount,
  onDone,
}: {
  signup: GoogleSignup | null;
  onSwitchAccount: () => void;
  onDone: () => void;
}) {
  const keepOpen = (e: Event) => e.preventDefault();
  return (
    <Dialog open={!!signup}>
      <DialogContent
        showCloseButton={false}
        onEscapeKeyDown={keepOpen}
        onPointerDownOutside={keepOpen}
        onInteractOutside={keepOpen}
      >
        {/* Keyed so each Google account starts from a fresh form. */}
        {signup && <SignupForm key={signup.credential} signup={signup} onSwitchAccount={onSwitchAccount} onDone={onDone} />}
      </DialogContent>
    </Dialog>
  );
}

function SignupForm({
  signup,
  onSwitchAccount,
  onDone,
}: {
  signup: GoogleSignup;
  onSwitchAccount: () => void;
  onDone: () => void;
}) {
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
          <b className="text-foreground">{signup.email}</b> chưa có tài khoản. Bạn cần nhập MSSV để tiếp tục; sau đó tìm lớp và
          gửi yêu cầu tham gia cho giảng viên duyệt.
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
      <DialogFooter className="items-center sm:justify-between">
        <button
          type="button"
          className="text-xs text-muted-foreground underline-offset-2 hover:underline"
          disabled={busy}
          onClick={onSwitchAccount}
        >
          Không phải bạn? Dùng tài khoản Google khác
        </button>
        <Button type="submit" disabled={busy} className="w-full sm:w-auto">
          {busy ? <Loader2Icon className="animate-spin" /> : <UserPlusIcon />} Tạo tài khoản
        </Button>
      </DialogFooter>
    </form>
  );
}
