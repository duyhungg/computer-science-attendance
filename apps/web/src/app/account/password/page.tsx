"use client";

import { CheckCircle2Icon, KeyRoundIcon, Loader2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { ErrorAlert, PageHeader } from "@/components/app";
import { GoogleButton } from "@/components/GoogleButton";
import { Shell } from "@/components/Shell";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authProviders, changePassword, linkGoogle } from "@/lib/api";
import type { Me } from "@/lib/types";

function GoogleLink({ me }: { me: Me }) {
  const router = useRouter();
  const [clientId, setClientId] = useState<string | null>(null);
  const [codeFlow, setCodeFlow] = useState(false);
  const [linked, setLinked] = useState(me.google_linked);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    authProviders()
      .then((p) => {
        setClientId(p.google_client_id ?? null);
        setCodeFlow(!!p.google_code_flow);
      })
      .catch(() => setClientId(null));
  }, []);

  const onCredential = useCallback(
    async (credential: string) => {
      setError(null);
      try {
        await linkGoogle(credential);
        setLinked(true);
        toast.success("Đã liên kết tài khoản Google");
        if (me.must_change_password) router.replace(me.role === "student" ? "/student" : "/lecturer");
      } catch (err) {
        setError((err as Error).message);
      }
    },
    [me.must_change_password, me.role, router],
  );

  if (!clientId) return null;
  return (
    <Card className="max-w-md">
      <CardHeader>
        <CardTitle>Đăng nhập bằng Google</CardTitle>
        <CardDescription>
          {linked
            ? "Tài khoản đã liên kết với Google. Bạn có thể chọn “Đăng nhập với Google” ở trang đăng nhập."
            : "Liên kết một lần với Gmail cá nhân hoặc email trường để lần sau đăng nhập không cần mật khẩu."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {linked ? (
          <p className="flex items-center gap-2 text-sm font-medium text-emerald-700 dark:text-emerald-400">
            <CheckCircle2Icon className="size-4" /> Đã liên kết
          </p>
        ) : (
          <GoogleButton
            clientId={clientId}
            codeFlow={codeFlow}
            onCredential={onCredential}
            onError={setError}
            text="continue_with"
          />
        )}
        <ErrorAlert error={error} />
      </CardContent>
    </Card>
  );
}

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
      <PageHeader title="Tài khoản & bảo mật" description="Mật khẩu mới có hiệu lực ngay; các thiết bị khác sẽ phải đăng nhập lại." />
      {me.must_change_password && (
        <Alert variant="info">
          <KeyRoundIcon />
          <AlertDescription>
            Tài khoản của bạn đang dùng mật khẩu được cấp sẵn. Hãy đặt mật khẩu riêng, hoặc liên kết Google ở
            bên dưới (mật khẩu cấp sẵn sẽ bị vô hiệu), trước khi tiếp tục.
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
      <GoogleLink me={me} />
    </>
  );
}

export default function PasswordPage() {
  return <Shell role="any">{(me) => <ChangePassword me={me} />}</Shell>;
}
