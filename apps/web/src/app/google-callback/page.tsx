"use client";

import { Loader2Icon } from "lucide-react";
import { useEffect } from "react";
import { GOOGLE_MESSAGE } from "@/components/GoogleButton";

/**
 * Google sends the sign-in popup back here with ?code&state (or ?error). Hand them to the page
 * that opened the popup (same origin only) and close. The code is useless without the
 * server's client secret, and the opener checks `state` before using it.
 */
export default function GoogleCallbackPage() {
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const opener = window.opener as Window | null;
    if (!opener) {
      // Opened directly (or the login tab is gone): nothing to hand the code to.
      window.location.replace("/login");
      return;
    }
    opener.postMessage(
      { type: GOOGLE_MESSAGE, code: q.get("code"), state: q.get("state"), error: q.get("error") },
      window.location.origin,
    );
    window.close();
  }, []);

  return (
    <main className="grid min-h-dvh place-items-center p-6 text-sm text-muted-foreground">
      <p className="flex items-center gap-2">
        <Loader2Icon className="size-4 animate-spin" /> Đang hoàn tất đăng nhập Google…
      </p>
    </main>
  );
}
