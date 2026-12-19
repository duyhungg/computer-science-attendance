"use client";

import {
  ChevronDownIcon,
  GraduationCapIcon,
  KeyRoundIcon,
  LayoutDashboardIcon,
  LogOutIcon,
  ScanFaceIcon,
  ShieldIcon,
  UploadIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { Reveal } from "@/components/motion";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { clearTokens } from "@/lib/api";
import type { Me } from "@/lib/types";
import { useMe } from "@/lib/useMe";
import { cn } from "@/lib/utils";

const ROLE_LABEL: Record<string, string> = { admin: "Quản trị", lecturer: "Giảng viên", student: "Sinh viên" };

const NAV = {
  lecturer: [
    { href: "/lecturer", label: "Lớp học", icon: LayoutDashboardIcon },
    { href: "/lecturer/import", label: "Tạo lớp từ Excel", icon: UploadIcon },
  ],
  student: [{ href: "/student", label: "Của tôi", icon: GraduationCapIcon }],
};
const ADMIN_NAV = { href: "/admin", label: "Quản trị", icon: ShieldIcon };

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts.at(-2)?.[0] ?? "") + (parts.at(-1)?.[0] ?? "")).toUpperCase();
}

export function Shell({
  children,
  role,
}: {
  children: (me: Me) => ReactNode;
  role: "admin" | "lecturer" | "student" | "any";
}) {
  const { me, loading } = useMe();
  const router = useRouter();
  const pathname = usePathname();

  const mustChange = me?.must_change_password && !pathname.startsWith("/account/password");
  useEffect(() => {
    if (mustChange) router.replace("/account/password");
  }, [mustChange, router]);

  if (loading || !me || mustChange) {
    return (
      <div className="mx-auto max-w-6xl space-y-4 px-4 py-8">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  const allowed =
    role === "any" ? [me.role] : role === "lecturer" ? ["lecturer", "admin"] : role === "admin" ? ["admin"] : ["student"];
  if (!allowed.includes(me.role)) {
    return <p className="p-6 text-sm">Trang này không dành cho tài khoản của bạn.</p>;
  }
  const home = me.role === "student" ? "/student" : me.role === "admin" ? "/admin" : "/lecturer";
  const nav = me.role === "student" ? NAV.student : me.role === "admin" ? [ADMIN_NAV, ...NAV.lecturer] : NAV.lecturer;

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-40 border-b bg-card/80 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-4 px-4">
          <Link href={home} className="flex items-center gap-2 font-semibold">
            <span className="grid size-8 place-items-center rounded-lg bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-sm">
              <ScanFaceIcon className="size-4.5" />
            </span>
            <span className="hidden sm:inline">Điểm danh</span>
          </Link>
          <nav className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
            {nav.map((item) => {
              const active = item.href === home ? pathname === item.href : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground",
                    active && "bg-accent font-medium text-accent-foreground",
                  )}
                >
                  <item.icon className="size-4" />
                  <span className="hidden sm:inline">{item.label}</span>
                </Link>
              );
            })}
          </nav>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="h-10 gap-2 px-2">
                <span className="grid size-8 place-items-center rounded-full bg-accent text-xs font-semibold text-accent-foreground">
                  {initials(me.full_name)}
                </span>
                <span className="hidden max-w-40 truncate text-sm md:inline">{me.full_name}</span>
                <ChevronDownIcon className="size-4 text-muted-foreground" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>
                <div className="font-medium">{me.full_name}</div>
                <div className="text-xs text-muted-foreground">
                  {ROLE_LABEL[me.role] ?? me.role}
                  {me.student_code ? ` · ${me.student_code}` : ""}
                </div>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => router.push("/account/password")}>
                <KeyRoundIcon /> Tài khoản & bảo mật
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => {
                  clearTokens();
                  router.push("/login");
                }}
              >
                <LogOutIcon /> Đăng xuất
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6 pb-24 sm:py-8">
        <Reveal key={pathname} className="space-y-6">
          {children(me)}
        </Reveal>
      </main>
    </div>
  );
}
