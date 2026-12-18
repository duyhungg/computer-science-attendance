"use client";

/* Small GSAP helpers. Everything respects prefers-reduced-motion. */

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";

gsap.registerPlugin(useGSAP);

const REDUCED = "(prefers-reduced-motion: reduce)";

/** Fades and lifts direct children (or `[data-animate]` descendants) in sequence. */
export function Reveal({
  children,
  className,
  stagger = 0.06,
  y = 14,
  deps = [],
  selector,
}: {
  children: ReactNode;
  className?: string;
  stagger?: number;
  y?: number;
  deps?: unknown[];
  selector?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add(`not all and ${REDUCED}`, () => {
        const targets = selector
          ? gsap.utils.toArray<HTMLElement>(selector, ref.current)
          : Array.from(ref.current?.children ?? []);
        if (!targets.length) return;
        gsap.fromTo(
          targets,
          { autoAlpha: 0, y },
          { autoAlpha: 1, y: 0, duration: 0.5, ease: "power3.out", stagger, clearProps: "transform" },
        );
      });
      return () => mm.revert();
    },
    { scope: ref, dependencies: deps },
  );
  return (
    <div ref={ref} className={cn(className)}>
      {children}
    </div>
  );
}

/** Animates a number from 0 to `value` once it changes. */
export function CountUp({
  value,
  className,
  decimals = 0,
  suffix = "",
}: {
  value: number;
  className?: string;
  decimals?: number;
  suffix?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useGSAP(
    () => {
      const el = ref.current;
      if (!el) return;
      const fmt = (n: number) => `${n.toLocaleString("vi-VN", { maximumFractionDigits: decimals, minimumFractionDigits: decimals })}${suffix}`;
      const mm = gsap.matchMedia();
      mm.add(REDUCED, () => {
        el.textContent = fmt(value);
      });
      mm.add(`not all and ${REDUCED}`, () => {
        const state = { n: 0 };
        gsap.to(state, {
          n: value,
          duration: 0.9,
          ease: "power2.out",
          onUpdate: () => {
            el.textContent = fmt(state.n);
          },
        });
      });
      return () => mm.revert();
    },
    { dependencies: [value, decimals, suffix] },
  );
  return (
    <span ref={ref} className={cn("tabular-nums", className)}>
      {value}
      {suffix}
    </span>
  );
}
