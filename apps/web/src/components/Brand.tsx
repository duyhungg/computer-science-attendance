import Image from "next/image";
import { cn } from "@/lib/utils";

export const SCHOOL_NAME = "Trường Đại học Công nghệ Kỹ thuật TP.HCM";

/** The school's name on two lines, broken where it reads naturally. */
export function SchoolName({ className }: { className?: string }) {
  return (
    <p className={cn("leading-snug font-bold tracking-wide uppercase", className)}>
      Trường Đại học
      <br />
      Công nghệ Kỹ thuật TP.HCM
    </p>
  );
}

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
