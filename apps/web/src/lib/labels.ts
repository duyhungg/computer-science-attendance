// All user-facing Vietnamese labels for enum values live here.

export type Status = "present" | "late" | "left_early" | "excused" | "absent";

/** Fixed series order (stack order in charts, legend order everywhere). */
export const STATUS_ORDER: Status[] = ["present", "late", "left_early", "excused", "absent"];

export const STATUS_LABEL: Record<string, string> = {
  present: "Có mặt",
  late: "Đi trễ",
  absent: "Vắng",
  excused: "Có phép",
  left_early: "Về sớm",
};

/** Chart fill per status (CSS variables defined in globals.css, validated palette). */
export const STATUS_FILL: Record<Status, string> = {
  present: "var(--status-present)",
  late: "var(--status-late)",
  left_early: "var(--status-left-early)",
  excused: "var(--status-excused)",
  absent: "var(--status-absent)",
};

/** Badge styling per status: text never carries the series colour alone. */
export const STATUS_BADGE: Record<string, "success" | "warning" | "danger" | "info" | "accent" | "secondary"> = {
  present: "success",
  late: "warning",
  absent: "danger",
  excused: "info",
  left_early: "accent",
};

export const DECISION_LABEL: Record<string, string> = {
  matched: "Nhận diện",
  duplicate: "Trùng (ảnh khác)",
  review: "Cần xác nhận",
  unknown: "Mặt lạ",
  low_quality: "Ảnh kém",
};

export const DECISION_STROKE: Record<string, string> = {
  matched: "var(--decision-matched)",
  duplicate: "var(--decision-duplicate)",
  review: "var(--decision-review)",
  unknown: "var(--decision-unknown)",
  low_quality: "var(--decision-low-quality)",
};

export const ROUND_STATUS_LABEL: Record<string, string> = {
  processing: "Đang xử lý",
  review: "Chờ xác nhận",
  confirmed: "Đã xác nhận",
};

const TZ = "Asia/Ho_Chi_Minh";

export function formatTime(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString("vi-VN", {
    timeZone: TZ,
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "2-digit",
  });
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("vi-VN", { timeZone: TZ, day: "2-digit", month: "2-digit" });
}

export function formatClock(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Date(iso).toLocaleTimeString("vi-VN", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
}

/** Share of sessions attended (present, late or excused count as attended). */
export function attendanceRate(c: Record<string, number>): number | null {
  const total = STATUS_ORDER.reduce((n, k) => n + (c[k] ?? 0), 0);
  if (!total) return null;
  return ((c.present ?? 0) + (c.late ?? 0) + (c.excused ?? 0) + (c.left_early ?? 0)) / total;
}
