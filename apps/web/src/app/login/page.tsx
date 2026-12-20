"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import {
  EyeIcon,
  EyeOffIcon,
  KeyRoundIcon,
  Loader2Icon,
  LogInIcon,
  ScanFaceIcon,
  ShieldCheckIcon,
  TimerIcon,
  UserIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ErrorAlert } from "@/components/app";
import { Brand } from "@/components/Brand";
import { GoogleButton } from "@/components/GoogleButton";
import { GoogleSignupDialog } from "@/components/GoogleSignupDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { type GoogleSignup, authProviders, hardNavigate, login, loginWithGoogle } from "@/lib/api";

gsap.registerPlugin(useGSAP);

const FEATURES = [
  {
    icon: ScanFaceIcon,
    title: "Một ảnh cho cả lớp",
    text: "Chụp ảnh lớp, hệ thống đề xuất danh sách có mặt.",
  },
  {
    icon: TimerIcon,
    title: "Nhiều lượt trong buổi",
    text: "Ghi nhận sinh viên đi trễ hoặc về sớm.",
  },
  {
    icon: ShieldCheckIcon,
    title: "Giảng viên luôn là người chốt",
    text: "Chỉ lưu đặc trưng khuôn mặt đã mã hoá, có sự đồng ý.",
  },
];

/** Static illustration of a recognised round: what the lecturer gets after one photo. */
function PreviewCard() {
  const rows = [
    { code: "2621319", state: "Có mặt", color: "var(--status-present)" },
    { code: "2621042", state: "Có mặt", color: "var(--status-present)" },
    { code: "2621107", state: "Đi trễ", color: "var(--status-late)" },
    { code: "2621088", state: "Cần xác nhận", color: "var(--decision-review)" },
  ];
  return (
    <div data-preview className="w-full max-w-sm rounded-lg bg-white p-5 text-foreground shadow-2xl shadow-black/20" aria-hidden>
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-xs font-semibold tracking-[0.06em] text-primary/70 uppercase">Lượt 1 · 18:05</div>
          <div className="mt-1 text-sm font-bold text-primary">Thị giác máy tính – Nhóm 01</div>
        </div>
        <span className="rounded-full bg-accent px-2.5 py-1 text-xs font-semibold text-primary">42/45</span>
      </div>
      <div className="mt-4 flex h-2 overflow-hidden rounded-full bg-muted">
        <span className="h-full" style={{ width: "84%", background: "var(--status-present)" }} />
        <span className="ml-0.5 h-full" style={{ width: "6%", background: "var(--status-late)" }} />
        <span className="ml-0.5 h-full" style={{ width: "4%", background: "var(--decision-review)" }} />
      </div>
      <ul className="mt-4 space-y-2">
        {rows.map((r) => (
          <li key={r.code} data-row className="flex items-center gap-3 text-sm">
            <span className="grid size-7 place-items-center rounded-full bg-muted">
              <UserIcon className="size-3.5 text-muted-foreground" />
            </span>
            <span className="font-mono text-xs text-muted-foreground">{r.code}</span>
            <span className="ml-auto flex items-center gap-1.5 text-xs font-medium">
              <span className="size-2 rounded-full" style={{ background: r.color }} />
              {r.state}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const root = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        // fromTo with explicit end values, never from(): from() ends at whatever the element shows
        // when it starts. When the effect runs twice (StrictMode, or Next re-showing a kept page),
        // the second run starts while the first one's revert is still being transitioned by CSS
        // (the shadcn Button has `transition-all`), so from() "ended" the login button invisible.
        // clearProps hands the styles back to CSS afterwards (hover, active:scale, disabled).
        const shown = { autoAlpha: 1, x: 0, y: 0, rotate: 0, clearProps: "opacity,visibility,transform" };
        const tl = gsap.timeline({ defaults: { ease: "power3.out" } });
        tl.fromTo("[data-hero] > *", { autoAlpha: 0, y: 20 }, { ...shown, duration: 0.6, stagger: 0.07 })
          .fromTo("[data-form] > *", { autoAlpha: 0, y: 14 }, { ...shown, duration: 0.5, stagger: 0.05 }, "<0.1")
          .fromTo("[data-preview]", { autoAlpha: 0, y: 30, rotate: -2 }, { ...shown, duration: 0.8 }, "<0.2")
          .fromTo("[data-row]", { autoAlpha: 0, x: -10 }, { ...shown, duration: 0.35, stagger: 0.08 }, "<0.4");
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
    <main ref={root} data-page="login" className="grid min-h-dvh bg-card lg:grid-cols-2">
      {/* Brand panel (desktop) */}
      <section className="relative hidden overflow-hidden bg-primary text-white lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col">
        <div className="bg-grid-inverted absolute inset-0" />
        <div className="pointer-events-none absolute -right-32 -bottom-40 size-[28rem] rounded-full bg-white/5" />
        <div className="relative flex flex-1 flex-col justify-between gap-10 p-10 xl:p-14">
          <div data-hero className="space-y-8">
            <Brand inverted />
            <div className="space-y-4">
              <h1 className="max-w-lg text-[40px] leading-[1.15] font-bold tracking-[-0.03em] xl:text-[44px]">
                Điểm danh cả lớp chỉ với một tấm ảnh.
              </h1>
              <p className="max-w-md text-base leading-relaxed text-white/75">
                Hệ thống nhận diện khuôn mặt đề xuất danh sách có mặt; giảng viên xem lại và chốt kết quả.
              </p>
            </div>
            <ul className="grid max-w-lg gap-4">
              {FEATURES.map((f) => (
                <li key={f.title} className="flex gap-3.5">
                  <span className="grid size-10 shrink-0 place-items-center rounded-md bg-white/10 ring-1 ring-white/15">
                    <f.icon className="size-5" />
                  </span>
                  <span>
                    <span className="block text-sm font-semibold">{f.title}</span>
                    <span className="block text-sm text-white/70">{f.text}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <div className="space-y-6">
            {/* Only when the screen is tall enough: on short laptop screens it would be cut off. */}
            <div className="hidden [@media(min-height:880px)]:block">
              <PreviewCard />
            </div>
            <p className="text-xs text-white/60">Trường Đại học Công nghệ Kỹ thuật TP. Hồ Chí Minh</p>
          </div>
        </div>
      </section>

      {/* Form */}
      <section className="flex flex-col">
        {/* Brand bar (mobile) */}
        <div className="bg-primary px-5 py-6 text-white lg:hidden">
          <Brand inverted />
          <p className="mt-3 text-sm text-white/75">Điểm danh cả lớp chỉ với một tấm ảnh.</p>
        </div>
        <div className="flex flex-1 items-start justify-center px-5 py-8 sm:px-8 sm:py-12 lg:items-center">
          <form data-form onSubmit={submit} className="w-full max-w-[400px] space-y-6">
            <div className="space-y-2">
              <h2 className="text-[28px] leading-tight font-bold tracking-[-0.025em] text-primary">Đăng nhập</h2>
              <p className="text-sm text-muted-foreground">
                {googleClientId
                  ? "Dùng tài khoản Google hoặc tài khoản do nhà trường cấp."
                  : "Dùng email hoặc mã số sinh viên và mật khẩu được cấp."}
              </p>
            </div>

            {googleClientId && (
              <div className="space-y-4">
                <GoogleButton clientId={googleClientId} onCredential={onGoogle} />
                <div className="flex items-center gap-3 text-xs text-muted-foreground">
                  <span className="h-px flex-1 bg-border" />
                  hoặc đăng nhập bằng mật khẩu
                  <span className="h-px flex-1 bg-border" />
                </div>
              </div>
            )}

            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="username">Email hoặc mã sinh viên</Label>
                <div className="relative">
                  <UserIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    id="username"
                    type="text"
                    autoComplete="username"
                    autoCapitalize="none"
                    placeholder="VD: 2621319"
                    required
                    className="h-11 pl-9"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="password">Mật khẩu</Label>
                <div className="relative">
                  <KeyRoundIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    required
                    className="h-11 pr-11 pl-9"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                    aria-pressed={showPassword}
                    className="absolute top-1/2 right-1.5 grid size-8 -translate-y-1/2 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-primary"
                  >
                    {showPassword ? <EyeOffIcon className="size-4" /> : <EyeIcon className="size-4" />}
                  </button>
                </div>
              </div>
            </div>

            <ErrorAlert error={error} />

            <Button type="submit" disabled={busy} className="h-11 w-full text-[15px] font-semibold">
              {busy ? <Loader2Icon className="animate-spin" /> : <LogInIcon />}
              {busy ? "Đang đăng nhập…" : "Đăng nhập"}
            </Button>

            <div className="space-y-1.5 border-t pt-5 text-xs leading-relaxed text-muted-foreground">
              <p>Quên mật khẩu? Liên hệ giảng viên hoặc quản trị viên để được cấp lại.</p>
              {googleClientId && (
                <p>Lần đầu đăng nhập bằng Gmail chưa có tài khoản, bạn sẽ được tạo tài khoản sinh viên.</p>
              )}
            </div>
          </form>
        </div>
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
