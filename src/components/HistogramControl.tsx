import React, { useMemo } from 'react';
import type { LevelsSettings, RawChannelBuffer } from '../types/project';
import { computeHistogram, getDisplayDomain } from '../lib/imageRenderer';

interface Props {
  channel: RawChannelBuffer;
  levels: LevelsSettings;
  onChange: (patch: Partial<LevelsSettings>) => void;
  height?: number;
  accent?: 'neutral' | 'red' | 'green';
  title?: string;
}

const HistogramControlInner: React.FC<Props> = ({
  channel,
  levels,
  onChange,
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

  const w = 240;
  const minPct = Math.max(0, Math.min(100, ((levels.min - domainMin) / (domainMax - domainMin)) * 100));
  const maxPct = Math.max(0, Math.min(100, ((levels.max - domainMin) / (domainMax - domainMin)) * 100));
  const barW = w / hist.bins.length;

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
          <span className="w-8 text-[var(--fg-muted)] font-medium" title="LI-COR K / Gamma value (1.0 = linear)">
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
            className="w-16 bg-[var(--bg-input)] border border-[var(--border)] rounded px-1.5 py-0.5 text-right text-[10.5px] text-[var(--fg)] tabular-nums"
            value={Number(levels.gamma.toFixed(2))}
            onChange={(e) => {
              const v = Number.parseFloat(e.target.value);
              if (Number.isFinite(v)) onChange({ gamma: Math.max(0.1, Math.min(5, v)) });
            }}
          />
        </div>
      </div>
    </div>
  );
};

export const HistogramControl = React.memo(
  HistogramControlInner,
  (prev, next) =>
    prev.channel.sha256 === next.channel.sha256 &&
    prev.levels.min === next.levels.min &&
    prev.levels.max === next.levels.max &&
    prev.levels.gamma === next.levels.gamma &&
    prev.levels.invert === next.levels.invert &&
    prev.levels.colormap === next.levels.colormap &&
    prev.height === next.height &&
    prev.accent === next.accent &&
    prev.title === next.title
);
