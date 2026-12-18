"use client";

import { AlertCircleIcon, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { CountUp } from "@/components/motion";
import { STATUS_BADGE, STATUS_LABEL } from "@/lib/labels";
import { cn } from "@/lib/utils";

export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  eyebrow?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0 space-y-1">
        {eyebrow && <div className="text-sm text-muted-foreground">{eyebrow}</div>}
        <h1 className="truncate text-2xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function ErrorAlert({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <Alert variant="destructive">
      <AlertCircleIcon />
      <AlertDescription>{error}</AlertDescription>
    </Alert>
  );
}

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  return (
    <Badge variant={STATUS_BADGE[status] ?? "secondary"} className={className}>
      {STATUS_LABEL[status] ?? status}
    </Badge>
  );
}

export function StatTile({
  label,
  value,
  icon: Icon,
  hint,
  suffix,
  decimals,
  tone = "default",
}: {
  label: string;
  value: number | null;
  icon?: LucideIcon;
  hint?: ReactNode;
  suffix?: string;
  decimals?: number;
  tone?: "default" | "primary";
}) {
  return (
    <Card
      className={cn(
        "gap-2 px-4 py-4",
        tone === "primary" && "border-transparent bg-gradient-to-br from-indigo-600 to-violet-600 text-white",
      )}
    >
      <div
        className={cn(
          "flex items-center justify-between text-xs font-medium",
          tone === "primary" ? "text-indigo-100" : "text-muted-foreground",
        )}
      >
        {label}
        {Icon && <Icon className="size-4" />}
      </div>
      <div className="text-2xl font-semibold tracking-tight">
        {value === null ? "–" : <CountUp value={value} suffix={suffix} decimals={decimals} />}
      </div>
      {hint && (
        <div className={cn("text-xs", tone === "primary" ? "text-indigo-100" : "text-muted-foreground")}>{hint}</div>
      )}
    </Card>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-6 py-10 text-center">
      <div className="grid size-12 place-items-center rounded-full bg-accent text-accent-foreground">
        <Icon className="size-6" />
      </div>
      <div className="space-y-1">
        <p className="font-medium">{title}</p>
        {description && <p className="max-w-sm text-sm text-muted-foreground">{description}</p>}
      </div>
      {action}
    </div>
  );
}
