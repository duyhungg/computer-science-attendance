"use client";

import { Loader2Icon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { loadGoogleIdentity } from "@/lib/google";
import { startGoogleSignIn } from "@/lib/googleRedirect";
import { cn } from "@/lib/utils";

type Props = {
  clientId: string;
  /** Gets a verified Google ID token to send to the API (sign in, sign up, link). */
  onCredential: (credential: string) => void;
  /** The app's own button (server has a client secret) instead of Google's. */
  codeFlow?: boolean;
  /** Errors of the app's own button come back to /login via lib/googleRedirect. */
  onError?: (message: string) => void;
  text?: "signin_with" | "continue_with";
  className?: string;
};

export function GoogleButton({ codeFlow, ...props }: Props) {
  return codeFlow ? <OwnGoogleButton {...props} /> : <OfficialGoogleButton {...props} />;
}

function GoogleG({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden>
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

/**
 * The app's own button: never personalised with the browser's account. It takes the whole page
 * to Google's account chooser and back to /google-callback (see lib/googleRedirect).
 */
function OwnGoogleButton({ clientId, text = "signin_with", className }: Omit<Props, "codeFlow">) {
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    // Back button from Google: the browser may restore this page as it was, still "busy".
    const onShow = (e: PageTransitionEvent) => e.persisted && setBusy(false);
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);
  return (
    <Button
      type="button"
      variant="outline"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        startGoogleSignIn(clientId);
      }}
      className={cn("h-12 w-full rounded-xl bg-card text-[15px] font-semibold text-foreground", className)}
    >
      {busy ? <Loader2Icon className="animate-spin" /> : <GoogleG className="size-5" />}
      {busy ? "Đang chuyển sang Google…" : text === "continue_with" ? "Tiếp tục với Google" : "Đăng nhập với Google"}
    </Button>
  );
}

/** Google's own button (no client secret on the server). Google personalises it itself. */
function OfficialGoogleButton({ clientId, onCredential, text = "signin_with", className }: Omit<Props, "codeFlow">) {
  const ref = useRef<HTMLDivElement>(null);
  const callback = useRef(onCredential);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    callback.current = onCredential;
  }, [onCredential]);

  useEffect(() => {
    let cancelled = false;
    loadGoogleIdentity()
      .then((gis) => {
        const el = ref.current;
        if (cancelled || !el) return;
        gis.initialize({
          client_id: clientId,
          callback: (r) => callback.current(r.credential),
          ux_mode: "popup",
          cancel_on_tap_outside: true,
        });
        el.replaceChildren();
        gis.renderButton(el, {
          type: "standard",
          theme: "outline",
          size: "large",
          shape: "rectangular",
          text,
          logo_alignment: "center",
          width: Math.min(400, Math.max(200, Math.round(el.clientWidth))),
          locale: "vi",
        });
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [clientId, text]);

  if (failed) {
    return <p className="text-center text-xs text-muted-foreground">Không tải được nút Google. Kiểm tra kết nối mạng.</p>;
  }
  return <div ref={ref} className={cn("flex h-11 w-full justify-center [color-scheme:light]", className)} />;
}
