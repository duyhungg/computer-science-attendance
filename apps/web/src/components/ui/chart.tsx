"use client";

/* shadcn/ui chart primitives (recharts), trimmed to what this app uses. */

import * as React from "react";
import * as RechartsPrimitive from "recharts";
import { cn } from "@/lib/utils";

export type ChartConfig = Record<string, { label: string; color: string }>;

const ChartContext = React.createContext<ChartConfig | null>(null);

function useChart(): ChartConfig {
  const ctx = React.useContext(ChartContext);
  if (!ctx) throw new Error("useChart must be used inside <ChartContainer />");
  return ctx;
}

function ChartContainer({
  config,
  className,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  config: ChartConfig;
  children: React.ComponentProps<typeof RechartsPrimitive.ResponsiveContainer>["children"];
}) {
  const style = Object.fromEntries(
    Object.entries(config).map(([key, v]) => [`--color-${key}`, v.color]),
  ) as React.CSSProperties;
  return (
    <ChartContext.Provider value={config}>
      <div
        data-slot="chart"
        style={style}
        className={cn(
          "flex aspect-video justify-center text-xs [&_.recharts-cartesian-axis-tick_text]:fill-muted-foreground [&_.recharts-cartesian-grid_line]:stroke-border/70 [&_.recharts-rectangle.recharts-tooltip-cursor]:fill-muted/60 [&_.recharts-surface]:outline-none",
          className,
        )}
        {...props}
      >
        <RechartsPrimitive.ResponsiveContainer>{children}</RechartsPrimitive.ResponsiveContainer>
      </div>
    </ChartContext.Provider>
  );
}

const ChartTooltip = RechartsPrimitive.Tooltip;

type TooltipItem = { dataKey?: string | number; name?: string | number; value?: number | string; color?: string };

function ChartTooltipContent({
  active,
  payload,
  label,
  labelFormatter,
  hideZero = true,
}: {
  active?: boolean;
  payload?: readonly TooltipItem[];
  label?: string | number;
  labelFormatter?: (label: string | number | undefined) => React.ReactNode;
  hideZero?: boolean;
}) {
  const config = useChart();
  if (!active || !payload?.length) return null;
  const items = payload.filter((p) => !hideZero || Number(p.value) !== 0);
  return (
    <div className="grid min-w-[9rem] gap-1.5 rounded-lg border bg-popover px-3 py-2 text-xs shadow-lg">
      <div className="font-medium text-foreground">{labelFormatter ? labelFormatter(label) : label}</div>
      {items.map((item) => {
        const key = String(item.dataKey ?? item.name);
        return (
          <div key={key} className="flex items-center gap-2">
            <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: config[key]?.color ?? item.color }} />
            <span className="text-muted-foreground">{config[key]?.label ?? key}</span>
            <span className="ml-auto font-mono font-medium tabular-nums text-foreground">{item.value}</span>
          </div>
        );
      })}
    </div>
  );
}

/** Legend outside the SVG so it wraps on phones. Pass `config` when used outside a container. */
function ChartLegend({ keys, className, config: own }: { keys: string[]; className?: string; config?: ChartConfig }) {
  const ctx = React.useContext(ChartContext);
  const config = own ?? ctx ?? {};
  return (
    <ul className={cn("flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs", className)}>
      {keys.map((k) => (
        <li key={k} className="flex items-center gap-1.5 text-muted-foreground">
          <span className="size-2.5 rounded-[3px]" style={{ background: config[k]?.color }} />
          {config[k]?.label ?? k}
        </li>
      ))}
    </ul>
  );
}

export { ChartContainer, ChartLegend, ChartTooltip, ChartTooltipContent, useChart };
