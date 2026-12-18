"use client";

import { useCallback, useEffect, useState } from "react";
import { Shell } from "@/components/Shell";
import { Badge, Button, Card, ErrorText } from "@/components/ui";
import { api } from "@/lib/api";
import { STATUS_COLOR, STATUS_LABEL, formatTime } from "@/lib/labels";
import type { MyAttendanceRow } from "@/lib/types";

type Consent = { version: string; accepted_at: string } | null;
type EnrollStatus = {
  enrolled: boolean;
  last_job: { id: number; status: string; message: string | null } | null;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function StudentHome() {
  const [consent, setConsent] = useState<Consent>(null);
  const [enrolled, setEnrolled] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [history, setHistory] = useState<MyAttendanceRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () =>
      Promise.all([
        api<Consent>("/students/me/consent"),
        api<EnrollStatus>("/students/me/face-enrollment"),
        api<MyAttendanceRow[]>("/students/me/attendance"),
      ]).then(([c, e, h]) => {
        setConsent(c);
        setEnrolled(e.enrolled);
        setHistory(h);
      }),
    [],
  );

  useEffect(() => {
    load().catch((e: Error) => setError(e.message));
  }, [load]);

  async function act(fn: () => Promise<unknown>, ok?: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      if (ok) setNotice(ok);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function enroll() {
    const fd = new FormData();
    files.forEach((f) => fd.append("files", f));
    await act(async () => {
      const job = await api<{ id: number }>("/students/me/face-enrollment", { method: "POST", body: fd });
      // The worker processes selfies in the background; wait up to ~2 minutes.
      for (let i = 0; i < 60; i++) {
        await sleep(2000);
        const st = await api<EnrollStatus>("/students/me/face-enrollment");
        if (st.last_job?.id === job.id && st.last_job.status !== "pending") {
          if (st.last_job.status === "failed") throw new Error(st.last_job.message ?? "Ảnh không hợp lệ");
          return;
        }
      }
      throw new Error("Hệ thống đang bận, bạn tải lại trang sau ít phút để xem kết quả.");
    }, "Đăng ký khuôn mặt thành công.");
    setFiles([]);
  }

  return (
    <>
      <ErrorText error={error} />
      {notice && <p className="rounded-lg bg-emerald-50 p-2 text-sm text-emerald-800">{notice}</p>}

      <Card title="Đăng ký khuôn mặt">
        {!consent ? (
          <div className="space-y-3 text-sm">
            <p>
              Hệ thống dùng ảnh khuôn mặt của bạn để điểm danh. Chỉ lưu đặc trưng khuôn mặt đã mã hóa, không lưu ảnh
              selfie. Bạn có thể rút đồng ý bất kỳ lúc nào; khi đó dữ liệu khuôn mặt bị xóa và bạn được điểm danh tay.
            </p>
            <Button disabled={busy} onClick={() => act(() => api("/students/me/consent", { method: "POST" }))}>
              Tôi đồng ý
            </Button>
          </div>
        ) : (
          <div className="space-y-3 text-sm">
            <p>
              Trạng thái:{" "}
              {enrolled ? (
                <Badge className="bg-emerald-100 text-emerald-800">Đã đăng ký</Badge>
              ) : (
                <Badge className="bg-amber-100 text-amber-800">Chưa đăng ký</Badge>
              )}
            </p>
            <p className="text-slate-600">
              Chụp 3 đến 5 ảnh selfie: nhìn thẳng, hơi quay trái, hơi quay phải. Đủ sáng, không đeo khẩu trang.
            </p>
            <input
              type="file"
              accept="image/*"
              capture="user"
              multiple
              onChange={(e) => setFiles((prev) => [...prev, ...Array.from(e.target.files ?? [])].slice(0, 5))}
            />
            <p>{files.length} ảnh đã chọn</p>
            <div className="flex gap-2">
              <Button disabled={busy || files.length < 3} onClick={() => void enroll()}>
                {busy ? "Đang xử lý…" : enrolled ? "Đăng ký lại" : "Gửi ảnh"}
              </Button>
              {files.length > 0 && (
                <Button variant="secondary" onClick={() => setFiles([])}>
                  Chọn lại
                </Button>
              )}
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  act(() => api("/students/me/consent", { method: "DELETE" }), "Đã rút đồng ý và xóa dữ liệu khuôn mặt.")
                }
              >
                Rút đồng ý
              </Button>
            </div>
          </div>
        )}
      </Card>

      <Card title="Lịch sử điểm danh">
        {history.length === 0 && <p className="text-sm text-slate-500">Chưa có buổi nào.</p>}
        <ul className="divide-y text-sm">
          {history.map((h) => (
            <li key={h.session_id} className="flex items-center justify-between gap-2 py-2">
              <span>
                {h.class_name} · {formatTime(h.started_at)}
                {h.check_in_at && h.status === "late" && (
                  <span className="text-slate-500"> (vào lúc {formatTime(h.check_in_at)})</span>
                )}
              </span>
              <span className="flex items-center gap-2">
                <Badge className={STATUS_COLOR[h.status] ?? "bg-slate-100"}>{STATUS_LABEL[h.status] ?? h.status}</Badge>
                {(h.status === "absent" || h.status === "late") && (
                  <button
                    className="text-indigo-600"
                    onClick={() => {
                      const reason = prompt("Lý do khiếu nại:");
                      if (reason)
                        void act(
                          () =>
                            api(`/students/me/attendance/${h.session_id}/appeals`, {
                              method: "POST",
                              body: JSON.stringify({ reason }),
                            }),
                          "Đã gửi khiếu nại.",
                        );
                    }}
                  >
                    Khiếu nại
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}

export default function StudentPage() {
  return <Shell role="student">{() => <StudentHome />}</Shell>;
}
