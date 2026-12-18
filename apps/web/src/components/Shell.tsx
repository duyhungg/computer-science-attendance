"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { clearTokens } from "@/lib/api";
import { useMe } from "@/lib/useMe";
import type { Me } from "@/lib/types";

export function Shell({
  children,
  role,
}: {
  children: (me: Me) => ReactNode;
  role: "lecturer" | "student";
}) {
  const { me, loading } = useMe();
  const router = useRouter();
  if (loading || !me) return <p className="p-6 text-sm text-slate-500">Đang tải…</p>;
  const allowed = role === "lecturer" ? ["lecturer", "admin"] : ["student"];
  if (!allowed.includes(me.role)) {
    return <p className="p-6 text-sm">Trang này không dành cho tài khoản của bạn.</p>;
  }
  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
          <Link href={role === "lecturer" ? "/lecturer" : "/student"} className="font-semibold">
            Điểm danh
          </Link>
          <div className="flex items-center gap-3 text-sm">
            <span className="text-slate-600">{me.full_name}</span>
            <button
              className="text-indigo-600"
              onClick={() => {
                clearTokens();
                router.push("/login");
              }}
            >
              Đăng xuất
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-5xl space-y-4 px-4 py-6">{children(me)}</main>
    </div>
  );
}
