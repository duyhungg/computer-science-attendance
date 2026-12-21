"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import {
  ArrowRightIcon,
  EyeIcon,
  EyeOffIcon,
  Loader2Icon,
  LockIcon,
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
  const [googleCodeFlow, setGoogleCodeFlow] = useState(false);
  const [signup, setSignup] = useState<GoogleSignup | null>(null);
  useEffect(() => {
    authProviders()
      .then((p) => {
        setGoogleClientId(p.google_client_id ?? null);
        setGoogleCodeFlow(!!p.google_code_flow);
      })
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

      {/* Form: one card on a dotted background */}
      <section className="bg-dots flex flex-col bg-background">
        {/* Brand bar (mobile) */}
        <div className="bg-primary px-5 py-6 text-white lg:hidden">
          <Brand inverted />
        </div>
        <div className="flex flex-1 items-start justify-center px-4 py-8 sm:px-8 sm:py-14 lg:items-center">
          <div className="w-full max-w-[440px] rounded-[20px] border bg-card px-6 py-9 shadow-[0_12px_40px_-12px_rgb(0_37_63/0.18)] sm:px-10 sm:py-11">
            <form data-form onSubmit={submit} className="space-y-6">
              <div className="flex flex-col items-center text-center">
                <h2 className="text-[26px] leading-tight font-bold tracking-[-0.025em] text-foreground">Đăng nhập</h2>
                <p className="mt-2 text-sm text-muted-foreground">Nhập thông tin tài khoản để truy cập hệ thống</p>
              </div>

              {googleClientId && (
                <div className="space-y-5">
                  <GoogleButton
                    clientId={googleClientId}
                    codeFlow={googleCodeFlow}
                    onCredential={onGoogle}
                    onError={(message) => {
                      setError(message);
                      shake();
                    }}
                  />
                  <div className="flex items-center gap-3 text-xs text-muted-foreground">
                    <span className="h-px flex-1 bg-border" />
                    Hoặc đăng nhập bằng mật khẩu
                    <span className="h-px flex-1 bg-border" />
                  </div>
                </div>
              )}

              <div className="space-y-5">
                <div className="space-y-2">
                  <Label htmlFor="username" className="font-semibold">
                    Email hoặc mã sinh viên
                  </Label>
                  <div className="relative">
                    <UserIcon className="pointer-events-none absolute top-1/2 left-3.5 size-[18px] -translate-y-1/2 text-muted-foreground" />
                    <Input
                      id="username"
                      type="text"
                      autoComplete="username"
                      autoCapitalize="none"
                      placeholder="VD: 2621319"
                      required
                      className="h-12 rounded-xl bg-muted/40 pl-11 text-[15px]"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="password" className="font-semibold">
                    Mật khẩu
                  </Label>
                  <div className="relative">
                    <LockIcon className="pointer-events-none absolute top-1/2 left-3.5 size-[18px] -translate-y-1/2 text-muted-foreground" />
                    <Input
                      id="password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="current-password"
                      required
                      className="h-12 rounded-xl bg-muted/40 pr-12 pl-11 text-[15px]"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                      aria-pressed={showPassword}
                      className="absolute top-1/2 right-2 grid size-9 -translate-y-1/2 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-primary"
                    >
                      {showPassword ? <EyeOffIcon className="size-[18px]" /> : <EyeIcon className="size-[18px]" />}
                    </button>
                  </div>
                </div>
              </div>

              <ErrorAlert error={error} />

              <Button
                type="submit"
                disabled={busy}
                className="h-12 w-full rounded-xl bg-gradient-to-r from-[#005a94] to-primary text-[15px] font-semibold shadow-lg shadow-primary/25 hover:from-primary hover:to-primary"
              >
                {busy ? <Loader2Icon className="animate-spin" /> : null}
                {busy ? "Đang đăng nhập…" : "Đăng nhập"}
                {!busy && <ArrowRightIcon />}
              </Button>
            </form>
          </div>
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
