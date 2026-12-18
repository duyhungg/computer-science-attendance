"use client";

import { useCallback, useEffect, useState } from "react";
import { PhotoWithBoxes } from "@/components/PhotoWithBoxes";
import { Badge, Button, ErrorText } from "@/components/ui";
import { api } from "@/lib/api";
import { DECISION_LABEL, DECISION_STROKE, ROUND_STATUS_LABEL, formatTime } from "@/lib/labels";
import type { RoundOut, RoundResult } from "@/lib/types";

export function RoundPanel({
  round,
  sessionClosed,
  onConfirmed,
}: {
  round: RoundOut;
  sessionClosed: boolean;
  onConfirmed: () => void;
}) {
  const [result, setResult] = useState<RoundResult | null>(null);
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () =>
      api<RoundResult>(`/rounds/${round.id}/result`)
        .then((r) => {
          setResult(r);
          if (r.round.status !== "processing") setChecked(new Set(r.proposed_present_ids));
        })
        .catch((e: Error) => setError(e.message)),
    [round.id],
  );

  useEffect(() => {
    load();
  }, [load]);

  // Poll every 2 s while photos are being processed.
  const polling = result?.round.status === "processing" && result.photos.length > 0;
  useEffect(() => {
    if (!polling) return;
    const t = setInterval(() => load(), 2000);
    return () => clearInterval(t);
  }, [polling, load]);

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    setError(null);
    try {
      for (const f of Array.from(files)) {
        const fd = new FormData();
        fd.append("file", f);
        await api(`/rounds/${round.id}/photos`, { method: "POST", body: fd });
      }
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await api(`/rounds/${round.id}/confirm`, {
        method: "POST",
        body: JSON.stringify({ present_student_ids: Array.from(checked) }),
      });
      await load();
      onConfirmed();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!result) return <p className="text-sm text-slate-500">Đang tải…</p>;
  const status = result.round.status;
  const editable = status === "review" && !sessionClosed;
  const review = new Set(result.needs_review_ids);
  const prev = new Set(result.previously_seen_ids);
  const unknownCount = result.detections.filter((d) => d.decision === "unknown").length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">Lượt {result.round.round_no}</span>
        <span className="text-slate-500">{formatTime(result.round.taken_at)}</span>
        <Badge className="bg-slate-100">{ROUND_STATUS_LABEL[status] ?? status}</Badge>
      </div>

      {status !== "confirmed" && !sessionClosed && (
        <label className="block rounded-lg border-2 border-dashed border-slate-300 p-4 text-center text-sm hover:bg-slate-50">
          {busy ? "Đang tải ảnh lên…" : "Chụp hoặc chọn ảnh lớp (có thể nhiều ảnh, mỗi ảnh một khu vực)"}
          <input
            type="file"
            accept="image/*"
            capture="environment"
            multiple
            className="hidden"
            disabled={busy}
            onChange={(e) => void upload(e.target.files)}
          />
        </label>
      )}
      <ErrorText error={error} />

      {result.photos.map((p) =>
        p.url && p.width && p.height ? (
          <PhotoWithBoxes
            key={p.id}
            url={p.url}
            width={p.width}
            height={p.height}
            detections={result.detections.filter((d) => d.photo_id === p.id)}
            roster={result.roster}
          />
        ) : (
          <p key={p.id} className="text-sm text-slate-500">
            Ảnh #{p.id}: {p.status === "failed" ? `lỗi (${p.error})` : "đang xử lý…"}
          </p>
        ),
      )}

      {result.detections.length > 0 && (
        <div className="flex flex-wrap gap-3 text-xs">
          {Object.entries(DECISION_LABEL).map(([k, v]) => (
            <span key={k} className="flex items-center gap-1">
              <span className="inline-block h-3 w-3 rounded-sm" style={{ background: DECISION_STROKE[k] }} />
              {v}: {result.detections.filter((d) => d.decision === k).length}
            </span>
          ))}
        </div>
      )}
      {unknownCount > 0 && (
        <p className="text-xs text-slate-500">
          Mặt lạ được giữ lại để đối chiếu nếu sinh viên đăng ký khuôn mặt sau.
        </p>
      )}

      {status !== "processing" && (
        <div>
          <p className="mb-2 text-sm text-slate-600">
            Tích những sinh viên có mặt trong lượt này. Ô viền vàng là AI chưa chắc chắn, hãy kiểm tra.
          </p>
          <ul className="grid gap-1 sm:grid-cols-2">
            {result.roster.map((s) => (
              <li
                key={s.id}
                className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${
                  review.has(s.id) ? "border-amber-400 bg-amber-50" : "border-slate-200"
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked.has(s.id)}
                  disabled={!editable}
                  onChange={(e) => {
                    const next = new Set(checked);
                    if (e.target.checked) next.add(s.id);
                    else next.delete(s.id);
                    setChecked(next);
                  }}
                />
                <span className="w-20 text-slate-500">{s.student_code}</span>
                <span className="flex-1">{s.full_name}</span>
                {result.round.round_no > 1 && checked.has(s.id) && !prev.has(s.id) && (
                  <Badge className="bg-indigo-100 text-indigo-800">mới</Badge>
                )}
                {!s.has_face && <Badge className="bg-slate-100 text-slate-600">chưa đăng ký mặt</Badge>}
              </li>
            ))}
          </ul>
          {editable && (
            <Button className="mt-3" onClick={() => void confirm()} disabled={busy}>
              Xác nhận lượt {result.round.round_no} ({checked.size} có mặt)
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
