"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { RoundPanel } from "@/components/RoundPanel";
import { Shell } from "@/components/Shell";
import { Badge, Button, Card, ErrorText } from "@/components/ui";
import { api } from "@/lib/api";
import { STATUS_COLOR, STATUS_LABEL, formatTime } from "@/lib/labels";
import type { AttendanceRow, SessionOut, SuggestionOut } from "@/lib/types";

function SessionDetail({ sessionId }: { sessionId: string }) {
  const [sess, setSess] = useState<SessionOut | null>(null);
  const [rows, setRows] = useState<AttendanceRow[]>([]);
  const [suggestions, setSuggestions] = useState<SuggestionOut[]>([]);
  const [active, setActive] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      Promise.all([
        api<SessionOut>(`/sessions/${sessionId}`),
        api<AttendanceRow[]>(`/sessions/${sessionId}/attendance`),
        api<SuggestionOut[]>(`/sessions/${sessionId}/suggestions`),
      ])
        .then(([s, a, g]) => {
          setSess(s);
          setRows(a);
          setSuggestions(g);
          setActive((cur) => cur ?? s.rounds?.at(-1)?.id ?? null);
        })
        .catch((e: Error) => setError(e.message)),
    [sessionId],
  );

  useEffect(() => {
    load();
  }, [load]);

  async function run(fn: () => Promise<unknown>) {
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (!sess) return <ErrorText error={error} />;
  const closed = sess.status === "closed";
  const rounds = sess.rounds ?? [];
  const activeRound = rounds.find((r) => r.id === active);
  const nameOf = (id: number) => rows.find((r) => r.student_id === id)?.full_name ?? `#${id}`;
  const counts = rows.reduce<Record<string, number>>((acc, r) => {
    acc[r.status] = (acc[r.status] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <>
      <Link href={`/lecturer/classes/${sess.class_id}`} className="text-sm text-indigo-600">
        ← Về lớp
      </Link>
      <ErrorText error={error} />
      <Card
        title={`Buổi học ${formatTime(sess.started_at)}`}
        actions={
          !closed && (
            <div className="flex gap-2">
              <Button
                variant="secondary"
                onClick={() =>
                  run(async () => {
                    const r = await api<{ id: number }>(`/sessions/${sessionId}/rounds`, { method: "POST" });
                    setActive(r.id);
                  })
                }
              >
                + Lượt điểm danh mới
              </Button>
              <Button
                variant="danger"
                onClick={() => run(() => api(`/sessions/${sessionId}/close`, { method: "POST" }))}
              >
                Chốt buổi
              </Button>
            </div>
          )
        }
      >
        <div className="flex flex-wrap gap-2">
          {rounds.map((r) => (
            <button
              key={r.id}
              onClick={() => setActive(r.id)}
              className={`rounded-lg border px-3 py-1 text-sm ${
                active === r.id ? "border-indigo-600 bg-indigo-50" : "border-slate-200"
              }`}
            >
              Lượt {r.round_no} · {formatTime(r.taken_at)}
            </button>
          ))}
          {rounds.length === 0 && (
            <p className="text-sm text-slate-500">Bấm “Lượt điểm danh mới” để bắt đầu chụp ảnh.</p>
          )}
        </div>
        {closed && <p className="mt-2 text-sm text-slate-500">Buổi đã chốt lúc {formatTime(sess.closed_at)}.</p>}
      </Card>

      {activeRound && (
        <Card>
          <RoundPanel
            key={activeRound.id}
            round={activeRound}
            sessionClosed={closed}
            onConfirmed={() => void load()}
          />
        </Card>
      )}

      {suggestions.length > 0 && (
        <Card title="Đề xuất bổ sung (sinh viên đăng ký khuôn mặt muộn)">
          <ul className="divide-y text-sm">
            {suggestions.map((s) => (
              <li key={s.id} className="flex items-center justify-between py-2">
                <span>
                  {nameOf(s.student_id)} có thể xuất hiện ở lượt{" "}
                  {rounds.find((r) => r.id === s.round_id)?.round_no} (độ khớp {s.score.toFixed(2)})
                </span>
                <span className="flex gap-2">
                  <Button
                    onClick={() =>
                      run(() =>
                        api(`/suggestions/${s.id}/decision`, { method: "POST", body: JSON.stringify({ accept: true }) }),
                      )
                    }
                  >
                    Đúng
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() =>
                      run(() =>
                        api(`/suggestions/${s.id}/decision`, { method: "POST", body: JSON.stringify({ accept: false }) }),
                      )
                    }
                  >
                    Không phải
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card title="Kết quả buổi học">
        <div className="mb-3 flex flex-wrap gap-2">
          {Object.entries(counts).map(([k, v]) => (
            <Badge key={k} className={STATUS_COLOR[k] ?? "bg-slate-100"}>
              {STATUS_LABEL[k] ?? k}: {v}
            </Badge>
          ))}
        </div>
        <p className="mb-2 text-xs text-slate-500">Chỉ tính các lượt đã xác nhận. Sửa tay luôn được ưu tiên.</p>
        <table className="w-full text-sm">
          <thead className="text-left text-slate-500">
            <tr>
              <th className="py-2">Mã SV</th>
              <th>Họ tên</th>
              <th>Giờ vào</th>
              <th>Trạng thái</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((r) => (
              <tr key={r.student_id}>
                <td className="py-2">{r.student_code}</td>
                <td>{r.full_name}</td>
                <td>
                  {r.check_in_at ? `${formatTime(r.check_in_at)} (lượt ${r.first_seen_round_no})` : "–"}
                </td>
                <td>
                  <select
                    value={r.overridden ? r.status : ""}
                    disabled={closed}
                    onChange={(e) =>
                      run(() =>
                        api(`/sessions/${sessionId}/attendance`, {
                          method: "PATCH",
                          body: JSON.stringify({
                            items: [{ student_id: r.student_id, status: e.target.value || null }],
                          }),
                        }),
                      )
                    }
                    className={`rounded-md border px-2 py-1 ${STATUS_COLOR[r.status] ?? ""}`}
                  >
                    <option value="">{r.overridden ? "Tự động" : `${STATUS_LABEL[r.status]} (tự động)`}</option>
                    {Object.entries(STATUS_LABEL).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}

function WithParams() {
  const { id } = useParams<{ id: string }>();
  return <Shell role="lecturer">{() => <SessionDetail sessionId={id} />}</Shell>;
}

export default function SessionPage() {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-slate-500">Đang tải…</p>}>
      <WithParams />
    </Suspense>
  );
}
