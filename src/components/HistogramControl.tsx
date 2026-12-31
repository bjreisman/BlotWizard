import React, { useMemo } from 'react';
import type { LevelsSettings, RawChannelBuffer } from '../types/project';
import { computeHistogram, getDisplayDomain } from '../lib/imageRenderer';

interface Props {
  channel: RawChannelBuffer;
  levels: LevelsSettings;
  onChange: (patch: Partial<LevelsSettings>) => void;
  height?: number;
}

export const HistogramControl: React.FC<Props> = ({ channel, levels, onChange, height = 64 }) => {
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

  return (
    <div className="space-y-2">
      <svg
        viewBox={`0 0 ${w} ${height}`}
        className="w-full rounded-md bg-[#0C0E14] border border-[#252B38] overflow-hidden"
        style={{ height }}
      >
        {/* Active window highlight */}
        <rect
          x={(minPct / 100) * w}
          y={0}
          width={Math.max(1, ((maxPct - minPct) / 100) * w)}
          height={height}
          fill="rgba(34, 211, 238, 0.08)"
        />
        {/* Log-scaled histogram bars */}
        {hist.bins.map((val, i) => {
          const h = (val / hist.maxCount) * (height - 4);
          return (
            <rect
              key={i}
              x={i * barW}
              y={height - h}
              width={Math.max(1, barW - 0.5)}
              height={h}
              fill="#475569"
              opacity={0.75}
            />
          );
        })}
        {/* Min marker line */}
        <line
          x1={(minPct / 100) * w}
          y1={0}
          x2={(minPct / 100) * w}
          y2={height}
          stroke="#22d3ee"
          strokeWidth={1.5}
        />
        {/* Max marker line */}
        <line
          x1={(maxPct / 100) * w}
          y1={0}
          x2={(maxPct / 100) * w}
          y2={height}
          stroke="#34d399"
          strokeWidth={1.5}
        />
      </svg>

      {/* Sliders */}
      <div className="space-y-1.5 text-[11px]">
        <div className="flex items-center gap-2">
          <span className="w-10 text-cyan-300 font-medium">Min</span>
          <input
            type="range"
            className="studio-slider flex-1"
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
            className="w-16 bg-[#0E1118] border border-[#2A3140] rounded px-1.5 py-0.5 text-right text-[11px] text-slate-200 tabular-nums"
            value={Number(levels.min.toPrecision(4))}
            onChange={(e) => {
              const v = Number.parseFloat(e.target.value);
              if (Number.isFinite(v)) onChange({ min: Math.min(v, levels.max - 1e-5) });
            }}
          />
        </div>

        <div className="flex items-center gap-2">
          <span className="w-10 text-emerald-300 font-medium">Max</span>
          <input
            type="range"
            className="studio-slider flex-1"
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
            className="w-16 bg-[#0E1118] border border-[#2A3140] rounded px-1.5 py-0.5 text-right text-[11px] text-slate-200 tabular-nums"
            value={Number(levels.max.toPrecision(4))}
            onChange={(e) => {
              const v = Number.parseFloat(e.target.value);
              if (Number.isFinite(v)) onChange({ max: Math.max(v, levels.min + 1e-5) });
            }}
          />
        </div>

        <div className="flex items-center gap-2">
          <span className="w-10 text-slate-300 font-medium">Gamma</span>
          <input
            type="range"
            className="studio-slider flex-1"
            min={0.3}
            max={3.0}
            step={0.05}
            value={levels.gamma}
            onChange={(e) => onChange({ gamma: Number.parseFloat(e.target.value) })}
          />
          <input
            type="number"
            step={0.05}
            className="w-16 bg-[#0E1118] border border-[#2A3140] rounded px-1.5 py-0.5 text-right text-[11px] text-slate-200 tabular-nums"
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
