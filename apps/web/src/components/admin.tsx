"use client";

import {
  CopyIcon,
  KeyRoundIcon,
  Loader2Icon,
  LockIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  UnlockIcon,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { ErrorAlert } from "@/components/app";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";
import { formatTime } from "@/lib/labels";
import type { AdminClass, AdminUser, AdminUserPage, AuditLogEntry, AuditLogPage } from "@/lib/types";
import { cn } from "@/lib/utils";

const ROLE_LABEL: Record<string, string> = { admin: "Quản trị", lecturer: "Giảng viên", student: "Sinh viên" };

/** Search as you type without a request per key stroke. */
function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="relative w-full max-w-sm">
      <SearchIcon className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input placeholder={placeholder} className="pl-9" maxLength={100} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function randomPassword(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

/** A temporary password is shown once: copy it and hand it over. */
function PasswordDialog({ shown, onClose }: { shown: { who: string; password: string } | null; onClose: () => void }) {
  return (
    <Dialog open={!!shown} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Mật khẩu tạm thời</DialogTitle>
          <DialogDescription>
            Gửi cho {shown?.who}. Mật khẩu chỉ hiện một lần; người dùng phải đổi mật khẩu khi đăng nhập.
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-2 rounded-lg border bg-muted/50 p-3 font-mono text-lg tracking-wider">
          <span className="flex-1 select-all">{shown?.password}</span>
          <Button
            size="icon"
            variant="ghost"
            aria-label="Sao chép"
            onClick={() => shown && void navigator.clipboard.writeText(shown.password).then(() => toast.success("Đã sao chép"))}
          >
            <CopyIcon />
          </Button>
        </div>
        <DialogFooter>
          <Button onClick={onClose}>Xong</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CreateUserDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (who: string, password: string) => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>{open && <CreateUserForm onClose={onClose} onCreated={onCreated} />}</DialogContent>
    </Dialog>
  );
}

function CreateUserForm({ onClose, onCreated }: { onClose: () => void; onCreated: (who: string, password: string) => void }) {
  const [role, setRole] = useState<"lecturer" | "admin" | "student">("lecturer");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const password = randomPassword();
    try {
      await api("/admin/users", {
        method: "POST",
        body: JSON.stringify({
          email: email.trim(),
          full_name: name.trim(),
          role,
          student_code: role === "student" ? code.trim() : null,
          password,
          must_change_password: true,
        }),
      });
      onCreated(`${name.trim()} (${email.trim()})`, password);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <DialogHeader>
        <DialogTitle>Tạo tài khoản</DialogTitle>
        <DialogDescription>Hệ thống tạo mật khẩu tạm thời; người dùng đổi mật khẩu ở lần đăng nhập đầu, hoặc đăng nhập bằng Google cùng email.</DialogDescription>
      </DialogHeader>
      <div className="space-y-2">
        <Label>Vai trò</Label>
        <div className="flex gap-2">
          {(["lecturer", "admin", "student"] as const).map((r) => (
            <Button key={r} type="button" size="sm" variant={role === r ? "default" : "outline"} onClick={() => setRole(r)}>
              {ROLE_LABEL[r]}
            </Button>
          ))}
        </div>
      </div>
      <div className="space-y-2">
        <Label htmlFor="new-email">Email</Label>
        <Input id="new-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="new-name">Họ và tên</Label>
        <Input id="new-name" required minLength={2} value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      {role === "student" && (
        <div className="space-y-2">
          <Label htmlFor="new-code">Mã số sinh viên</Label>
          <Input id="new-code" required pattern="[A-Za-z0-9._\-]{3,50}" value={code} onChange={(e) => setCode(e.target.value)} />
        </div>
      )}
      <ErrorAlert error={error} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Huỷ
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? <Loader2Icon className="animate-spin" /> : <PlusIcon />} Tạo tài khoản
        </Button>
      </DialogFooter>
    </form>
  );
}

// ---------------------------------------------------------------- accounts

const PAGE = 50;

export function UsersTab({ meId }: { meId: number }) {
  const [q, setQ] = useState("");
  const [role, setRole] = useState<string>("");
  const query = useDebounced(q);
  const [page, setPage] = useState<AdminUserPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [shown, setShown] = useState<{ who: string; password: string } | null>(null);

  const load = useCallback(
    (offset = 0) => {
      const params = new URLSearchParams({ offset: String(offset), limit: String(PAGE) });
      if (query.trim()) params.set("q", query.trim());
      if (role) params.set("role", role);
      return api<AdminUserPage>(`/admin/users?${params}`)
        .then((p) => {
          setPage((cur) => (offset && cur ? { total: p.total, items: [...cur.items, ...p.items] } : p));
          setError(null);
        })
        .catch((e: Error) => setError(e.message));
    },
    [query, role],
  );
  useEffect(() => {
    void load();
  }, [load]);

  async function act(fn: () => Promise<unknown>, ok: string) {
    try {
      await fn();
      toast.success(ok);
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  function patch(u: AdminUser, body: object, ok: string) {
    return act(() => api(`/admin/users/${u.id}`, { method: "PATCH", body: JSON.stringify(body) }), ok);
  }

  async function reset(u: AdminUser) {
    if (!window.confirm(`Đặt lại mật khẩu cho ${u.full_name}? Mật khẩu cũ và các phiên đăng nhập sẽ hết hiệu lực.`)) return;
    try {
      const r = await api<{ password: string }>(`/admin/users/${u.id}/reset-password`, { method: "POST" });
      setShown({ who: `${u.full_name} (${u.email})`, password: r.password });
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <Card>
      <CardHeader className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Tài khoản {page && <span className="text-sm font-normal text-muted-foreground">({page.total})</span>}</CardTitle>
          <Button size="sm" onClick={() => setCreating(true)}>
            <PlusIcon /> Tạo tài khoản
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SearchBox value={q} onChange={setQ} placeholder="Email, họ tên hoặc MSSV" />
          <div className="flex gap-1">
            {["", "lecturer", "student", "admin"].map((r) => (
              <Button key={r || "all"} size="sm" variant={role === r ? "secondary" : "ghost"} onClick={() => setRole(r)}>
                {r ? ROLE_LABEL[r] : "Tất cả"}
              </Button>
            ))}
          </div>
        </div>
      </CardHeader>
      <CardContent className="px-2 sm:px-5">
        <ErrorAlert error={error} />
        {!page && !error && <Skeleton className="h-48" />}
        {page && (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Họ tên</TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead>Vai trò</TableHead>
                  <TableHead>Trạng thái</TableHead>
                  <TableHead className="w-10" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {page.items.map((u) => (
                  <TableRow key={u.id} className={cn(!u.is_active && "opacity-60")}>
                    <TableCell>
                      <div className="font-medium">{u.full_name}</div>
                      {u.student_code && <div className="font-mono text-xs text-muted-foreground">{u.student_code}</div>}
                    </TableCell>
                    <TableCell className="max-w-56 truncate">{u.email}</TableCell>
                    <TableCell>{ROLE_LABEL[u.role] ?? u.role}</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {u.is_active ? <Badge variant="success">Hoạt động</Badge> : <Badge variant="danger">Đã khoá</Badge>}
                        {u.google_linked && <Badge variant="secondary">Google</Badge>}
                        {u.must_change_password && <Badge variant="warning">Chờ đổi mật khẩu</Badge>}
                      </div>
                    </TableCell>
                    <TableCell>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button size="icon" variant="ghost" className="size-8" aria-label={`Thao tác với ${u.full_name}`}>
                            <MoreHorizontalIcon />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem
                            onSelect={() => {
                              const name = window.prompt("Họ và tên mới", u.full_name)?.trim();
                              if (name && name !== u.full_name) void patch(u, { full_name: name }, "Đã đổi tên");
                            }}
                          >
                            <PencilIcon /> Đổi tên
                          </DropdownMenuItem>
                          {u.id !== meId && (
                            <>
                              <DropdownMenuItem onSelect={() => void reset(u)}>
                                <KeyRoundIcon /> Đặt lại mật khẩu
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              {u.is_active ? (
                                <DropdownMenuItem
                                  className="text-destructive"
                                  onSelect={() => {
                                    if (window.confirm(`Khoá tài khoản ${u.full_name}? Người dùng bị đăng xuất ngay.`)) {
                                      void patch(u, { is_active: false }, "Đã khoá tài khoản");
                                    }
                                  }}
                                >
                                  <LockIcon /> Khoá tài khoản
                                </DropdownMenuItem>
                              ) : (
                                <DropdownMenuItem onSelect={() => void patch(u, { is_active: true }, "Đã mở khoá")}>
                                  <UnlockIcon /> Mở khoá
                                </DropdownMenuItem>
                              )}
                            </>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {page.items.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">Không tìm thấy tài khoản.</p>}
            {page.items.length < page.total && (
              <div className="pt-3 text-center">
                <Button variant="outline" size="sm" onClick={() => void load(page.items.length)}>
                  Xem thêm ({page.total - page.items.length})
                </Button>
              </div>
            )}
          </div>
        )}
      </CardContent>
      <CreateUserDialog
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(who, password) => {
          setCreating(false);
          setShown({ who, password });
          void load();
        }}
      />
      <PasswordDialog shown={shown} onClose={() => setShown(null)} />
    </Card>
  );
}

// ---------------------------------------------------------------- classes

export function ClassesTab() {
  const [q, setQ] = useState("");
  const query = useDebounced(q);
  const [items, setItems] = useState<AdminClass[] | null>(null);
  const [lecturers, setLecturers] = useState<AdminUser[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      api<AdminClass[]>(`/admin/classes${query.trim() ? `?q=${encodeURIComponent(query.trim())}` : ""}`)
        .then(setItems)
        .catch((e: Error) => setError(e.message)),
    [query],
  );
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    api<AdminUserPage>("/admin/users?role=lecturer&limit=100")
      .then((p) => setLecturers(p.items.filter((u) => u.is_active)))
      .catch(() => setLecturers([]));
  }, []);

  async function move(c: AdminClass, lecturerId: number) {
    const to = lecturers.find((l) => l.id === lecturerId);
    if (!to || !window.confirm(`Chuyển lớp ${c.name} cho ${to.full_name}? Giảng viên cũ sẽ không còn thấy lớp này.`)) return;
    try {
      await api(`/admin/classes/${c.id}`, { method: "PATCH", body: JSON.stringify({ lecturer_id: lecturerId }) });
      toast.success("Đã đổi giảng viên");
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <Card>
      <CardHeader className="space-y-3">
        <CardTitle>Lớp học {items && <span className="text-sm font-normal text-muted-foreground">({items.length})</span>}</CardTitle>
        <CardDescription>Đổi giảng viên phụ trách khi phân công lại; dữ liệu điểm danh của lớp được giữ nguyên.</CardDescription>
        <SearchBox value={q} onChange={setQ} placeholder="Tên lớp, mã học phần hoặc giảng viên" />
      </CardHeader>
      <CardContent className="px-2 sm:px-5">
        <ErrorAlert error={error} />
        {!items && !error && <Skeleton className="h-48" />}
        {items && (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Lớp</TableHead>
                  <TableHead>Học kỳ</TableHead>
                  <TableHead className="text-right">Sinh viên</TableHead>
                  <TableHead>Giảng viên</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell>
                      <div className="font-medium">{c.name}</div>
                      <div className="text-xs text-muted-foreground">{c.course_code}</div>
                    </TableCell>
                    <TableCell>{c.semester}</TableCell>
                    <TableCell className="text-right tabular-nums">{c.students}</TableCell>
                    <TableCell>
                      <select
                        aria-label={`Giảng viên của ${c.name}`}
                        className="h-9 w-full min-w-40 rounded-md border border-input bg-transparent px-2 text-sm shadow-xs focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
                        value={c.lecturer_id}
                        onChange={(e) => void move(c, Number(e.target.value))}
                      >
                        {!lecturers.some((l) => l.id === c.lecturer_id) && <option value={c.lecturer_id}>{c.lecturer_name}</option>}
                        {lecturers.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.full_name}
                          </option>
                        ))}
                      </select>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {items.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">Không có lớp nào.</p>}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------- audit log

const ACTION_LABEL: Record<string, string> = {
  create: "Tạo",
  update: "Sửa",
  delete: "Xoá",
  enroll: "Thêm vào lớp",
  override: "Sửa điểm danh",
  close: "Chốt buổi",
  resolve_appeal: "Xử lý khiếu nại",
  appeal: "Gửi khiếu nại",
  reset_password: "Đặt lại mật khẩu",
  change_password: "Đổi mật khẩu",
  change_lecturer: "Đổi giảng viên",
  link_google: "Liên kết Google",
  signup_google: "Đăng ký bằng Google",
  join_request: "Xin vào lớp",
  approve_join: "Duyệt vào lớp",
  reject_join: "Từ chối vào lớp",
  consent: "Đồng ý khuôn mặt",
  revoke_consent: "Rút đồng ý",
  enroll_face: "Đăng ký khuôn mặt",
};

function Detail({ e }: { e: AuditLogEntry }) {
  if (!e.before && !e.after) return null;
  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-muted-foreground">Chi tiết</summary>
      <pre className="mt-1 max-w-md overflow-x-auto rounded bg-muted/60 p-2 whitespace-pre-wrap">
        {e.before && `Trước: ${JSON.stringify(e.before)}\n`}
        {e.after && `Sau: ${JSON.stringify(e.after)}`}
      </pre>
    </details>
  );
}

export function AuditTab() {
  const [action, setAction] = useState("");
  const [items, setItems] = useState<AuditLogEntry[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    (before?: number) => {
      const params = new URLSearchParams({ limit: "50" });
      if (action) params.set("action", action);
      if (before) params.set("before_id", String(before));
      return api<AuditLogPage>(`/admin/audit-logs?${params}`)
        .then((p) => {
          setItems((cur) => (before && cur ? [...cur, ...p.items] : p.items));
          setNext(p.next_before_id);
          setError(null);
        })
        .catch((e: Error) => setError(e.message));
    },
    [action],
  );
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Card>
      <CardHeader className="space-y-3">
        <CardTitle>Nhật ký thay đổi</CardTitle>
        <CardDescription>Mọi thay đổi điểm danh, tài khoản và lớp học: ai làm, lúc nào, trước và sau.</CardDescription>
        <select
          aria-label="Lọc theo hành động"
          className="h-9 w-full max-w-xs rounded-md border border-input bg-transparent px-2 text-sm shadow-xs"
          value={action}
          onChange={(e) => setAction(e.target.value)}
        >
          <option value="">Mọi hành động</option>
          {Object.entries(ACTION_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </CardHeader>
      <CardContent className="px-2 sm:px-5">
        <ErrorAlert error={error} />
        {!items && !error && <Skeleton className="h-48" />}
        {items && (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Thời gian</TableHead>
                  <TableHead>Người thực hiện</TableHead>
                  <TableHead>Hành động</TableHead>
                  <TableHead>Đối tượng</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((e) => (
                  <TableRow key={e.id} className="align-top">
                    <TableCell className="text-xs whitespace-nowrap tabular-nums">{formatTime(e.at)}</TableCell>
                    <TableCell>{e.actor_name ?? "Hệ thống"}</TableCell>
                    <TableCell>
                      <div>{ACTION_LABEL[e.action] ?? e.action}</div>
                      <Detail e={e} />
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      {e.entity} #{e.entity_id}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {items.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">Chưa có bản ghi nào.</p>}
            {next !== null && (
              <div className="pt-3 text-center">
                <Button variant="outline" size="sm" onClick={() => void load(next)}>
                  Xem cũ hơn
                </Button>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
