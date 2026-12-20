"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { useRef } from "react";

gsap.registerPlugin(useGSAP);

// Over-the-shoulder view: a lecturer holds up a phone to photograph the class; recognised faces
// get a green frame and a tick, one face waits for confirmation (amber). Original artwork, no text.

const SKIN = ["#f1c7a3", "#e2ad84", "#c98d63", "#f6d5b8", "#d79c72"];
const HAIR = ["#1f1a17", "#3b2a20", "#111111", "#4a3426", "#2a211c"];
const SHIRT = ["#ffffff", "#d6e6f0", "#9cc3dc", "#e9eef2", "#bcd6e6", "#f3e3c3"];

type Seat = { x: number; y: number; s: number; i: number; mark: "ok" | "review" | null };

const ROWS = [
  { y: 128, s: 0.7, xs: [168, 234, 300, 366, 432] },
  { y: 214, s: 0.84, xs: [148, 224, 300, 376, 452] },
  { y: 312, s: 0.98, xs: [126, 213, 300, 387, 474] },
];
// Which seats the "AI" has recognised (by index), and which one needs the lecturer.
const OK = new Set([0, 1, 3, 4, 5, 6, 8, 9, 11, 12, 13]);
const REVIEW = new Set([10]);

const SEATS: Seat[] = ROWS.flatMap((row, r) =>
  row.xs.map((x, c) => {
    const i = r * 5 + c;
    return { x, y: row.y, s: row.s, i, mark: OK.has(i) ? "ok" : REVIEW.has(i) ? "review" : null };
  }),
);

function Student({ seat }: { seat: Seat }) {
  const skin = SKIN[(seat.i * 3) % SKIN.length];
  const hair = HAIR[(seat.i * 7) % HAIR.length];
  const shirt = SHIRT[(seat.i * 5) % SHIRT.length];
  const longHair = seat.i % 3 === 1;
  return (
    <g transform={`translate(${seat.x} ${seat.y}) scale(${seat.s})`}>
      {longHair && <path d="M-25 -2 q0 -28 25 -28 q25 0 25 28 v34 h-50 z" fill={hair} />}
      <path d="M-34 58 q0 -32 34 -32 q34 0 34 32 z" fill={shirt} />
      <circle r="21" fill={skin} />
      <path d="M-22 -2 q-1 -24 22 -24 q23 0 22 24 q-6 -11 -22 -12 q-15 1 -22 12 z" fill={hair} />
    </g>
  );
}

function Mark({ seat }: { seat: Seat }) {
  if (!seat.mark) return null;
  const color = seat.mark === "ok" ? "#34d399" : "#fbbf24";
  const L = 9; // bracket length
  return (
    <g data-ill-box transform={`translate(${seat.x} ${seat.y}) scale(${seat.s})`}>
      <path
        d={`M-27 ${-31 + L} V-31 H${-27 + L} M${27 - L} -31 H27 V${-31 + L} M27 ${27 - L} V27 H${27 - L} M${-27 + L} 27 H-27 V${27 - L}`}
        fill="none"
        stroke={color}
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="27" cy="-31" r="9" fill={color} />
      {seat.mark === "ok" ? (
        <path d="M23 -31 l3 3 l5 -6" fill="none" stroke="#063b2a" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      ) : (
        <path d="M27 -36 v6 M27 -26.5 v0.5" stroke="#4a3200" strokeWidth="2.4" strokeLinecap="round" />
      )}
    </g>
  );
}

export function LoginIllustration() {
  const ref = useRef<SVGSVGElement>(null);
  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        // fromTo with explicit end values (see the login page): safe when the effect runs twice.
        gsap.fromTo(
          "[data-ill-box]",
          { autoAlpha: 0, scale: 1.25, transformOrigin: "50% 50%", transformBox: "fill-box" },
          { autoAlpha: 1, scale: 1, duration: 0.45, ease: "back.out(2)", delay: 0.6, stagger: { each: 0.12, from: "random" } },
        );
        gsap.fromTo("[data-ill-beam]", { opacity: 0.35 }, { opacity: 1, duration: 1.8, ease: "sine.inOut", repeat: -1, yoyo: true });
        gsap.fromTo("[data-ill-phone]", { y: 0 }, { y: -6, duration: 2.4, ease: "sine.inOut", repeat: -1, yoyo: true });
      });
      return () => mm.revert();
    },
    { scope: ref },
  );

  return (
    <svg
      ref={ref}
      viewBox="0 0 600 620"
      preserveAspectRatio="xMidYMax meet"
      className="block h-full max-h-[640px] w-auto max-w-full overflow-hidden"
      role="img"
      aria-label="Minh hoạ: giảng viên chụp ảnh lớp, hệ thống nhận diện khuôn mặt sinh viên để điểm danh"
    >
      <defs>
        <linearGradient id="ill-beam" x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.22" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="ill-board" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.12" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0.04" />
        </linearGradient>
      </defs>

      {/* board behind the class */}
      <rect x="96" y="22" width="408" height="62" rx="8" fill="url(#ill-board)" stroke="#ffffff" strokeOpacity="0.14" />
      <g stroke="#ffffff" strokeOpacity="0.22" strokeWidth="4" strokeLinecap="round">
        <path d="M122 42 H248" />
        <path d="M122 58 H300" />
        <path d="M122 72 H220" opacity="0.6" />
      </g>
      <rect x="380" y="36" width="96" height="36" rx="5" fill="#ffffff" fillOpacity="0.1" />
      <path d="M392 64 l18 -14 l14 9 l20 -17 l20 12" fill="none" stroke="#34d399" strokeOpacity="0.7" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />

      {/* light from the phone towards the class */}
      <polygon data-ill-beam points="214,392 282,384 530,70 70,70" fill="url(#ill-beam)" />

      {/* class: back row first so front rows overlap it */}
      {ROWS.map((row, r) => (
        <g key={r}>
          {SEATS.filter((s) => s.y === row.y).map((s) => (
            <Student key={s.i} seat={s} />
          ))}
          <rect
            x={row.xs[0] - 50 * row.s}
            y={row.y + 40 * row.s}
            width={row.xs[4] - row.xs[0] + 100 * row.s}
            height={20 * row.s}
            rx={6}
            fill="#ffffff"
            fillOpacity={0.14 + r * 0.04}
          />
        </g>
      ))}
      {SEATS.map((s) => (
        <Mark key={s.i} seat={s} />
      ))}

      {/* lecturer, seen from behind, holding up a phone */}
      <g data-ill-phone>
        <g transform="rotate(-9 250 470)">
          <rect x="196" y="382" width="108" height="182" rx="16" fill="#0b1b27" />
          <rect x="203" y="396" width="94" height="146" rx="9" fill="#13344d" />
          {/* mini class on the screen */}
          {[0, 1, 2].map((r) =>
            [0, 1, 2, 3].map((c) => (
              <g key={`${r}-${c}`}>
                <circle cx={220 + c * 20} cy={428 + r * 30} r="6" fill="#f1c7a3" fillOpacity="0.9" />
                <rect
                  x={212 + c * 20}
                  y={419 + r * 30}
                  width="16"
                  height="18"
                  rx="3"
                  fill="none"
                  stroke={r === 1 && c === 2 ? "#fbbf24" : "#34d399"}
                  strokeWidth="1.6"
                />
              </g>
            )),
          )}
          <circle cx="250" cy="527" r="8" fill="#ffffff" fillOpacity="0.9" />
          <rect x="236" y="388" width="28" height="4" rx="2" fill="#ffffff" fillOpacity="0.18" />
        </g>
        <path d="M206 622 Q236 590 250 556" fill="none" stroke="#e9eef2" strokeWidth="30" strokeLinecap="round" />
        <circle cx="250" cy="552" r="15" fill="#e2ad84" />
      </g>
      <path d="M28 622 q8 -62 122 -64 q114 2 122 64 z" fill="#e9eef2" />
      <path d="M150 558 l-14 18 h28 z" fill="#c6d3dc" />
      <circle cx="150" cy="530" r="44" fill="#1f1a17" />
      <path d="M108 520 q4 -40 42 -42 q40 2 44 42 q-18 -16 -44 -16 q-26 0 -42 16 z" fill="#2a211c" />
    </svg>
  );
}
