import Image from "next/image";
import { cn } from "@/lib/utils";

/** HCMUTE emblem (cropped from the school's official logo, hcmute.edu.vn/logo). */
export function Emblem({ size = 36, className }: { size?: number; className?: string }) {
  return (
    <Image
      src="/hcmute-emblem.png"
      alt="Logo Trường Đại học Công nghệ Kỹ thuật TP.HCM (HCMUTE)"
      width={size}
      height={size}
      priority
      className={cn("shrink-0", className)}
    />
  );
}

/** Emblem + app name, as in the school site's header: blue wordmark on white. */
export function Brand({ compact = false, inverted = false }: { compact?: boolean; inverted?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <span className={cn("grid place-items-center rounded-full", inverted && "bg-white p-1")}>
        <Emblem size={inverted ? 34 : 36} />
      </span>
      <span className={cn("flex flex-col leading-none", compact && "hidden sm:flex")}>
        <span
          className={cn(
            "text-[11px] font-bold uppercase tracking-[0.08em]",
            inverted ? "text-white/80" : "text-primary/80",
          )}
        >
          HCMUTE
        </span>
        <span
          className={cn("mt-1 text-[15px] font-bold tracking-[-0.02em]", inverted ? "text-white" : "text-primary")}
        >
          Điểm danh khuôn mặt
        </span>
      </span>
    </span>
  );
}
