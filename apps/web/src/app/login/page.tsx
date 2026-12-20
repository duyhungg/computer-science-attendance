"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { CheckCircle2Icon, Loader2Icon, ScanFaceIcon, ShieldCheckIcon, TimerIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ErrorAlert } from "@/components/app";
import { GoogleButton } from "@/components/GoogleButton";
import { GoogleSignupDialog } from "@/components/GoogleSignupDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { type GoogleSignup, authProviders, hardNavigate, login, loginWithGoogle } from "@/lib/api";

gsap.registerPlugin(useGSAP);

const FEATURES = [
  { icon: ScanFaceIcon, text: "Chụp một ảnh lớp, hệ thống đề xuất danh sách có mặt" },
  { icon: TimerIcon, text: "Nhiều lượt trong buổi để ghi nhận sinh viên đi trễ" },
  { icon: ShieldCheckIcon, text: "Chỉ lưu đặc trưng khuôn mặt đã mã hóa, có sự đồng ý" },
];

/** Decorative scan frame over a grid of "faces"; purely visual. */
function ScanVisual() {
  return (
    <div className="relative mx-auto aspect-[4/3] w-full max-w-sm" aria-hidden>
      <div className="absolute inset-0 grid grid-cols-5 gap-3 p-6">
        {Array.from({ length: 15 }, (_, i) => (
          <div key={i} data-face className="grid place-items-center rounded-full bg-white/10 ring-1 ring-white/15">
            <div className="size-1/2 rounded-full bg-white/20" />
          </div>
        ))}
      </div>
      {[0, 1, 2, 3].map((i) => (
        <span
          key={i}
          className="absolute size-8 border-white/80"
          style={{
            top: i < 2 ? 0 : undefined,
            bottom: i >= 2 ? 0 : undefined,
            left: i % 2 === 0 ? 0 : undefined,
            right: i % 2 === 1 ? 0 : undefined,
            borderTopWidth: i < 2 ? 3 : 0,
            borderBottomWidth: i >= 2 ? 3 : 0,
            borderLeftWidth: i % 2 === 0 ? 3 : 0,
            borderRightWidth: i % 2 === 1 ? 3 : 0,
            borderRadius: 10,
          }}
        />
      ))}
      <div data-scanline className="absolute inset-x-3 top-3 h-0.5 rounded-full bg-gradient-to-r from-transparent via-emerald-300 to-transparent shadow-[0_0_16px_2px_rgb(110_231_183/0.7)]" />
    </div>
  );
}

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const root = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        const tl = gsap.timeline({ defaults: { ease: "power3.out" } });
        tl.from("[data-hero] > *", { autoAlpha: 0, y: 24, duration: 0.7, stagger: 0.08 })
          .from("[data-form]", { autoAlpha: 0, y: 20, duration: 0.6 }, "<0.15")
          .from("[data-face]", { scale: 0.6, autoAlpha: 0, duration: 0.4, stagger: { each: 0.03, from: "random" } }, "<");
        gsap.fromTo(
          "[data-scanline]",
          { y: 0 },
          {
            y: () => (root.current?.querySelector("[data-scanline]")?.parentElement?.clientHeight ?? 200) - 24,
            duration: 2.2,
            ease: "sine.inOut",
            repeat: -1,
            yoyo: true,
          },
        );
        // Faces "get recognised" one after another, then fade back.
        gsap.to("[data-face]", {
          backgroundColor: "rgba(110,231,183,0.3)",
          duration: 0.4,
          delay: 1,
          stagger: { each: 0.22, from: "random", repeat: -1, yoyo: true, repeatDelay: 3.2 },
        });
      });
      return () => mm.revert();
    },
    { scope: root },
  );

  const [googleClientId, setGoogleClientId] = useState<string | null>(null);
  const [signup, setSignup] = useState<GoogleSignup | null>(null);
  useEffect(() => {
    authProviders()
      .then((p) => setGoogleClientId(p.google_client_id ?? null))
      .catch(() => setGoogleClientId(null));
  }, []);

  const shake = () => {
    if (root.current) gsap.fromTo("[data-form]", { x: -8 }, { x: 0, duration: 0.5, ease: "elastic.out(1, 0.3)" });
  };

  const onGoogle = useCallback(
    async (credential: string) => {
      setBusy(true);
      setError(null);
      try {
        const needs = await loginWithGoogle(credential);
        if (needs) setSignup(needs);
        else router.push("/");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Đăng nhập Google thất bại");
        shake();
      } finally {
        setBusy(false);
      }
    },
    [router],
  );

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(email, password);
      router.push("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Đăng nhập thất bại");
      shake();
    } finally {
      setBusy(false);
    }
  }

  return (
    <main ref={root} className="grid min-h-dvh lg:grid-cols-[1.1fr_1fr]">
      <section className="relative hidden overflow-hidden bg-gradient-to-br from-indigo-700 via-indigo-600 to-violet-600 p-10 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="bg-grid absolute inset-0 opacity-40" />
        <div data-hero className="relative space-y-6">
          <div className="flex items-center gap-2 font-semibold">
            <span className="grid size-9 place-items-center rounded-lg bg-white/15 ring-1 ring-white/25">
              <ScanFaceIcon className="size-5" />
            </span>
            Điểm danh khuôn mặt
          </div>
          <h1 className="max-w-md text-4xl font-semibold leading-tight tracking-tight">
            Điểm danh cả lớp trong vài giây, giảng viên luôn là người chốt.
          </h1>
          <ul className="space-y-3 text-indigo-100">
            {FEATURES.map((f) => (
              <li key={f.text} className="flex items-center gap-3">
                <f.icon className="size-5 shrink-0 text-emerald-300" />
                {f.text}
              </li>
            ))}
          </ul>
        </div>
        <div className="relative">
          <ScanVisual />
        </div>
      </section>

      <section className="bg-grid flex items-center justify-center p-4 sm:p-8">
        <form
          data-form
          onSubmit={submit}
          className="w-full max-w-sm space-y-5 rounded-2xl border bg-card/95 p-6 shadow-xl shadow-indigo-900/5 backdrop-blur sm:p-8"
        >
          <div className="space-y-1.5">
            <div className="mb-4 grid size-11 place-items-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-md lg:hidden">
              <ScanFaceIcon className="size-5" />
            </div>
            <h2 className="text-2xl font-semibold tracking-tight">Đăng nhập</h2>
            <p className="text-sm text-muted-foreground">Sinh viên đăng nhập bằng mã số sinh viên.</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="username">Email hoặc mã sinh viên</Label>
            <Input
              id="username"
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="password">Mật khẩu</Label>
            <Input
              id="password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <ErrorAlert error={error} />
          <Button type="submit" disabled={busy} size="lg" className="w-full">
            {busy ? <Loader2Icon className="animate-spin" /> : <CheckCircle2Icon />}
            {busy ? "Đang đăng nhập…" : "Đăng nhập"}
          </Button>
          {googleClientId && (
            <>
              <div className="flex items-center gap-3 text-xs text-muted-foreground">
                <span className="h-px flex-1 bg-border" />
                hoặc
                <span className="h-px flex-1 bg-border" />
              </div>
              <GoogleButton clientId={googleClientId} onCredential={onGoogle} />
              <p className="text-center text-xs text-muted-foreground">
                Dùng email trường hoặc Gmail bất kỳ. Lần đầu dùng Gmail mới, bạn sẽ được tạo tài khoản sinh viên.
              </p>
            </>
          )}
        </form>
      </section>
      <GoogleSignupDialog
        signup={signup}
        onSwitchAccount={() => setSignup(null)}
        onDone={() => {
          // Clear the dialog first: Next keeps this page's state (cacheComponents), and a full
          // load makes sure the new account starts clean.
          setSignup(null);
          hardNavigate("/");
        }}
      />
    </main>
  );
}
