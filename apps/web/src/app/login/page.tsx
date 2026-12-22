"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { Loader2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ErrorAlert } from "@/components/app";
import { Emblem, SchoolName } from "@/components/Brand";
import { GoogleButton } from "@/components/GoogleButton";
import { GoogleSignupDialog } from "@/components/GoogleSignupDialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { type GoogleSignup, authProviders, hardNavigate, loginWithGoogle } from "@/lib/api";
import { takeGoogleResult } from "@/lib/googleRedirect";

gsap.registerPlugin(useGSAP);

/** Sign-in is Google only (ADR 0006): lecturers with the email the admin added, students with
 * their school email (or the Gmail they signed up with). */
export default function LoginPage() {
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

  // undefined while loading; null when Google sign-in is not configured on the server.
  const [googleClientId, setGoogleClientId] = useState<string | null | undefined>(undefined);
  const [googleCodeFlow, setGoogleCodeFlow] = useState(false);
  const [signup, setSignup] = useState<GoogleSignup | null>(null);
  useEffect(() => {
    authProviders()
      .then((p) => {
        setGoogleClientId(p.google_client_id ?? null);
        setGoogleCodeFlow(!!p.google_code_flow);
        // Back from Google (/google-callback): a new account to sign up, or what went wrong.
        const back = takeGoogleResult();
        if (back?.signup) setSignup(back.signup);
        if (back?.error) setError(back.error);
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

  return (
    <main ref={root} data-page="login" className="grid min-h-dvh bg-card lg:grid-cols-2">
      {/* Brand panel (desktop): the school's emblem and name, nothing else */}
      <section className="relative hidden overflow-hidden bg-primary text-white lg:sticky lg:top-0 lg:grid lg:h-dvh lg:place-items-center">
        <div className="bg-grid-inverted absolute inset-0" />
        <div className="pointer-events-none absolute -right-32 -bottom-40 size-[28rem] rounded-full bg-white/5" />
        <div data-hero className="relative flex flex-col items-center px-10 text-center">
          <span className="grid place-items-center rounded-full bg-white p-4 shadow-2xl shadow-black/25">
            <Emblem size={176} />
          </span>
          <SchoolName className="mt-9 text-[22px] xl:text-[28px]" />
        </div>
      </section>

      {/* Form: one card on a dotted background */}
      <section className="bg-dots flex flex-col bg-background">
        {/* Brand bar (mobile) */}
        <div className="flex flex-col items-center gap-3 bg-primary px-5 py-7 text-center text-white lg:hidden">
          <span className="grid place-items-center rounded-full bg-white p-1.5">
            <Emblem size={64} />
          </span>
          <SchoolName className="text-[15px]" />
        </div>
        <div className="flex flex-1 items-start justify-center px-4 py-8 sm:px-8 sm:py-14 lg:items-center">
          <div className="w-full max-w-[440px] rounded-[20px] border bg-card px-6 py-9 shadow-[0_12px_40px_-12px_rgb(0_37_63/0.18)] sm:px-10 sm:py-11">
            <div data-form className="space-y-6">
              <div className="flex flex-col items-center text-center">
                <h2 className="text-[26px] leading-tight font-bold tracking-[-0.025em] text-foreground">Đăng nhập</h2>
                <p className="mt-2 text-sm text-muted-foreground">Dùng tài khoản Google của bạn để truy cập hệ thống</p>
              </div>

              {googleClientId === undefined ? (
                <Skeleton className="h-12 w-full rounded-xl" />
              ) : googleClientId ? (
                <GoogleButton
                  clientId={googleClientId}
                  codeFlow={googleCodeFlow}
                  onCredential={onGoogle}
                  onError={(message) => {
                    setError(message);
                    shake();
                  }}
                />
              ) : (
                <Alert variant="destructive">
                  <AlertDescription>Đăng nhập Google chưa được cấu hình. Vui lòng liên hệ quản trị viên.</AlertDescription>
                </Alert>
              )}

              {busy && (
                <p className="flex items-center justify-center gap-2 text-sm text-muted-foreground" aria-live="polite">
                  <Loader2Icon className="size-4 animate-spin" /> Đang đăng nhập…
                </p>
              )}
              <ErrorAlert error={error} />

              <ul className="space-y-1.5 rounded-xl bg-muted/50 px-4 py-3 text-[13px] leading-relaxed text-muted-foreground">
                <li>
                  <b className="font-semibold text-foreground">Sinh viên:</b> chọn email trường (MSSV@…) hoặc Gmail bạn đã đăng ký.
                </li>
                <li>
                  <b className="font-semibold text-foreground">Giảng viên:</b> chọn đúng email nhà trường đã thêm cho bạn.
                </li>
              </ul>
            </div>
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
