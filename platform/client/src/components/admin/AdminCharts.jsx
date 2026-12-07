import React, { useId, useMemo, useState } from 'react';
import { BarChart3 } from 'lucide-react';
import { CHART_PALETTE } from './chartPalette';

function formatShortDate(isoDate) {
  if (!isoDate) return '';
  const dt = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return String(isoDate);
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function ChartEmptyState({ message = 'No recorded telemetry in this window yet.' }) {
  return (
    <div className="flex flex-col items-center justify-center py-10 px-4 text-center rounded-xl border border-dashed border-theme-border bg-theme-surface/30">
      <BarChart3 className="h-6 w-6 text-theme-subtle mb-2 opacity-75" aria-hidden="true" />
      <p className="text-xs font-medium text-theme-subtle max-w-xs">{message}</p>
    </div>
  );
}

/**
 * Interactive multi-series SVG area/line chart with hover crosshair, toggleable series,
 * responsive viewBox, and semantic theme tokens.
 */
export function TimeSeriesAreaChart({
  data = [],
  series = [],
  height = 240,
  emptyMessage = 'No activity recorded for this date window.',
}) {
  const gradPrefix = useId().replace(/:/g, '');
  const [hoveredIdx, setHoveredIdx] = useState(null);
  const [hiddenKeys, setHiddenKeys] = useState(() => new Set());

  const visibleSeries = useMemo(
    () => series.filter((s) => !hiddenKeys.has(s.key)),
    [series, hiddenKeys]
  );

  const hasData =
    Array.isArray(data) &&
    data.length > 0 &&
    visibleSeries.some((s) => data.some((d) => Number(d[s.key] || 0) > 0));

  const maxValue = useMemo(() => {
    if (!data.length || !visibleSeries.length) return 4;
    let peak = 0;
    for (const row of data) {
      for (const s of visibleSeries) {
        const val = Number(row[s.key] || 0);
        if (val > peak) peak = val;
      }
    }
    return Math.max(4, Math.ceil(peak * 1.15));
  }, [data, visibleSeries]);

  const toggleSeries = (key) => {
    setHiddenKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key) && next.size < series.length) {
        next.delete(key);
      } else if (series.length - next.size > 1) {
        next.add(key);
      }
      return next;
    });
  };

  if (!data.length) {
    return <ChartEmptyState message={emptyMessage} />;
  }

  const width = 640;
  const padLeft = 36;
  const padRight = 16;
  const padTop = 16;
  const padBottom = 28;
  const innerW = width - padLeft - padRight;
  const innerH = height - padTop - padBottom;

  const getX = (idx) => {
    if (data.length <= 1) return padLeft + innerW / 2;
    return padLeft + (idx / (data.length - 1)) * innerW;
  };
  const getY = (val) => padTop + innerH - (Math.min(Math.max(0, val), maxValue) / maxValue) * innerH;

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => ({
    y: padTop + innerH * (1 - ratio),
    label: Math.round(maxValue * ratio),
  }));

  const xLabelIndices =
    data.length <= 7
      ? data.map((_, i) => i)
      : [0, Math.floor((data.length - 1) / 3), Math.floor(((data.length - 1) * 2) / 3), data.length - 1];

  const activePoint = hoveredIdx !== null && data[hoveredIdx] ? data[hoveredIdx] : null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {series.map((s, idx) => {
            const color = s.color || CHART_PALETTE[idx % CHART_PALETTE.length];
            const hidden = hiddenKeys.has(s.key);
            return (
              <button
                key={s.key}
                type="button"
                onClick={() => toggleSeries(s.key)}
                className={`inline-flex items-center gap-2 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
                  hidden
                    ? 'border-theme-border/60 text-theme-subtle/60 bg-theme-surface/40 line-through'
                    : 'border-theme-border bg-theme-bg text-theme-text hover:border-theme-accent/60'
                }`}
              >
                <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: color }} />
                <span>{s.label}</span>
              </button>
            );
          })}
        </div>

        {activePoint && (
          <div className="inline-flex flex-wrap items-center gap-3 px-2.5 py-1 rounded-md bg-theme-surface border border-theme-border text-xs font-mono">
            <span className="text-theme-subtle">{formatShortDate(activePoint.date)}</span>
            {visibleSeries.map((s, idx) => (
              <span key={s.key} className="font-semibold text-theme-text">
                <span
                  className="inline-block h-2 w-2 rounded-full mr-1"
                  style={{ backgroundColor: s.color || CHART_PALETTE[idx % CHART_PALETTE.length] }}
                />
                {s.label}: {Number(activePoint[s.key] || 0).toLocaleString()}
              </span>
            ))}
          </div>
        )}
      </div>

      {!hasData ? (
        <ChartEmptyState message={emptyMessage} />
      ) : (
        <div className="relative w-full overflow-hidden">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full h-auto select-none overflow-visible"
            role="img"
            aria-label="Time series telemetry chart"
            onMouseLeave={() => setHoveredIdx(null)}
          >
            <defs>
              {visibleSeries.map((s, idx) => {
                const color = s.color || CHART_PALETTE[idx % CHART_PALETTE.length];
                return (
                  <linearGradient key={s.key} id={`${gradPrefix}-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={color} stopOpacity="0.24" />
                    <stop offset="100%" stopColor={color} stopOpacity="0.01" />
                  </linearGradient>
                );
              })}
            </defs>

            {/* Gridlines */}
            {yTicks.map((tick, i) => (
              <g key={i}>
                <line
                  x1={padLeft}
                  y1={tick.y}
                  x2={width - padRight}
                  y2={tick.y}
                  stroke="var(--color-border)"
                  strokeDasharray={i === 0 ? undefined : '3 4'}
                  strokeWidth="1"
                />
                <text
                  x={padLeft - 6}
                  y={tick.y + 3.5}
                  textAnchor="end"
                  fill="var(--color-subtle)"
                  className="text-[10px] font-mono"
                >
                  {tick.label}
                </text>
              </g>
            ))}

            {/* X-axis ticks */}
            {xLabelIndices.map((idx) => (
              <text
                key={idx}
                x={getX(idx)}
                y={height - 6}
                textAnchor={idx === 0 ? 'start' : idx === data.length - 1 ? 'end' : 'middle'}
                fill="var(--color-subtle)"
                className="text-[10px] font-mono"
              >
                {formatShortDate(data[idx]?.date)}
              </text>
            ))}

            {/* Series paths */}
            {visibleSeries.map((s, sIdx) => {
              const color = s.color || CHART_PALETTE[sIdx % CHART_PALETTE.length];
              const points = data.map((d, i) => [getX(i), getY(Number(d[s.key] || 0))]);
              const linePath = points
                .map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`)
                .join(' ');
              const areaPath = `${linePath} L ${points[points.length - 1][0].toFixed(1)} ${(
                padTop + innerH
              ).toFixed(1)} L ${points[0][0].toFixed(1)} ${(padTop + innerH).toFixed(1)} Z`;

              return (
                <g key={s.key}>
                  <path d={areaPath} fill={`url(#${gradPrefix}-${s.key})`} />
                  <path
                    d={linePath}
                    fill="none"
                    stroke={color}
                    strokeWidth="2.25"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </g>
              );
            })}

            {/* Hover crosshair and data points */}
            {hoveredIdx !== null && data[hoveredIdx] && (
              <line
                x1={getX(hoveredIdx)}
                y1={padTop}
                x2={getX(hoveredIdx)}
                y2={padTop + innerH}
                stroke="var(--color-subtle)"
                strokeDasharray="3 3"
                strokeWidth="1"
              />
            )}

            {data.map((row, i) => {
              const cx = getX(i);
              const sliceW = Math.max(12, innerW / Math.max(1, data.length));
              return (
                <g key={row.date || i}>
                  {hoveredIdx === i &&
                    visibleSeries.map((s, sIdx) => {
                      const color = s.color || CHART_PALETTE[sIdx % CHART_PALETTE.length];
                      const cy = getY(Number(row[s.key] || 0));
                      return (
                        <circle
                          key={s.key}
                          cx={cx}
                          cy={cy}
                          r="4.5"
                          fill="var(--color-elevated)"
                          stroke={color}
                          strokeWidth="2.5"
                        />
                      );
                    })}
                  <rect
                    x={cx - sliceW / 2}
                    y={padTop}
                    width={sliceW}
                    height={innerH}
                    fill="transparent"
                    className="cursor-crosshair"
                    onMouseEnter={() => setHoveredIdx(i)}
                    onFocus={() => setHoveredIdx(i)}
                    tabIndex={0}
                    aria-label={`${formatShortDate(row.date)} telemetry point`}
                  />
                </g>
              );
            })}
          </svg>
        </div>
      )}
    </div>
  );
}

/**
 * Interactive SVG ring / doughnut chart with center summary readout and legend.
 */
export function DoughnutChart({
  segments = [],
  centerLabel = 'Total',
  size = 168,
  emptyMessage = 'No segmented records available yet.',
}) {
  const [hoveredIdx, setHoveredIdx] = useState(null);

  const normalized = useMemo(
    () =>
      segments
        .map((seg, i) => ({
          label: seg.label,
          value: Math.max(0, Number(seg.value || 0)),
          color: seg.color || CHART_PALETTE[i % CHART_PALETTE.length],
        }))
        .filter((s) => s.value > 0),
    [segments]
  );

  const total = normalized.reduce((acc, s) => acc + s.value, 0);
  const radius = 56;
  const strokeW = 18;
  const circumference = 2 * Math.PI * radius;

  const arcSegments = useMemo(() => {
    if (total === 0) return [];
    let runningOffset = 0;
    return normalized.map((seg) => {
      const fraction = seg.value / total;
      const dashLen = Math.max(2, fraction * circumference - 1.5);
      const dashOffset = -runningOffset;
      runningOffset += fraction * circumference;
      return { ...seg, dashLen, dashOffset };
    });
  }, [normalized, total, circumference]);

  if (total === 0) {
    return <ChartEmptyState message={emptyMessage} />;
  }

  const activeSeg = hoveredIdx !== null ? normalized[hoveredIdx] : null;

  return (
    <div className="flex flex-col sm:flex-row items-center gap-6">
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg viewBox="0 0 160 160" className="w-full h-full -rotate-90" role="img" aria-label={centerLabel}>
          <circle
            cx="80"
            cy="80"
            r={radius}
            fill="none"
            stroke="var(--color-surface)"
            strokeWidth={strokeW}
          />
          {arcSegments.map((seg, idx) => {
            const isHovered = hoveredIdx === idx;
            return (
              <circle
                key={seg.label}
                cx="80"
                cy="80"
                r={radius}
                fill="none"
                stroke={seg.color}
                strokeWidth={isHovered ? strokeW + 4 : strokeW}
                strokeDasharray={`${seg.dashLen} ${circumference}`}
                strokeDashoffset={seg.dashOffset}
                className="transition-all duration-200 cursor-pointer"
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
              />
            );
          })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-3">
          <span className="text-xl font-bold font-mono text-theme-text tabular-nums">
            {activeSeg ? activeSeg.value.toLocaleString() : total.toLocaleString()}
          </span>
          <span className="text-[11px] font-medium text-theme-subtle truncate max-w-[92px]">
            {activeSeg ? activeSeg.label : centerLabel}
          </span>
        </div>
      </div>

      <div className="flex-1 w-full space-y-2">
        {normalized.map((seg, idx) => {
          const pct = Math.round((seg.value / total) * 100);
          const active = hoveredIdx === idx;
          return (
            <button
              key={seg.label}
              type="button"
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              onFocus={() => setHoveredIdx(idx)}
              onBlur={() => setHoveredIdx(null)}
              className={`w-full flex items-center justify-between gap-3 px-2.5 py-1.5 rounded-lg text-left transition-colors cursor-pointer ${
                active ? 'bg-theme-surface border border-theme-border' : 'hover:bg-theme-surface/60 border border-transparent'
              }`}
            >
              <span className="flex items-center gap-2 min-w-0">
                <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: seg.color }} />
                <span className="text-xs font-medium text-theme-text capitalize truncate">{seg.label}</span>
              </span>
              <span className="text-xs font-mono text-theme-subtle shrink-0 tabular-nums">
                <strong className="text-theme-text">{seg.value.toLocaleString()}</strong> ({pct}%)
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Sorted horizontal bar breakdown with percentages, metadata hints, and theme-aligned palette.
 */
export function HorizontalBarChart({
  items = [],
  emptyMessage = 'No categorical breakdown recorded yet.',
  valueFormatter = (v) => v.toLocaleString(),
}) {
  if (!items.length) {
    return <ChartEmptyState message={emptyMessage} />;
  }

  const maxVal = Math.max(1, ...items.map((item) => Number(item.value || 0)));
  const sumVal = Math.max(
    1,
    items.reduce((acc, item) => acc + Math.max(0, Number(item.value || 0)), 0)
  );

  return (
    <div className="space-y-3">
      {items.map((item, idx) => {
        const val = Math.max(0, Number(item.value || 0));
        const widthPct = Math.round((val / maxVal) * 100);
        const sharePct = Math.round((val / sumVal) * 100);
        const color = item.color || CHART_PALETTE[idx % CHART_PALETTE.length];

        return (
          <div key={item.label || idx} className="space-y-1.5 group">
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <div className="min-w-0 flex items-baseline gap-2">
                <span className="font-semibold text-theme-text truncate">{item.label}</span>
                {item.meta && (
                  <span className="text-[11px] text-theme-subtle truncate">{item.meta}</span>
                )}
              </div>
              <div className="font-mono text-theme-subtle shrink-0 tabular-nums">
                <span className="font-semibold text-theme-text">{valueFormatter(val)}</span>
                <span className="ml-1.5 text-[11px]">({sharePct}%)</span>
              </div>
            </div>
            <div className="h-2.5 w-full rounded-full bg-theme-surface border border-theme-border/60 overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-300 group-hover:opacity-90"
                style={{ width: `${Math.max(val > 0 ? 3 : 0, widthPct)}%`, backgroundColor: color }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Interactive vertical column chart for status buckets and latency/error distributions.
 */
export function VerticalBarChart({
  items = [],
  height = 190,
  emptyMessage = 'No telemetry counts recorded yet.',
  valueFormatter = (v) => v.toLocaleString(),
}) {
  const [hoveredIdx, setHoveredIdx] = useState(null);

  if (!items.length || items.every((it) => Number(it.value || 0) === 0)) {
    return <ChartEmptyState message={emptyMessage} />;
  }

  const maxVal = Math.max(1, ...items.map((it) => Number(it.value || 0)));

  return (
    <div className="space-y-3">
      <div
        className="flex items-end justify-around gap-3 pt-6 pb-2 px-2 border-b border-theme-border/70"
        style={{ height }}
      >
        {items.map((item, idx) => {
          const val = Math.max(0, Number(item.value || 0));
          const pct = Math.max(val > 0 ? 6 : 0, Math.round((val / maxVal) * 100));
          const color = item.color || CHART_PALETTE[idx % CHART_PALETTE.length];
          const isHovered = hoveredIdx === idx;
          return (
            <button
              key={item.label || idx}
              type="button"
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              onFocus={() => setHoveredIdx(idx)}
              onBlur={() => setHoveredIdx(null)}
              className="flex-1 max-w-[84px] h-full flex flex-col items-center justify-end gap-1.5 group cursor-pointer focus:outline-none"
            >
              <span
                className={`text-[11px] font-mono tabular-nums transition-colors ${
                  isHovered ? 'font-bold text-theme-text' : 'text-theme-subtle'
                }`}
              >
                {valueFormatter(val)}
              </span>
              <div className="w-full flex-1 flex items-end justify-center">
                <div
                  className="w-full max-w-[42px] rounded-t-md transition-all duration-300"
                  style={{
                    height: `${pct}%`,
                    backgroundColor: color,
                    opacity: isHovered ? 1 : 0.88,
                  }}
                />
              </div>
            </button>
          );
        })}
      </div>
      <div className="flex items-center justify-around gap-3 px-2">
        {items.map((item, idx) => (
          <div key={item.label || idx} className="flex-1 max-w-[84px] text-center">
            <span className="text-xs font-medium text-theme-text block truncate">{item.label}</span>
            {item.hint && (
              <span className="text-[10px] font-mono text-theme-subtle block truncate">{item.hint}</span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
