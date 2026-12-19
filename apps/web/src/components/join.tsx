"use client";

import {
  CheckIcon,
  CheckCheckIcon,
  Loader2Icon,
  SearchIcon,
  SendIcon,
  UserPlusIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { EmptyState, ErrorAlert } from "@/components/app";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { formatTime } from "@/lib/labels";
import type { ClassOut, JoinRequest, OpenClass } from "@/lib/types";

// ---------------------------------------------------------------- lecturer

/** Open the class to join requests and approve / reject them (ADR 0005). */
export function JoinRequestsTab({
  cls,
  onClassChange,
  onApproved,
  onPendingCount,
}: {
  cls: ClassOut;
  onClassChange: (c: ClassOut) => void;
  onApproved: () => void;
  onPendingCount: (n: number) => void;
}) {
  const [items, setItems] = useState<JoinRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(
    () =>
      api<JoinRequest[]>(`/classes/${cls.id}/join-requests?status=pending`)
        .then((r) => {
          setItems(r);
          onPendingCount(r.length);
        })
        .catch((e: Error) => setError(e.message)),
    [cls.id, onPendingCount],
  );
  useEffect(() => {
    void load();
  }, [load]);

  async function toggle(allow: boolean) {
    setBusy("toggle");
    try {
      const c = await api<ClassOut>(`/classes/${cls.id}`, { method: "PATCH", body: JSON.stringify({ allow_join_requests: allow }) });
      onClassChange(c);
      toast.success(allow ? "Sinh viên đã có thể tìm và xin tham gia lớp" : "Đã tắt nhận yêu cầu tham gia");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function decide(reqs: JoinRequest[], approve: boolean) {
    setBusy(reqs.length === 1 ? `r-${reqs[0].id}` : "all");
    let ok = 0;
    for (const r of reqs) {
      try {
        await api(`/join-requests/${r.id}/${approve ? "approve" : "reject"}`, { method: "POST" });
        ok++;
      } catch (e) {
        toast.error(`${r.student_code}: ${(e as Error).message}`);
      }
    }
    if (ok) toast.success(approve ? `Đã thêm ${ok} sinh viên vào lớp` : `Đã từ chối ${ok} yêu cầu`);
    if (ok && approve) onApproved();
    setBusy(null);
    await load();
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_1.6fr]">
      <Card>
        <CardHeader>
          <CardTitle>Cho phép xin tham gia</CardTitle>
          <CardDescription>
            Khi bật, sinh viên tìm thấy lớp này trong mục &ldquo;Tham gia lớp&rdquo; và gửi yêu cầu. Chỉ những người bạn duyệt mới
            vào lớp và được nhận diện khi điểm danh.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
            <Label htmlFor="allow-join" className="text-sm font-medium">
              {cls.allow_join_requests ? "Đang nhận yêu cầu" : "Đang tắt"}
            </Label>
            <Switch
              id="allow-join"
              checked={cls.allow_join_requests}
              disabled={busy === "toggle"}
              onCheckedChange={(v) => void toggle(v)}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>Yêu cầu chờ duyệt {items && items.length > 0 && `(${items.length})`}</CardTitle>
            {items && items.length > 1 && (
              <Button size="sm" disabled={busy !== null} onClick={() => void decide(items, true)}>
                {busy === "all" ? <Loader2Icon className="animate-spin" /> : <CheckCheckIcon />} Duyệt tất cả
              </Button>
            )}
          </div>
          <CardDescription>Kiểm tra MSSV và email trước khi duyệt, nhất là tài khoản dùng Gmail cá nhân.</CardDescription>
        </CardHeader>
        <CardContent>
          <ErrorAlert error={error} />
          {items === null && !error && <Skeleton className="h-24" />}
          {items?.length === 0 && (
            <EmptyState
              icon={UserPlusIcon}
              title="Không có yêu cầu nào"
              description={cls.allow_join_requests ? "Yêu cầu mới sẽ hiện ở đây." : "Bật nhận yêu cầu ở bên trái để sinh viên tự xin vào lớp."}
            />
          )}
          <ul className="divide-y">
            {items?.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">
                    <span className="font-mono text-xs text-muted-foreground">{r.student_code}</span> {r.full_name}
                  </div>
                  <div className="truncate text-xs text-muted-foreground">
                    {r.email} · {formatTime(r.created_at)}
                  </div>
                  {r.message && <p className="mt-1 text-xs italic">&ldquo;{r.message}&rdquo;</p>}
                </div>
                <div className="flex gap-1">
                  <Button size="sm" disabled={busy !== null} onClick={() => void decide([r], true)}>
                    {busy === `r-${r.id}` ? <Loader2Icon className="animate-spin" /> : <CheckIcon />} Duyệt
                  </Button>
                  <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void decide([r], false)}>
                    <XIcon /> Từ chối
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------- student

const STATE_BADGE: Record<string, { label: string; variant: "success" | "info" | "danger" }> = {
  enrolled: { label: "Đã tham gia", variant: "success" },
  pending: { label: "Chờ duyệt", variant: "info" },
  rejected: { label: "Bị từ chối", variant: "danger" },
};

/** Find a class that takes join requests and ask the lecturer to join it. */
export function JoinClassCard() {
  const [q, setQ] = useState("");
  const [items, setItems] = useState<OpenClass[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<number | null>(null);

  const load = useCallback(
    (query: string) =>
      api<OpenClass[]>(`/students/me/open-classes${query ? `?q=${encodeURIComponent(query)}` : ""}`)
        .then((r) => {
          setItems(r);
          setError(null);
        })
        .catch((e: Error) => setError(e.message)),
    [],
  );
  useEffect(() => {
    const t = setTimeout(() => void load(q.trim()), 300); // search as you type, debounced
    return () => clearTimeout(t);
  }, [q, load]);

  async function run(c: OpenClass, fn: () => Promise<unknown>, ok: string) {
    setBusy(c.id);
    try {
      await fn();
      toast.success(ok);
      await load(q.trim());
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <UsersIcon className="size-5 text-primary" /> Tham gia lớp
        </CardTitle>
        <CardDescription>Tìm lớp đang nhận thành viên và gửi yêu cầu; bạn vào lớp sau khi giảng viên duyệt.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="relative">
          <SearchIcon className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Tên lớp, mã học phần hoặc giảng viên"
            className="pl-9"
            maxLength={100}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <ErrorAlert error={error} />
        {items === null && !error && <Skeleton className="h-24" />}
        {items?.length === 0 && (
          <EmptyState
            icon={UsersIcon}
            title={q.trim() ? "Không tìm thấy lớp" : "Chưa có lớp nào nhận thành viên"}
            description="Lớp chỉ hiện ở đây khi giảng viên bật nhận yêu cầu tham gia."
          />
        )}
        <ul className="divide-y">
          {items?.map((c) => {
            const state = c.my_state ? STATE_BADGE[c.my_state] : null;
            return (
              <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">
                    {c.name} <span className="font-normal text-muted-foreground">· {c.course_code}</span>
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {c.lecturer_name} · Học kỳ {c.semester}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {state && <Badge variant={state.variant}>{state.label}</Badge>}
                  {c.my_state === "pending" && c.request_id !== null && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy !== null}
                      onClick={() =>
                        void run(c, () => api(`/students/me/join-requests/${c.request_id}`, { method: "DELETE" }), "Đã huỷ yêu cầu")
                      }
                    >
                      Huỷ
                    </Button>
                  )}
                  {(c.my_state === null || c.my_state === "rejected") && (
                    <Button
                      size="sm"
                      variant={c.my_state ? "outline" : "default"}
                      disabled={busy !== null}
                      onClick={() =>
                        void run(
                          c,
                          () => api(`/students/me/open-classes/${c.id}/join`, { method: "POST", body: JSON.stringify({}) }),
                          "Đã gửi yêu cầu, chờ giảng viên duyệt",
                        )
                      }
                    >
                      {busy === c.id ? <Loader2Icon className="animate-spin" /> : <SendIcon />}
                      {c.my_state ? "Gửi lại" : "Xin tham gia"}
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
