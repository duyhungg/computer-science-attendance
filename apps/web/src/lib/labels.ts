// All user-facing Vietnamese labels for enum values live here.
export const STATUS_LABEL: Record<string, string> = {
  present: "Có mặt",
  late: "Đi trễ",
  absent: "Vắng",
  excused: "Có phép",
  left_early: "Về sớm",
};

export const STATUS_COLOR: Record<string, string> = {
  present: "bg-emerald-100 text-emerald-800",
  late: "bg-amber-100 text-amber-800",
  absent: "bg-rose-100 text-rose-800",
  excused: "bg-sky-100 text-sky-800",
  left_early: "bg-orange-100 text-orange-800",
};

export const DECISION_LABEL: Record<string, string> = {
  matched: "Nhận diện",
  review: "Cần xác nhận",
  unknown: "Mặt lạ",
  low_quality: "Ảnh kém",
};

export const DECISION_STROKE: Record<string, string> = {
  matched: "#059669",
  review: "#d97706",
  unknown: "#e11d48",
  low_quality: "#94a3b8",
};

export const ROUND_STATUS_LABEL: Record<string, string> = {
  processing: "Đang xử lý",
  review: "Chờ xác nhận",
  confirmed: "Đã xác nhận",
};

export function formatTime(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "2-digit",
  });
}
