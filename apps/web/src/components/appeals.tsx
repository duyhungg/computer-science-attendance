"use client";

import { CheckIcon, ChevronRightIcon, Loader2Icon, MessageSquareWarningIcon, XIcon } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { ErrorAlert, StatusBadge } from "@/components/app";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { STATUS_LABEL, formatTime } from "@/lib/labels";
import type { AppealView } from "@/lib/types";
import { cn } from "@/lib/utils";

export const APPEAL_STATE: Record<string, { label: string; variant: "info" | "success" | "danger" }> = {
  pending: { label: "Chờ xử lý", variant: "info" },
  accepted: { label: "Đã chấp nhận", variant: "success" },
  rejected: { label: "Đã từ chối", variant: "danger" },
};

/** What an accepted appeal can grant: never worse than the computed result. */
const GRANTS = ["present", "late", "excused", "left_early"] as const;

type Decision = { appeal: AppealView; accept: boolean } | null;

function ResolveDialog({ decision, onClose, onDone }: { decision: Decision; onClose: () => void; onDone: () => void }) {
  return (
    <Dialog open={!!decision} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        {decision && (
          <ResolveForm key={`${decision.appeal.id}-${decision.accept}`} decision={decision} onClose={onClose} onDone={onDone} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ResolveForm({ decision, onClose, onDone }: { decision: NonNullable<Decision>; onClose: () => void; onDone: () => void }) {
  const { appeal, accept } = decision;
  const [grant, setGrant] = useState<(typeof GRANTS)[number]>("present");
  const [response, setResponse] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await api(`/appeals/${appeal.id}/resolve`, {
        method: "POST",
        body: JSON.stringify({ accept, new_status: accept ? grant : null, response: response.trim() || null }),
      });
      toast.success(accept ? `Đã chấp nhận: ${appeal.full_name} → ${STATUS_LABEL[grant]}` : "Đã từ chối khiếu nại");
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{accept ? "Chấp nhận khiếu nại" : "Từ chối khiếu nại"}</DialogTitle>
        <DialogDescription>
          {appeal.student_code} · {appeal.full_name} · {appeal.class_name}, buổi {formatTime(appeal.session_started_at)}
        </DialogDescription>
      </DialogHeader>
      <blockquote className="rounded-lg border-l-4 bg-muted/50 px-3 py-2 text-sm italic">{appeal.reason}</blockquote>
      {accept && (
        <div className="space-y-2">
          <Label>Trạng thái mới (ghi đè kết quả, kể cả khi buổi đã chốt)</Label>
          <div className="flex flex-wrap gap-2">
            {GRANTS.map((g) => (
              <Button key={g} type="button" size="sm" variant={grant === g ? "default" : "outline"} onClick={() => setGrant(g)}>
                {STATUS_LABEL[g]}
              </Button>
            ))}
          </div>
        </div>
      )}
      <div className="space-y-2">
        <Label htmlFor="appeal-response">Phản hồi cho sinh viên (tuỳ chọn)</Label>
        <Textarea
          id="appeal-response"
          rows={3}
          maxLength={1000}
          placeholder={accept ? "Ví dụ: Thầy đã kiểm tra lại ảnh lượt 2." : "Ví dụ: Không thấy em trong ảnh của cả hai lượt."}
          value={response}
          onChange={(e) => setResponse(e.target.value)}
        />
      </div>
      <ErrorAlert error={error} />
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          Huỷ
        </Button>
        <Button variant={accept ? "default" : "destructive"} disabled={busy} onClick={() => void submit()}>
          {busy ? <Loader2Icon className="animate-spin" /> : accept ? <CheckIcon /> : <XIcon />}
          {accept ? "Chấp nhận" : "Từ chối"}
        </Button>
      </DialogFooter>
    </>
  );
}

function AppealList({ items, showSession, onResolved }: { items: AppealView[]; showSession?: boolean; onResolved: () => void }) {
  const [decision, setDecision] = useState<Decision>(null);
  return (
    <>
      <ul className="divide-y">
        {items.map((a) => {
          const state = APPEAL_STATE[a.status];
          return (
            <li key={a.id} className="space-y-2 py-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs text-muted-foreground">{a.student_code}</span>
                <span className="font-medium">{a.full_name}</span>
                {a.current_status && <StatusBadge status={a.current_status} />}
                {state && <Badge variant={state.variant}>{state.label}</Badge>}
                <span className="ml-auto text-xs text-muted-foreground">{formatTime(a.created_at)}</span>
              </div>
              {showSession && (
                <Link
                  href={`/lecturer/sessions/${a.session_id}`}
                  className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                >
                  {a.class_name} · buổi {formatTime(a.session_started_at)} <ChevronRightIcon className="size-3" />
                </Link>
              )}
              <p className="text-muted-foreground italic">&ldquo;{a.reason}&rdquo;</p>
              {a.response && <p className="text-xs">Phản hồi: {a.response}</p>}
              {a.status === "pending" && (
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => setDecision({ appeal: a, accept: true })}>
                    <CheckIcon /> Chấp nhận
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setDecision({ appeal: a, accept: false })}>
                    <XIcon /> Từ chối
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <ResolveDialog
        decision={decision}
        onClose={() => setDecision(null)}
        onDone={() => {
          setDecision(null);
          onResolved();
        }}
      />
    </>
  );
}

/** Appeals of one session (session page). Hidden when there are none. */
export function SessionAppeals({ sessionId, onChanged }: { sessionId: string; onChanged: () => void }) {
  const [items, setItems] = useState<AppealView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    () =>
      api<AppealView[]>(`/sessions/${sessionId}/appeals`)
        .then(setItems)
        .catch((e: Error) => setError(e.message)),
    [sessionId],
  );
  useEffect(() => {
    void load();
  }, [load]);
  if (!error && !items?.length) return null;
  const pending = items?.filter((a) => a.status === "pending").length ?? 0;
  return (
    <Card className={cn(pending > 0 && "border-amber-300")}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <MessageSquareWarningIcon className="size-5 text-amber-600" /> Khiếu nại {pending > 0 && `(${pending} chờ xử lý)`}
        </CardTitle>
        <CardDescription>Chấp nhận khiếu nại sẽ ghi đè trạng thái của sinh viên, kể cả khi buổi đã chốt.</CardDescription>
      </CardHeader>
      <CardContent>
        <ErrorAlert error={error} />
        {items && (
          <AppealList
            items={items}
            onResolved={() => {
              void load();
              onChanged();
            }}
          />
        )}
      </CardContent>
    </Card>
  );
}

/** Pending appeals across the lecturer's classes (dashboard). Hidden when there are none. */
export function PendingAppeals({ onReady }: { onReady?: () => void }) {
  const [items, setItems] = useState<AppealView[] | null>(null);
  const load = useCallback(
    () =>
      api<AppealView[]>("/appeals?status=pending")
        .then(setItems)
        .catch(() => setItems([]))
        .finally(() => onReady?.()),
    [onReady],
  );
  useEffect(() => {
    void load();
  }, [load]);
  if (!items?.length) return null;
  return (
    <Card className="border-amber-300">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <MessageSquareWarningIcon className="size-5 text-amber-600" /> Khiếu nại chờ xử lý ({items.length})
        </CardTitle>
        <CardDescription>Sinh viên khiếu nại kết quả điểm danh. Xử lý trong vòng 48 giờ.</CardDescription>
      </CardHeader>
      <CardContent>
        <AppealList items={items} showSession onResolved={() => void load()} />
      </CardContent>
    </Card>
  );
}
