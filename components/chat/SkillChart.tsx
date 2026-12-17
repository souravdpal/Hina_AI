"use client";

import { useId, useState } from "react";
import type { SkillJsxNode } from "@/interface/chat";

type Props = NonNullable<SkillJsxNode["props"]> & { className?: string; selectedIndex?: number };

export function SkillChart({
  chartType = "bar",
  labels = [],
  values = [],
  xLabel,
  yLabel,
  selectedIndex = -1,
  className = "",
}: Props) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [clickedIndex, setClickedIndex] = useState<number | null>(null);
  const gradId = useId();

  if (!labels.length || labels.length !== values.length) return null;

  const isScrollable = labels.length > 9;
  const width = isScrollable ? Math.max(640, labels.length * 64) : 640;
  const height = 340;
  const left = 58;
  const right = 24;
  const top = 26;
  const bottom = 72;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const minimum = Math.min(0, ...values);
  const maximum = Math.max(1, ...values);
  const span = maximum - minimum || 1;
  const y = (value: number) => top + ((maximum - value) / span) * plotHeight;
  const zeroY = y(0);
  const slot = plotWidth / labels.length;

  const points = values.map((value, index) => ({
    x: left + slot * (index + 0.5),
    y: y(value),
    value,
    label: labels[index],
  }));

  const highlightIdx =
    hoveredIndex !== null
      ? hoveredIndex
      : selectedIndex >= 0
        ? Math.max(0, Math.min(points.length - 1, selectedIndex))
        : clickedIndex;

  const active = highlightIdx !== null && highlightIdx >= 0 ? points[highlightIdx] : null;
  const ticks = Array.from({ length: 5 }, (_, index) => maximum - (span * index) / 4);
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);

  const linePath = points.map((p, idx) => `${idx === 0 ? "M" : "L"}${p.x},${p.y}`).join(" ");
  const areaPath = points.length
    ? `${linePath} L${points[points.length - 1].x},${zeroY} L${points[0].x},${zeroY} Z`
    : "";

  return (
    <section
      className={`w-full overflow-hidden rounded-2xl border border-zinc-200 bg-white p-3 shadow-sm dark:border-zinc-800 dark:bg-zinc-950 sm:p-4 ${className}`}
      aria-label={`${chartType} chart`}
    >
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        {active ? (
          <div className="flex items-center gap-2 rounded-lg bg-violet-500/10 px-2.5 py-1">
            <span className="h-2 w-2 rounded-full bg-violet-500" />
            <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-100">{active.label}</span>
            <span className="font-mono text-xs font-semibold tabular-nums text-violet-700 dark:text-violet-300">
              {active.value.toLocaleString(undefined, { maximumFractionDigits: 3 })}
            </span>
          </div>
        ) : (
          <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
            Hover or click any point to inspect
          </span>
        )}
        <div className="flex items-center gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
          <span className="rounded-md bg-zinc-100 px-2 py-0.5 font-mono dark:bg-zinc-900">
            min {minVal.toLocaleString(undefined, { maximumFractionDigits: 2 })}
          </span>
          <span className="rounded-md bg-zinc-100 px-2 py-0.5 font-mono dark:bg-zinc-900">
            max {maxVal.toLocaleString(undefined, { maximumFractionDigits: 2 })}
          </span>
        </div>
      </div>

      <div className={isScrollable ? "overflow-x-auto pb-1 chat-scroll" : ""}>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          style={isScrollable ? { minWidth: width } : undefined}
          role="img"
          aria-label={`${chartType} chart: ${labels.map((label, index) => `${label} ${values[index]}`).join(", ")}`}
          className="block h-auto w-full overflow-visible"
          onMouseLeave={() => setHoveredIndex(null)}
        >
          <defs>
            <linearGradient id={gradId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="#8b5cf6" stopOpacity="0.38" />
              <stop offset="100%" stopColor="#8b5cf6" stopOpacity="0.02" />
            </linearGradient>
          </defs>

          {ticks.map((tick, index) => {
            const yPos = y(tick);
            return (
              <g key={`tick-${index}`}>
                <line
                  x1={left}
                  x2={width - right}
                  y1={yPos}
                  y2={yPos}
                  stroke="currentColor"
                  strokeOpacity={tick === 0 ? 0.22 : 0.08}
                  strokeDasharray={tick === 0 ? undefined : "4 4"}
                  strokeWidth={tick === 0 ? 1.4 : 1}
                />
                <text x={left - 10} y={yPos + 4} textAnchor="end" className="fill-zinc-500 text-[11px]">
                  {tick.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                </text>
              </g>
            );
          })}
          <line x1={left} x2={left} y1={top} y2={height - bottom} stroke="currentColor" strokeOpacity="0.2" />

          {active && (
            <line
              x1={active.x}
              x2={active.x}
              y1={top}
              y2={height - bottom}
              stroke="#8b5cf6"
              strokeOpacity="0.35"
              strokeDasharray="3 3"
            />
          )}

          {chartType === "bar" ? (
            points.map((point, index) => {
              const barTop = Math.min(point.y, zeroY);
              const barHeight = Math.max(3, Math.abs(zeroY - point.y));
              const barWidth = Math.max(8, Math.min(52, slot * 0.62));
              const isHighlighted = index === highlightIdx;
              return (
                <g
                  key={`${point.label}-${index}`}
                  className="cursor-pointer"
                  onMouseEnter={() => setHoveredIndex(index)}
                  onClick={() => setClickedIndex(index)}
                >
                  <rect
                    x={left + slot * index}
                    y={top}
                    width={slot}
                    height={plotHeight}
                    fill="transparent"
                  />
                  <rect
                    x={point.x - barWidth / 2}
                    y={barTop}
                    width={barWidth}
                    height={barHeight}
                    rx="6"
                    fill={isHighlighted ? "#8b5cf6" : "#60a5fa"}
                    fillOpacity={isHighlighted ? 0.98 : 0.78}
                  >
                    <title>{point.label}: {point.value}</title>
                  </rect>
                  <text
                    x={point.x}
                    y={height - bottom + 22}
                    textAnchor="middle"
                    className={`text-[11px] ${isHighlighted ? "fill-violet-600 font-semibold dark:fill-violet-300" : "fill-zinc-500 dark:fill-zinc-400"}`}
                  >
                    {point.label.length > 11 ? `${point.label.slice(0, 10)}…` : point.label}
                  </text>
                </g>
              );
            })
          ) : (
            <>
              {(chartType === "area" || chartType === "line") && areaPath && (
                <path d={areaPath} fill={`url(#${gradId})`} />
              )}
              <polyline
                points={points.map((point) => `${point.x},${point.y}`).join(" ")}
                fill="none"
                stroke="#8b5cf6"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {points.map((point, index) => {
                const isHighlighted = index === highlightIdx;
                return (
                  <g
                    key={`${point.label}-${index}`}
                    className="cursor-pointer"
                    onMouseEnter={() => setHoveredIndex(index)}
                    onClick={() => setClickedIndex(index)}
                  >
                    <rect
                      x={left + slot * index}
                      y={top}
                      width={slot}
                      height={plotHeight}
                      fill="transparent"
                    />
                    <circle
                      cx={point.x}
                      cy={point.y}
                      r={isHighlighted ? 7.5 : 5}
                      fill={isHighlighted ? "#8b5cf6" : "#60a5fa"}
                      stroke="white"
                      strokeWidth="2"
                    >
                      <title>{point.label}: {point.value}</title>
                    </circle>
                    <text
                      x={point.x}
                      y={height - bottom + 22}
                      textAnchor="middle"
                      className={`text-[11px] ${isHighlighted ? "fill-violet-600 font-semibold dark:fill-violet-300" : "fill-zinc-500 dark:fill-zinc-400"}`}
                    >
                      {point.label.length > 11 ? `${point.label.slice(0, 10)}…` : point.label}
                    </text>
                  </g>
                );
              })}
            </>
          )}

          {xLabel && (
            <text x={left + plotWidth / 2} y={height - 14} textAnchor="middle" className="fill-zinc-500 text-[11px]">
              {xLabel}
            </text>
          )}
          {yLabel && (
            <text
              transform={`translate(16 ${top + plotHeight / 2}) rotate(-90)`}
              textAnchor="middle"
              className="fill-zinc-500 text-[11px]"
            >
              {yLabel}
            </text>
          )}
        </svg>
      </div>
      {isScrollable && (
        <p className="mt-1 text-[10px] text-zinc-400 dark:text-zinc-500">
          Scroll horizontally to inspect all {labels.length} data points.
        </p>
      )}
    </section>
  );
}
