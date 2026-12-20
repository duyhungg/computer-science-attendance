"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import {
  EyeIcon,
  EyeOffIcon,
  KeyRoundIcon,
  Loader2Icon,
  LogInIcon,
  UserIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ErrorAlert } from "@/components/app";
import { Brand } from "@/components/Brand";
import { LoginIllustration } from "@/components/LoginIllustration";
import { GoogleButton } from "@/components/GoogleButton";
import { GoogleSignupDialog } from "@/components/GoogleSignupDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { type GoogleSignup, authProviders, hardNavigate, login, loginWithGoogle } from "@/lib/api";

gsap.registerPlugin(useGSAP);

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
        tl.fromTo("[data-hero] > *", { autoAlpha: 0, y: 20 }, { ...shown, duration: 0.6 }).fromTo(
          "[data-form] > *",
          { autoAlpha: 0, y: 14 },
          { ...shown, duration: 0.5, stagger: 0.05 },
          "<0.1",
        );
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
      {/* Brand panel (desktop): logo + illustration, no text */}
      <section className="relative hidden overflow-hidden bg-primary text-white lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col">
        <div className="bg-grid-inverted absolute inset-0" />
        <div className="pointer-events-none absolute -right-32 -bottom-40 size-[28rem] rounded-full bg-white/5" />
        <div data-hero className="relative p-10 xl:p-14">
          <Brand inverted />
        </div>
        {/* Sits on the bottom edge: the lecturer's shoulders run out of the frame. */}
        <div className="relative flex min-h-0 flex-1 items-end justify-center px-10 pt-2 xl:px-14">
          <LoginIllustration />
        </div>
      </section>

      {/* Form */}
      <section className="flex flex-col">
        {/* Brand bar (mobile) */}
        <div className="bg-primary px-5 py-6 text-white lg:hidden">
          <Brand inverted />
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
