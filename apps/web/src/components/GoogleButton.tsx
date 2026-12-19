"use client";

import { useEffect, useRef, useState } from "react";
import { loadGoogleIdentity } from "@/lib/google";
import { cn } from "@/lib/utils";

/** The official Google button. `onCredential` gets the ID token to send to the API. */
export function GoogleButton({
  clientId,
  onCredential,
  text = "signin_with",
  className,
}: {
  clientId: string;
  onCredential: (credential: string) => void;
  text?: "signin_with" | "continue_with";
  className?: string;
}) {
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
