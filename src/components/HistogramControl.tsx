import React, { useMemo } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { CropRect, LevelsSettings, RawChannelBuffer } from '../types/project';
import {
  computeHistogram,
  computeLutTransferCurve,
  getDisplayDomain,
} from '../lib/imageRenderer';
import { type BlotTransform, computeChannelClippingStats } from '../lib/rawSampler';

interface Props {
  channel: RawChannelBuffer;
  levels: LevelsSettings;
  onChange: (patch: Partial<LevelsSettings>, recordUndo?: boolean) => void;
  crop?: CropRect;
  transform?: BlotTransform;
  height?: number;
  accent?: 'neutral' | 'red' | 'green';
  title?: string;
}

const HistogramControlInner: React.FC<Props> = ({
  channel,
  levels,
  onChange,
  crop,
  transform,
  height = 56,
  accent = 'neutral',
  title,
}) => {
  const [domainMin, domainMax] = useMemo(
    () => getDisplayDomain(channel, levels),
    [channel, levels.min, levels.max]
  );

  const hist = useMemo(
    () => computeHistogram(channel, 80, domainMin, domainMax),
    [channel, domainMin, domainMax]
  );

  const clipStats = useMemo(
    () => computeChannelClippingStats(channel, levels, crop, transform),
    [
      channel,
      levels.min,
      levels.max,
      crop?.x,
      crop?.y,
      crop?.width,
      crop?.height,
      transform?.rotationDeg,
      transform?.flipH,
      transform?.flipV,
    ]
  );

  const w = 240;
  const minPct = Math.max(0, Math.min(100, ((levels.min - domainMin) / (domainMax - domainMin)) * 100));
  const maxPct = Math.max(0, Math.min(100, ((levels.max - domainMin) / (domainMax - domainMin)) * 100));
  const barW = w / hist.bins.length;
  const isNonLinear = Math.abs(levels.gamma - 1) >= 0.01;
  const curve = useMemo(
    () => computeLutTransferCurve(levels, domainMin, domainMax, w, height),
    [levels.min, levels.max, levels.gamma, domainMin, domainMax, w, height]
  );
  const curveColor = isNonLinear ? 'var(--warn-fg)' : 'var(--hist-min-line)';

  const barColor =
    accent === 'red' ? '#dc2626' : accent === 'green' ? '#16a34a' : '#64748b';
  const fillTint =
    accent === 'red'
      ? 'rgba(220,38,38,0.12)'
      : accent === 'green'
        ? 'rgba(22,163,74,0.12)'
        : 'rgba(29,111,216,0.10)';
  const labelColor =
    accent === 'red' ? 'text-[var(--ch700-fg)]' : accent === 'green' ? 'text-[var(--ch800-fg)]' : 'text-[var(--fg-secondary)]';

  return (
    <div className="space-y-1.5">
      {title && (
        <div className={`text-[10px] font-semibold uppercase tracking-wider flex items-center gap-1.5 ${labelColor}`}>
          <span className="w-2 h-2 rounded-full" style={{ backgroundColor: barColor }} />
          <span>{title}</span>
        </div>
      )}

      <svg
        viewBox={`0 0 ${w} ${height}`}
        className="w-full rounded bg-[var(--bg-hist)] border border-[var(--border)] overflow-hidden"
        style={{ height }}
      >
        <rect
          x={(minPct / 100) * w}
          y={0}
          width={Math.max(1, ((maxPct - minPct) / 100) * w)}
          height={height}
          fill={fillTint}
        />
        {hist.bins.map((val, i) => {
          const h = (val / hist.maxCount) * (height - 4);
          return (
            <rect
              key={i}
              x={i * barW}
              y={height - h}
              width={Math.max(1, barW - 0.5)}
              height={h}
              fill={barColor}
              opacity={0.72}
            />
          );
        })}
        <line x1={(minPct / 100) * w} y1={0} x2={(minPct / 100) * w} y2={height} stroke="var(--hist-min-line)" strokeWidth={1.25} />
        <line x1={(maxPct / 100) * w} y1={0} x2={(maxPct / 100) * w} y2={height} stroke={barColor} strokeWidth={1.5} />
        {curve.xMin > 0 && (
          <line
            x1={0}
            y1={curve.yBottom}
            x2={curve.xMin}
            y2={curve.yBottom}
            stroke={curveColor}
            strokeWidth={1.1}
            strokeOpacity={0.45}
            strokeDasharray="2,2"
          />
        )}
        {curve.xMax < w && (
          <line
            x1={curve.xMax}
            y1={curve.yTop}
            x2={w}
            y2={curve.yTop}
            stroke={curveColor}
            strokeWidth={1.1}
            strokeOpacity={0.45}
            strokeDasharray="2,2"
          />
        )}
        <path
          d={curve.pathD}
          fill="none"
          stroke="var(--bg-hist)"
          strokeWidth={3.2}
          strokeOpacity={0.75}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d={curve.pathD}
          fill="none"
          stroke={curveColor}
          strokeWidth={1.75}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle
          cx={curve.xMin}
          cy={curve.yBottom}
          r={2.2}
          fill={curveColor}
          stroke="var(--bg-hist)"
          strokeWidth={0.8}
        />
        <circle
          cx={curve.xMax}
          cy={curve.yTop}
          r={2.2}
          fill={curveColor}
          stroke="var(--bg-hist)"
          strokeWidth={0.8}
        />
      </svg>

      <div className="space-y-1 text-[10.5px]">
        <div className="flex items-center gap-2">
          <span className="w-8 text-[var(--fg-muted)] font-medium">Min</span>
          <input
            type="range"
            className="bwz-slider flex-1"
            min={domainMin}
            max={Math.max(domainMin + 1e-4, domainMax)}
            step={(domainMax - domainMin) / 400}
            value={levels.min}
            onChange={(e) => {
              const v = Number.parseFloat(e.target.value);
              onChange({ min: Math.min(v, levels.max - 1e-4) });
            }}
          />
          <input
            type="number"
            className="w-16 bg-[var(--bg-input)] border border-[var(--border)] rounded px-1.5 py-0.5 text-right text-[10.5px] text-[var(--fg)] tabular-nums"
            value={Number(levels.min.toPrecision(4))}
            onChange={(e) => {
              const v = Number.parseFloat(e.target.value);
              if (Number.isFinite(v)) onChange({ min: Math.min(v, levels.max - 1e-5) });
            }}
          />
        </div>

        <div className="flex items-center gap-2">
          <span className={`w-8 font-medium ${labelColor}`}>Max</span>
          <input
            type="range"
            className="bwz-slider flex-1"
            min={domainMin}
            max={Math.max(domainMin + 1e-4, domainMax)}
            step={(domainMax - domainMin) / 400}
            value={levels.max}
            onChange={(e) => {
              const v = Number.parseFloat(e.target.value);
              onChange({ max: Math.max(v, levels.min + 1e-4) });
            }}
          />
          <input
            type="number"
            className="w-16 bg-[var(--bg-input)] border border-[var(--border)] rounded px-1.5 py-0.5 text-right text-[10.5px] text-[var(--fg)] tabular-nums"
            value={Number(levels.max.toPrecision(4))}
            onChange={(e) => {
              const v = Number.parseFloat(e.target.value);
              if (Number.isFinite(v)) onChange({ max: Math.max(v, levels.min + 1e-5) });
            }}
          />
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`w-8 font-medium ${isNonLinear ? 'text-[var(--warn-fg)]' : 'text-[var(--fg-muted)]'}`}
            title="LI-COR K / Gamma value (1.0 = linear)"
          >
            K (γ)
          </span>
          <input
            type="range"
            className="bwz-slider flex-1"
            min={0.3}
            max={3.0}
            step={0.05}
            value={levels.gamma}
            onChange={(e) => onChange({ gamma: Number.parseFloat(e.target.value) })}
          />
          <input
            type="number"
            step={0.05}
            className={`w-16 bg-[var(--bg-input)] border rounded px-1.5 py-0.5 text-right text-[10.5px] tabular-nums ${
              isNonLinear
                ? 'border-[var(--warn-border)] text-[var(--warn-fg)] font-medium'
                : 'border-[var(--border)] text-[var(--fg)]'
            }`}
            value={Number(levels.gamma.toFixed(2))}
            onChange={(e) => {
              const v = Number.parseFloat(e.target.value);
              if (Number.isFinite(v)) onChange({ gamma: Math.max(0.1, Math.min(5, v)) });
            }}
          />
        </div>
        {(clipStats.displayHighlightClippedPx > 0 || clipStats.backgroundClippedPx > 0) && (
          <div className="flex items-center justify-between text-[9.5px] text-[var(--fg-muted)] tabular-nums px-0.5">
            <span>Highlight clip: {clipStats.displayHighlightClippedPct.toFixed(1)}%</span>
            <span>Bg clip: {clipStats.backgroundClippedPct.toFixed(1)}%</span>
          </div>
        )}
        {clipStats.rawSaturatedPx > 0 && (
          <div className="flex items-center gap-1.5 px-2 py-1 rounded bg-[var(--danger-bg)] border border-[var(--danger-border)] text-[var(--danger-fg)] text-[10px]">
            <AlertTriangle className="w-3 h-3 shrink-0" />
            <span className="tabular-nums">
              Raw sensor saturation: {clipStats.rawSaturatedPx} px ({clipStats.rawSaturatedPct.toFixed(1)}%) in crop
            </span>
          </div>
        )}
        {clipStats.excessiveBackgroundClipping && (
          <div className="flex items-center justify-between gap-1.5 px-2 py-1 rounded bg-blue-500/10 border border-blue-500/35 text-[var(--info-fg)] text-[10px]">
            <span className="flex items-center gap-1 min-w-0 tabular-nums">
              <AlertTriangle className="w-3 h-3 shrink-0" />
              <span className="truncate">
                Background clipped ({clipStats.backgroundClippedPct.toFixed(1)}% of crop)
              </span>
            </span>
            {clipStats.preserveBackgroundLevel !== null && (
              <button
                type="button"
                onClick={() =>
                  onChange(
                    clipStats.isBrightBg
                      ? { max: clipStats.preserveBackgroundLevel! }
                      : { min: clipStats.preserveBackgroundLevel! },
                    true
                  )
                }
                className="shrink-0 underline hover:opacity-80 font-medium"
              >
                Preserve Background
              </button>
            )}
          </div>
        )}
        {isNonLinear && (
          <div className="flex items-center justify-between gap-1.5 px-2 py-1 rounded bg-[var(--warn-bg)] border border-[var(--warn-border)] text-[var(--warn-fg)] text-[10px]">
            <span className="flex items-center gap-1 min-w-0">
              <AlertTriangle className="w-3 h-3 shrink-0" />
              <span className="truncate">Non-linear display (K ≠ 1.0)</span>
            </span>
            <button
              type="button"
              onClick={() => onChange({ gamma: 1.0 }, true)}
              className="shrink-0 underline hover:opacity-80 font-medium"
            >
              Reset
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export const HistogramControl = React.memo(
  HistogramControlInner,
  (prev, next) =>
    prev.onChange === next.onChange &&
    prev.channel.sha256 === next.channel.sha256 &&
    (prev.channel.tiffPageIndex ?? 0) === (next.channel.tiffPageIndex ?? 0) &&
    prev.channel.channelName === next.channel.channelName &&
    prev.channel.width === next.channel.width &&
    prev.channel.height === next.channel.height &&
    prev.levels.min === next.levels.min &&
    prev.levels.max === next.levels.max &&
    prev.levels.gamma === next.levels.gamma &&
    prev.levels.invert === next.levels.invert &&
    prev.levels.colormap === next.levels.colormap &&
    prev.crop?.x === next.crop?.x &&
    prev.crop?.y === next.crop?.y &&
    prev.crop?.width === next.crop?.width &&
    prev.crop?.height === next.crop?.height &&
    (prev.transform?.rotationDeg ?? 0) === (next.transform?.rotationDeg ?? 0) &&
    Boolean(prev.transform?.flipH) === Boolean(next.transform?.flipH) &&
    Boolean(prev.transform?.flipV) === Boolean(next.transform?.flipV) &&
    prev.height === next.height &&
    prev.accent === next.accent &&
    prev.title === next.title
);
