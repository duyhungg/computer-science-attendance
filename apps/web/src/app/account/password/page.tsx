"use client";

import { KeyRoundIcon, Loader2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorAlert, PageHeader } from "@/components/app";
import { Shell } from "@/components/Shell";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { changePassword } from "@/lib/api";
import type { Me } from "@/lib/types";

function ChangePassword({ me }: { me: Me }) {
  const router = useRouter();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (next.length < 8) return setError("Mật khẩu mới cần ít nhất 8 ký tự");
    if (next !== again) return setError("Hai lần nhập mật khẩu mới không khớp");
    setBusy(true);
    try {
      await changePassword(current, next);
      toast.success("Đã đổi mật khẩu");
      router.replace(me.role === "student" ? "/student" : "/lecturer");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="Đổi mật khẩu" description="Mật khẩu mới có hiệu lực ngay; các thiết bị khác sẽ phải đăng nhập lại." />
      {me.must_change_password && (
        <Alert variant="info">
          <KeyRoundIcon />
          <AlertDescription>
            Tài khoản của bạn đang dùng mật khẩu được cấp sẵn. Hãy đặt mật khẩu riêng trước khi tiếp tục.
          </AlertDescription>
        </Alert>
      )}
      <Card className="max-w-md">
        <CardContent>
          <form onSubmit={submit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="current">Mật khẩu hiện tại</Label>
              <Input id="current" type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="next">Mật khẩu mới</Label>
              <Input id="next" type="password" autoComplete="new-password" minLength={8} required value={next} onChange={(e) => setNext(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="again">Nhập lại mật khẩu mới</Label>
              <Input id="again" type="password" autoComplete="new-password" required value={again} onChange={(e) => setAgain(e.target.value)} />
            </div>
            <ErrorAlert error={error} />
            <Button type="submit" disabled={busy} className="w-full">
              {busy && <Loader2Icon className="animate-spin" />}
              Lưu mật khẩu
            </Button>
          </form>
        </CardContent>
      </Card>
    </>
  );
}

export default function PasswordPage() {
  return <Shell role="any">{(me) => <ChangePassword me={me} />}</Shell>;
}
