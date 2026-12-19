"use client";

import { Loader2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { api, hasToken } from "@/lib/api";
import type { Me } from "@/lib/types";

export default function Home() {
  const router = useRouter();
  useEffect(() => {
    if (!hasToken()) {
      router.replace("/login");
      return;
    }
    api<Me>("/auth/me")
      .then((me) => {
        if (me.must_change_password) router.replace("/account/password");
        else router.replace(me.role === "student" ? "/student" : me.role === "admin" ? "/admin" : "/lecturer");
      })
      .catch(() => router.replace("/login"));
  }, [router]);
  return (
    <div className="grid min-h-dvh place-items-center text-sm text-muted-foreground">
      <Loader2Icon className="size-5 animate-spin" />
    </div>
  );
}
