"use client";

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
    api<Me>("/auth/me").then((me) => {
      router.replace(me.role === "student" ? "/student" : "/lecturer");
    });
  }, [router]);
  return <p className="p-6 text-sm text-slate-500">Đang chuyển hướng…</p>;
}
