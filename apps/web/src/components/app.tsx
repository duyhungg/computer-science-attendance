"use client";

import { AlertCircleIcon, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { CountUp } from "@/components/motion";
import { STATUS_BADGE, STATUS_LABEL } from "@/lib/labels";
import { cn } from "@/lib/utils";

/** Page title as a ribbon on a rule (the school portal's style), then the description. */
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
  // One clip path for the title and the slate wedge behind it: a slanted right edge.
  const slant = "[clip-path:polygon(0_0,calc(100%-20px)_0,100%_100%,0_100%)]";
  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0 flex-1 border-b-[3px] border-[#c9d4de]">
          {eyebrow && <div className="mb-1.5 text-sm pointer-coarse:[&_a]:min-h-11 font-medium text-muted-foreground">{eyebrow}</div>}
          <div className="relative -mb-[3px] inline-flex max-w-full">
            <span aria-hidden className={cn("absolute inset-y-0 -right-3 left-0 bg-[#5f7385]", slant)} />
            <h1
              className={cn(
                "relative bg-primary py-2.5 pr-10 pl-4 text-lg leading-tight font-bold tracking-wide break-words text-white uppercase sm:pl-5 sm:text-[22px]",
                slant,
              )}
            >
              {title}
            </h1>
          </div>
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      {description && <p className="text-sm text-muted-foreground">{description}</p>}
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
        "gap-1.5 px-4 py-3 sm:py-3.5",
        tone === "primary" && "border-transparent bg-primary text-primary-foreground",
      )}
    >
      <div
        className={cn(
          "flex items-center justify-between text-xs font-medium",
          tone === "primary" ? "text-white/80" : "text-muted-foreground",
        )}
      >
        {label}
        {Icon && <Icon className="size-4" />}
      </div>
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-2xl font-semibold tracking-tight">
          {value === null ? "–" : <CountUp value={value} suffix={suffix} decimals={decimals} />}
        </span>
        {hint && (
          <span className={cn("text-xs", tone === "primary" ? "text-white/80" : "text-muted-foreground")}>{hint}</span>
        )}
      </div>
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
