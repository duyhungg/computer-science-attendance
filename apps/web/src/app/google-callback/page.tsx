"use client";

import { Loader2Icon } from "lucide-react";
import { useEffect, useRef } from "react";
import { finishGoogleSignIn } from "@/lib/googleRedirect";

/** Google sends the browser back here with a one-time code (see lib/googleRedirect). */
export default function GoogleCallbackPage() {
  const started = useRef(false); // a code works once: never trade it twice (StrictMode re-runs)
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void finishGoogleSignIn(new URLSearchParams(window.location.search));
  }, []);
  return (
    <main className="grid min-h-dvh place-items-center p-6 text-sm text-muted-foreground">
      <p className="flex items-center gap-2">
        <Loader2Icon className="size-4 animate-spin" /> Đang hoàn tất đăng nhập Google…
      </p>
    </main>
  );
}
