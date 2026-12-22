"use client";

import { CheckIcon, SearchIcon, UserXIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { FaceTile, type FaceSheet } from "@/components/FaceTile";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { DetectionOut, RosterEntry } from "@/lib/types";
import { cn } from "@/lib/utils";

export function matchesQuery(s: RosterEntry, query: string): boolean {
  const q = query.trim().toLowerCase();
  return !q || s.student_code.toLowerCase().includes(q) || s.full_name.toLowerCase().includes(q);
}

export type ReviewFace = { detection: DetectionOut; student: RosterEntry; answer: "yes" | "no" | null };

/** Faces the AI is unsure about: the face next to the name, one tap to answer. */
export function ReviewFaces({
  faces,
  sheets,
  onAnswer,
}: {
  faces: ReviewFace[];
  sheets: Map<number, FaceSheet>;
  onAnswer: (face: ReviewFace, answer: "yes" | "no" | null) => void;
}) {
  if (faces.length === 0) return null;
  const left = faces.filter((f) => f.answer === null).length;
  return (
    <section className="space-y-2.5">
      <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold">
        Có phải các bạn này không?
        <Badge variant={left ? "warning" : "success"}>{left ? `còn ${left}` : "đã xem hết"}</Badge>
      </h3>
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {faces.map((f) => (
          <li
            key={f.detection.id}
            className={cn(
              "flex items-center gap-3 rounded-lg border p-2.5",
              f.answer === null && "border-amber-400 bg-amber-50",
              f.answer === "yes" && "border-primary/40 bg-accent/50",
              f.answer === "no" && "opacity-70",
            )}
          >
            <FaceTile detection={f.detection} sheets={sheets} className="w-20 shrink-0 rounded-md" />
            <div className="min-w-0 flex-1 space-y-2">
              <div>
                <p className="truncate text-sm font-medium">{f.student.full_name}</p>
                <p className="font-mono text-xs text-muted-foreground">{f.student.student_code}</p>
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant={f.answer === "yes" ? "default" : "outline"}
                  aria-pressed={f.answer === "yes"}
                  className="flex-1"
                  onClick={() => onAnswer(f, f.answer === "yes" ? null : "yes")}
                >
                  <CheckIcon /> Đúng
                </Button>
                <Button
                  size="sm"
                  variant={f.answer === "no" ? "secondary" : "outline"}
                  aria-pressed={f.answer === "no"}
                  className="flex-1"
                  onClick={() => onAnswer(f, f.answer === "no" ? null : "no")}
                >
                  <XIcon /> Không phải
                </Button>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

const FIRST = 12;

/** Faces nobody was recognised in: tap one and pick the student. */
export function UnknownFaces({
  faces,
  sheets,
  candidates,
  nameOf,
  onName,
}: {
  faces: DetectionOut[];
  sheets: Map<number, FaceSheet>;
  /** Students not marked present yet. */
  candidates: RosterEntry[];
  /** The student the lecturer gave this face, if any. */
  nameOf: (detectionId: number) => RosterEntry | undefined;
  onName: (detectionId: number, studentId: number | null) => void;
}) {
  const [all, setAll] = useState(false);
  const [picking, setPicking] = useState<DetectionOut | null>(null);
  if (faces.length === 0) return null;
  // The clearest faces first: those the lecturer can put a name to.
  const sorted = [...faces].sort((a, b) => b.quality - a.quality);
  const shown = all ? sorted : sorted.slice(0, FIRST);
  return (
    <section className="space-y-2.5">
      <div>
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          Mặt chưa nhận ra <Badge variant="secondary">{faces.length}</Badge>
        </h3>
        <p className="text-xs text-muted-foreground">Nhận ra ai thì bấm vào mặt để chọn tên. Không bắt buộc.</p>
      </div>
      <ul className="grid grid-cols-4 gap-2 sm:grid-cols-6 lg:grid-cols-8 xl:grid-cols-12">
        {shown.map((d) => {
          const student = nameOf(d.id);
          return (
            <li key={d.id}>
              <button
                type="button"
                aria-label={student ? `${student.full_name}, bấm để đổi` : "Chọn tên cho khuôn mặt này"}
                onClick={() => setPicking(d)}
                className={cn(
                  "relative block w-full overflow-hidden rounded-lg border-2 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                  student ? "border-primary" : "border-transparent hover:border-primary/40",
                )}
              >
                <FaceTile detection={d} sheets={sheets} />
                {student && (
                  <span className="absolute inset-x-0 bottom-0 truncate bg-primary px-1 py-0.5 text-center text-xs font-medium text-white">
                    {student.full_name.split(" ").at(-1)}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      {sorted.length > FIRST && (
        <Button variant="ghost" size="sm" onClick={() => setAll(!all)}>
          {all ? "Thu gọn" : `Xem thêm ${sorted.length - FIRST} mặt`}
        </Button>
      )}
      {picking && (
        <NamePicker
          face={picking}
          sheets={sheets}
          current={nameOf(picking.id)}
          candidates={candidates}
          onClose={() => setPicking(null)}
          onPick={(id) => {
            onName(picking.id, id);
            setPicking(null);
          }}
        />
      )}
    </section>
  );
}

function NamePicker({
  face,
  sheets,
  current,
  candidates,
  onPick,
  onClose,
}: {
  face: DetectionOut;
  sheets: Map<number, FaceSheet>;
  current: RosterEntry | undefined;
  candidates: RosterEntry[];
  onPick: (studentId: number | null) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const list = candidates.filter((s) => matchesQuery(s, query));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      {/* No focus on open: on a phone the keyboard would cover the list. */}
      <DialogContent className="max-h-[90dvh] grid-cols-[minmax(0,1fr)] grid-rows-[auto_auto_minmax(0,1fr)] p-4 sm:p-6" onOpenAutoFocus={(e) => e.preventDefault()}>
        <DialogHeader className="flex-row items-center gap-4 pr-8">
          <FaceTile detection={face} sheets={sheets} className="w-28 shrink-0 rounded-lg" />
          <div className="space-y-1.5">
            <DialogTitle>Đây là ai?</DialogTitle>
            <DialogDescription>Chọn một sinh viên chưa được đánh dấu có mặt.</DialogDescription>
          </div>
        </DialogHeader>
        <div className="space-y-2">
          {current && (
            <Button variant="outline" className="w-full" onClick={() => onPick(null)}>
              <UserXIcon /> Bỏ tên {current.full_name}
            </Button>
          )}
          <div className="relative">
            <SearchIcon className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input placeholder="Tìm tên hoặc MSSV" className="pl-9" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
        </div>
        <ul className="max-h-[45dvh] divide-y overflow-y-auto rounded-lg border">
          {list.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => onPick(s.id)}
                className="flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent"
              >
                <span className="w-20 shrink-0 font-mono text-xs text-muted-foreground">{s.student_code}</span>
                <span className="min-w-0 flex-1 truncate">{s.full_name}</span>
              </button>
            </li>
          ))}
          {list.length === 0 && <li className="p-4 text-center text-sm text-muted-foreground">Không có sinh viên phù hợp.</li>}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
