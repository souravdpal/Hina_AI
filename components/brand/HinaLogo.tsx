"use client";
import { useId, type CSSProperties } from "react";

const css = `.hina .float{animation:hf var(--f,4s) ease-in-out infinite}
.hina .flow{stroke-dasharray:14 86;animation:hd var(--o,3s) linear infinite}
.hina .star{transform-origin:32px 29px;animation:ht var(--f,4s) ease-in-out infinite}
.hina .dot{animation:hb 2.4s ease-in-out infinite}
@keyframes hf{50%{transform:translateY(-2.5px)}}
@keyframes hd{to{stroke-dashoffset:-100}}
@keyframes ht{50%{transform:scale(.65) rotate(90deg)}}
@keyframes hb{50%{opacity:.15}}
@media (prefers-reduced-motion:reduce){.hina *{animation:none!important}.hina .moon{display:none}}`;

const speed = {
  idle: { dur: "5s", f: "4s", o: "3s" },
  thinking: { dur: "1.2s", f: "1.2s", o: "0.8s" },
  speaking: { dur: "2.5s", f: "0.9s", o: "1.5s" },
};

export type HinaLogoState = keyof typeof speed;

export function HinaLogo({
  state = "idle",
  size = 44,
  className = "",
  alt = "Dione",
}: {
  state?: HinaLogoState;
  size?: number;
  className?: string;
  alt?: string;
}) {
  const id = "hina" + useId().replace(/:/g, "");
  const { dur, f, o } = speed[state];
  return (
    <svg
      className={`hina shrink-0 select-none ${className}`}
      viewBox="-2 0 68 64"
      width={size}
      height={size}
      role="img"
      aria-label={`${alt}, ${state}`}
      style={{ "--f": f, "--o": o } as CSSProperties}
    >
      <style>{css}</style>
      <defs>
        <radialGradient id={id} cx="35%" cy="30%" r="75%">
          <stop offset="0" stopColor="#4a3589" />
          <stop offset="1" stopColor="#120c26" />
        </radialGradient>
      </defs>
      <g className="float">
        <g transform="rotate(-20 32 32)">
          <path d="M3 32A29 9 0 0 1 61 32" fill="none" stroke="#8b6fe8" strokeWidth="3" strokeLinecap="round" />
          <path className="flow" pathLength="100" d="M3 32A29 9 0 0 1 61 32" fill="none" stroke="#e9ddff" strokeWidth="3" strokeLinecap="round" />
          <circle className="moon" r="2.6" fill="#fff">
            <animateMotion dur={dur} repeatCount="indefinite" path="M3 32A29 9 0 0 1 61 32A29 9 0 0 1 3 32" />
            <animate attributeName="opacity" dur={dur} repeatCount="indefinite" calcMode="discrete" values="1;0" keyTimes="0;0.5" />
          </circle>
        </g>
        <circle cx="32" cy="32" r="17" fill={`url(#${id})`} stroke="#a88cff" strokeWidth="2.5" />
        <path className="star" d="M32 21Q33.5 27.5 40 29Q33.5 30.5 32 37Q30.5 30.5 24 29Q30.5 27.5 32 21Z" fill="#fff" />
        <circle className="dot" cx="39" cy="38" r="1.5" fill="#c9b6ff" />
        <circle className="dot" style={{ animationDelay: "-1.2s" }} cx="25" cy="39" r="1" fill="#c9b6ff" />
        <g transform="rotate(-20 32 32)">
          <path d="M61 32A29 9 0 0 1 3 32" fill="none" stroke="#8b6fe8" strokeWidth="3" strokeLinecap="round" />
          <path className="flow" pathLength="100" d="M61 32A29 9 0 0 1 3 32" fill="none" stroke="#e9ddff" strokeWidth="3" strokeLinecap="round" />
          <circle className="moon" r="2.6" fill="#fff">
            <animateMotion dur={dur} repeatCount="indefinite" path="M3 32A29 9 0 0 1 61 32A29 9 0 0 1 3 32" />
            <animate attributeName="opacity" dur={dur} repeatCount="indefinite" calcMode="discrete" values="0;1" keyTimes="0;0.5" />
          </circle>
        </g>
      </g>
    </svg>
  );
}

export default HinaLogo;
