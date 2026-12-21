"use client";

import {
  CalendarDaysIcon,
  ChevronDownIcon,
  FileSpreadsheetIcon,
  HistoryIcon,
  HomeIcon,
  LayoutDashboardIcon,
  LogOutIcon,
  MenuIcon,
  PencilLineIcon,
  ScanFaceIcon,
  ShieldIcon,
  UserPlusIcon,
  UserRoundIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Emblem } from "@/components/Brand";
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
import { logout } from "@/lib/api";
import type { Me } from "@/lib/types";
import { useMe } from "@/lib/useMe";
import { cn } from "@/lib/utils";

const ROLE_LABEL: Record<string, string> = { admin: "Quản trị", lecturer: "Giảng viên", student: "Sinh viên" };
const SCHOOL = "Trường Đại học Công nghệ Kỹ thuật TP.HCM";

type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Active for these paths too (sub pages of the item). */
  match?: (path: string) => boolean;
};
type NavSection = { title: string; items: NavItem[] };

const TEACHING: NavSection = {
  title: "Giảng dạy",
  items: [
    {
      href: "/lecturer",
      label: "Lớp học của tôi",
      icon: LayoutDashboardIcon,
      match: (p) => p === "/lecturer" || p.startsWith("/lecturer/sessions") || /^\/lecturer\/classes\/\d/.test(p),
    },
    { href: "/lecturer/classes/new", label: "Tạo lớp thủ công", icon: PencilLineIcon },
    { href: "/lecturer/import", label: "Tạo lớp từ Excel", icon: FileSpreadsheetIcon },
  ],
};

// The student area is one page: the menu jumps to its sections.
const STUDENT: NavSection[] = [
  { title: "Trang cá nhân", items: [{ href: "/student", label: "Tổng quan", icon: HomeIcon }] },
  {
    title: "Tra cứu thông tin",
    items: [
      { href: "/student#lich-hoc", label: "Lịch học", icon: CalendarDaysIcon },
      { href: "/student#lich-su", label: "Lịch sử điểm danh", icon: HistoryIcon },
      { href: "/student#khuon-mat", label: "Khuôn mặt của tôi", icon: ScanFaceIcon },
      { href: "/student#tham-gia-lop", label: "Tham gia lớp", icon: UserPlusIcon },
    ],
  },
];

function sectionsFor(role: string): NavSection[] {
  if (role === "student") return STUDENT;
  if (role === "admin") {
    return [{ title: "Quản trị", items: [{ href: "/admin", label: "Quản trị hệ thống", icon: ShieldIcon }] }, TEACHING];
  }
  return [TEACHING];
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts.at(-2)?.[0] ?? "") + (parts.at(-1)?.[0] ?? "")).toUpperCase();
}

function subscribeHash(onChange: () => void): () => void {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

/** The URL hash (#lich-hoc), so the student menu can show which section was opened. */
function useHash(): string {
  return useSyncExternalStore(
    subscribeHash,
    () => window.location.hash,
    () => "",
  );
}

function isActive(item: NavItem, path: string, hash: string): boolean {
  const [base, anchor] = item.href.split("#");
  if (anchor !== undefined) return path === base && hash === `#${anchor}`;
  if (item.match) return item.match(path);
  if (path !== item.href) return false;
  // "Tổng quan" is active on the page itself, not while a section of it is open.
  return !hash || !sectionsFor("student").some((s) => s.items.some((i) => i.href === `${path}${hash}`));
}

function SideNav({ me, onNavigate }: { me: Me; onNavigate?: () => void }) {
  const path = usePathname();
  const hash = useHash();
  const home = me.role === "student" ? "/student" : me.role === "admin" ? "/admin" : "/lecturer";
  return (
    <div className="flex h-full flex-col bg-primary text-white">
      <Link
        href={home}
        onClick={onNavigate}
        className="flex flex-col items-center gap-2 px-5 pt-6 pb-5 text-center"
        aria-label="Trang chủ"
      >
        <span className="grid place-items-center rounded-full bg-white p-1.5 shadow-lg shadow-black/20">
          <Emblem size={64} />
        </span>
        <span className="text-[13px] font-bold tracking-[0.14em] text-white">HCMUTE</span>
        <span className="-mt-1.5 text-xs text-white/70">Điểm danh khuôn mặt</span>
      </Link>

      <div className="flex items-center gap-3 border-y border-white/15 px-5 py-4">
        <span className="grid size-12 shrink-0 place-items-center rounded-full bg-[#c4c9cf] text-white ring-2 ring-white/30">
          <UserRoundIcon className="size-7" />
        </span>
        <div className="min-w-0 flex-1 text-center leading-snug">
          <p className="truncate text-sm font-medium">{me.full_name}</p>
          <p className="truncate text-[13px] text-white/80">
            {ROLE_LABEL[me.role] ?? me.role}
            {me.student_code ? ` - ${me.student_code}` : ""}
          </p>
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto py-3" aria-label="Menu chính">
        {sectionsFor(me.role).map((section) => (
          <div key={section.title} className="px-3 pt-3 pb-1">
            <p className="px-3 pb-2 text-xs font-bold tracking-[0.06em] text-amber-400 uppercase">{section.title}</p>
            <ul className="space-y-0.5">
              {section.items.map((item) => {
                const active = isActive(item, path, hash);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={onNavigate}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "relative flex items-center gap-3 rounded-md px-3 py-2.5 text-[15px] text-white/90 transition-colors hover:bg-white/10 hover:text-white",
                        active && "bg-white/[0.06] font-medium text-amber-400 hover:text-amber-300",
                      )}
                    >
                      {active && <span className="absolute top-1.5 bottom-1.5 -left-3 w-1 rounded-r bg-amber-400" />}
                      <item.icon className="size-[18px] shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="border-t border-white/15 p-3">
        <button
          type="button"
          onClick={logout}
          className="flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-[15px] text-white/80 transition-colors hover:bg-white/10 hover:text-white"
        >
          <LogOutIcon className="size-[18px]" /> Đăng xuất
        </button>
      </div>
    </div>
  );
}

/** Phone and tablet: the same menu slides in from the left. */
function MobileNav({ me, open, onClose }: { me: Me; open: boolean; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [open, onClose]);

  return (
    <div className={cn("fixed inset-0 z-50 lg:hidden", !open && "pointer-events-none")} aria-hidden={!open}>
      <div
        className={cn("absolute inset-0 bg-black/45 transition-opacity", open ? "opacity-100" : "opacity-0")}
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Menu"
        className={cn(
          "absolute inset-y-0 left-0 w-[84vw] max-w-[300px] shadow-2xl transition-transform duration-300 ease-out",
          open ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <SideNav me={me} onNavigate={onClose} />
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label="Đóng menu"
          className="absolute top-3 right-3 grid size-9 place-items-center rounded-md text-white/80 hover:bg-white/10 hover:text-white"
          tabIndex={open ? 0 : -1}
        >
          <XIcon className="size-5" />
        </button>
      </div>
    </div>
  );
}

export function Shell({
  children,
  role,
}: {
  children: (me: Me) => ReactNode;
  role: "admin" | "lecturer" | "student" | "any";
}) {
  const { me, loading } = useMe();
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);

  if (loading || !me) {
    return (
      <div className="min-h-dvh lg:pl-[264px]">
        <div className="fixed inset-y-0 left-0 hidden w-[264px] bg-primary lg:block" />
        <div className="h-[62px] bg-primary" />
        <div className="mx-auto max-w-6xl space-y-4 px-4 py-8">
          <Skeleton className="h-11 w-72" />
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      </div>
    );
  }
  const allowed =
    role === "any" ? [me.role] : role === "lecturer" ? ["lecturer", "admin"] : role === "admin" ? ["admin"] : ["student"];
  if (!allowed.includes(me.role)) {
    return <p className="p-6 text-sm">Trang này không dành cho tài khoản của bạn.</p>;
  }

  return (
    <div className="min-h-dvh lg:pl-[264px]">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[264px] shadow-[4px_0_24px_-12px_rgb(0_0_0/0.35)] lg:block">
        <SideNav me={me} />
      </aside>
      <MobileNav me={me} open={menuOpen} onClose={() => setMenuOpen(false)} />

      <header className="sticky top-0 z-20 bg-primary text-white shadow-md lg:border-l lg:border-white/10">
        <div className="flex h-[62px] items-center gap-3 px-3 sm:px-6">
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-label="Mở menu"
            aria-expanded={menuOpen}
            className="grid size-10 shrink-0 place-items-center rounded-md hover:bg-white/10 lg:hidden"
          >
            <MenuIcon className="size-6" />
          </button>
          <span className="grid shrink-0 place-items-center rounded-full bg-white p-0.5 lg:hidden">
            <Emblem size={30} />
          </span>
          <p className="min-w-0 flex-1 truncate font-semibold tracking-wide text-white/90 uppercase">
            <span className="hidden text-[19px] md:inline lg:text-[22px]">{SCHOOL}</span>
            <span className="text-[15px] md:hidden">HCMUTE · Điểm danh</span>
          </p>
          {/* Not modal: a modal menu locks the page scroll (the header shifts by the scrollbar's
              width) and blocks the pointer everywhere else, so the side menu stops reacting. */}
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                className="h-10 gap-1.5 px-1.5 text-white hover:bg-white/10 hover:text-white"
                aria-label="Tài khoản"
              >
                <span className="grid size-9 place-items-center rounded-full bg-white/90 text-xs font-bold text-primary">
                  {initials(me.full_name)}
                </span>
                <ChevronDownIcon className="size-4 text-white/70" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              <DropdownMenuLabel>
                <div className="truncate font-medium">{me.full_name}</div>
                <div className="truncate text-xs font-normal text-muted-foreground">{me.email}</div>
                <div className="text-xs font-normal text-muted-foreground">
                  {ROLE_LABEL[me.role] ?? me.role}
                  {me.student_code ? ` · ${me.student_code}` : ""}
                </div>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={logout}>
                <LogOutIcon /> Đăng xuất
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      <main className="max-w-[1680px] px-3 py-4 pb-24 sm:px-5 sm:py-5 lg:px-6">
        <Reveal key={pathname} className="space-y-5">
          {children(me)}
        </Reveal>
      </main>
    </div>
  );
}
