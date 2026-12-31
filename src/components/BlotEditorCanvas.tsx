import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Crop,
  Grid,
  Maximize2,
  Minus,
  Plus,
  Ruler,
  Sparkles,
  Tag,
} from 'lucide-react';
import {
  getRotatedDimensions,
  renderCompositePreviewCanvas,
} from '../lib/imageRenderer';
import { useProjectStore } from '../store/useProjectStore';

type DragMode =
  | { kind: 'move'; startX: number; startY: number; origCrop: { x: number; y: number; width: number; height: number } }
  | { kind: 'handle'; handle: string; startX: number; startY: number; origCrop: { x: number; y: number; width: number; height: number } }
  | { kind: 'horizon'; x1: number; y1: number; x2: number; y2: number }
  | { kind: 'pan'; startX: number; startY: number; origPanX: number; origPanY: number };

export const BlotEditorCanvas: React.FC = () => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const blots = useProjectStore((s) => s.blots);
  const strips = useProjectStore((s) => s.strips);
  const selectedStripId = useProjectStore((s) => s.selectedStripId);
  const editorTool = useProjectStore((s) => s.editorTool);
  const setEditorTool = useProjectStore((s) => s.setEditorTool);
  const activeMwKda = useProjectStore((s) => s.activeMwKda);
  const showLaneGuides = useProjectStore((s) => s.showLaneGuides);
  const setShowLaneGuides = useProjectStore((s) => s.setShowLaneGuides);
  const showSaturation = useProjectStore((s) => s.showSaturation);
  const setShowSaturation = useProjectStore((s) => s.setShowSaturation);
  const lanes = useProjectStore((s) => s.lanes);
  const updateStrip = useProjectStore((s) => s.updateStrip);
  const updateStripCrop = useProjectStore((s) => s.updateStripCrop);
  const addMwMarker = useProjectStore((s) => s.addMwMarker);
  const importFiles = useProjectStore((s) => s.importFiles);
  const setActiveTab = useProjectStore((s) => s.setActiveTab);
  const showToast = useProjectStore((s) => s.showToast);

  const strip = strips.find((s) => s.id === selectedStripId) ?? null;
  const blot = strip ? blots.find((b) => b.id === strip.blotId) ?? null : null;

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [drag, setDrag] = useState<DragMode | null>(null);
  const [hoverY, setHoverY] = useState<number | null>(null);

  const rotatedCanvas = useMemo(() => {
    if (!strip || !blot) return null;
    return renderCompositePreviewCanvas(strip, blot, { showSaturation });
  }, [
    strip?.id,
    strip?.channel,
    strip?.displayMode,
    strip?.dualColorScheme,
    strip?.dualInvertBg,
    strip?.dualChannels?.show700,
    strip?.dualChannels?.show800,
    strip?.dualChannels?.levels700.min,
    strip?.dualChannels?.levels700.max,
    strip?.dualChannels?.levels700.gamma,
    strip?.dualChannels?.levels800.min,
    strip?.dualChannels?.levels800.max,
    strip?.dualChannels?.levels800.gamma,
    strip?.levels.min,
    strip?.levels.max,
    strip?.levels.gamma,
    strip?.levels.invert,
    strip?.levels.colormap,
    strip?.rotationDeg,
    strip?.flipH,
    strip?.flipV,
    strip?.showReferenceOverlay,
    strip?.referenceChannel,
    strip?.referenceOpacity,
    strip?.referenceColor,
    strip?.referenceLevels?.min,
    strip?.referenceLevels?.max,
    blot,
    showSaturation,
  ]);

  const imgDims = useMemo(() => {
    if (!strip || !blot) return { width: 1, height: 1 };
    const ch = blot.channels[strip.channel] ?? Object.values(blot.channels)[0];
    return getRotatedDimensions(ch.width, ch.height, strip.rotationDeg);
  }, [strip?.channel, strip?.rotationDeg, blot]);

  const fitToView = () => {
    const el = containerRef.current;
    if (!el || !strip || !blot) return;
    const rect = el.getBoundingClientRect();
    const pad = 48;
    const scaleX = (rect.width - pad * 2) / imgDims.width;
    const scaleY = (rect.height - pad * 2) / imgDims.height;
    setZoom(Math.max(0.2, Math.min(4, Math.min(scaleX, scaleY))));
    setPan({ x: 0, y: 0 });
  };

  useEffect(() => {
    fitToView();
  }, [strip?.id, blot?.id]);

  useEffect(() => {
    const dst = canvasRef.current;
    if (!dst || !rotatedCanvas) return;
    dst.width = rotatedCanvas.width;
    dst.height = rotatedCanvas.height;
    const ctx = dst.getContext('2d')!;
    ctx.drawImage(rotatedCanvas, 0, 0);
  }, [rotatedCanvas]);

  const clientToImg = (clientX: number, clientY: number): { x: number; y: number } => {
    const el = containerRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    const cx = rect.width / 2 + pan.x;
    const cy = rect.height / 2 + pan.y;
    const x = (clientX - rect.left - cx) / zoom + imgDims.width / 2;
    const y = (clientY - rect.top - cy) / zoom + imgDims.height / 2;
    return { x, y };
  };

  const handleWheel = (e: React.WheelEvent) => {
    if (!strip) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    setZoom((z) => Math.max(0.15, Math.min(8, z * factor)));
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (!strip) return;
    if (e.button === 1 || (e.button === 0 && e.altKey)) {
      setDrag({ kind: 'pan', startX: e.clientX, startY: e.clientY, origPanX: pan.x, origPanY: pan.y });
      return;
    }

    const pt = clientToImg(e.clientX, e.clientY);

    if (editorTool === 'mw') {
      const clampedY = Math.max(0, Math.min(imgDims.height, pt.y));
      addMwMarker(strip.id, activeMwKda, clampedY);
      showToast(`Placed ${activeMwKda} kDa marker at y=${Math.round(clampedY)} px`);
      return;
    }

    if (editorTool === 'horizon') {
      setDrag({ kind: 'horizon', x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y });
      return;
    }

    const c = strip.crop;
    if (pt.x >= c.x && pt.x <= c.x + c.width && pt.y >= c.y && pt.y <= c.y + c.height) {
      setDrag({ kind: 'move', startX: pt.x, startY: pt.y, origCrop: { ...c } });
    } else {
      setDrag({ kind: 'pan', startX: e.clientX, startY: e.clientY, origPanX: pan.x, origPanY: pan.y });
    }
  };

  const handleHandleDown = (handle: string) => (e: React.PointerEvent) => {
    if (!strip) return;
    e.stopPropagation();
    const pt = clientToImg(e.clientX, e.clientY);
    setDrag({ kind: 'handle', handle, startX: pt.x, startY: pt.y, origCrop: { ...strip.crop } });
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!strip) return;
    const pt = clientToImg(e.clientX, e.clientY);
    if (editorTool === 'mw') setHoverY(Math.max(0, Math.min(imgDims.height, pt.y)));
    else setHoverY(null);

    if (!drag) return;
    if (drag.kind === 'pan') {
      setPan({ x: drag.origPanX + (e.clientX - drag.startX), y: drag.origPanY + (e.clientY - drag.startY) });
      return;
    }
    if (drag.kind === 'horizon') {
      setDrag({ ...drag, x2: pt.x, y2: pt.y });
      return;
    }

    const dx = pt.x - drag.startX;
    const dy = pt.y - drag.startY;
    const orig = drag.origCrop;

    if (drag.kind === 'move') {
      const x = Math.max(0, Math.min(imgDims.width - orig.width, orig.x + dx));
      const y = Math.max(0, Math.min(imgDims.height - orig.height, orig.y + dy));
      updateStripCrop(strip.id, { ...orig, x: Math.round(x), y: Math.round(y) });
      return;
    }

    if (drag.kind === 'handle') {
      let { x, y, width, height } = orig;
      const h = drag.handle;
      if (h.includes('w')) {
        const nx = Math.max(0, Math.min(orig.x + orig.width - 12, orig.x + dx));
        width = orig.x + orig.width - nx;
        x = nx;
      }
      if (h.includes('e')) {
        width = Math.max(12, Math.min(imgDims.width - orig.x, orig.width + dx));
      }
      if (h.includes('n')) {
        const ny = Math.max(0, Math.min(orig.y + orig.height - 10, orig.y + dy));
        height = orig.y + orig.height - ny;
        y = ny;
      }
      if (h.includes('s')) {
        height = Math.max(10, Math.min(imgDims.height - orig.y, orig.height + dy));
      }
      updateStripCrop(strip.id, {
        x: Math.round(x),
        y: Math.round(y),
        width: Math.round(width),
        height: Math.round(height),
      });
    }
  };

  const handlePointerUp = () => {
    if (!drag || !strip) {
      setDrag(null);
      return;
    }
    if (drag.kind === 'horizon') {
      const dx = drag.x2 - drag.x1;
      const dy = drag.y2 - drag.y1;
      if (Math.hypot(dx, dy) > 10) {
        let angle = (Math.atan2(dy, dx) * 180) / Math.PI;
        if (angle > 90) angle -= 180;
        if (angle < -90) angle += 180;
        const newRot = Math.round((strip.rotationDeg - angle) * 10) / 10;
        updateStrip(strip.id, { rotationDeg: Math.max(-180, Math.min(180, newRot)) }, true);
        setEditorTool('crop');
        showToast(`Leveled blot by ${(-angle).toFixed(1)}°`);
      }
    }
    setDrag(null);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer.files?.length) void importFiles(e.dataTransfer.files);
  };

  if (!strip || !blot) {
    return (
      <main
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDrop}
        className="flex-1 bg-[var(--bg-viewport)] flex items-center justify-center p-8"
      >
        <div className="max-w-md text-center border border-dashed border-[var(--border-strong)] rounded-2xl p-10 bg-[var(--bg-card)] shadow-xs">
          <Sparkles className="w-6 h-6 text-[var(--accent-text)] mx-auto mb-3" />
          <h2 className="text-sm font-semibold text-[var(--fg)]">Add a strip to start processing</h2>
          <p className="text-xs text-[var(--fg-muted)] mt-2 leading-relaxed">
            Pick a <span className="text-[var(--ch700-fg)] font-semibold">700</span>, <span className="text-[var(--ch800-fg)] font-semibold">800</span>, or <span className="text-[var(--warn-fg)] font-semibold">Dual R/G</span> button in the left panel (or go back to Step 1 to load files).
          </p>
        </div>
      </main>
    );
  }

  const c = strip.crop;
  const cursorClass = editorTool === 'mw' || editorTool === 'horizon' ? 'cursor-crosshair' : 'cursor-default';

  return (
    <main className="flex-1 bg-[var(--bg-viewport)] flex flex-col min-w-0 relative overflow-hidden">
      {/* Guided Mini-Step Banner */}
      <div className="h-9 shrink-0 bg-[var(--bg-panel)] border-b border-[var(--border)] px-3 flex items-center justify-between gap-2 text-[11px] select-none">
        <div className="flex items-center gap-2 text-[var(--fg-secondary)] min-w-0 truncate">
          <span className="font-semibold text-[var(--fg)] truncate max-w-[140px]">{strip.name}</span>
          <span className="opacity-40">·</span>
          <span className="text-[var(--fg-muted)] hidden lg:inline">
            <strong className="text-[var(--accent-text)]">①</strong> Channel →{' '}
            <strong className="text-[var(--accent-text)]">②</strong> Levels →{' '}
            <strong className="text-[var(--accent-text)]">③</strong> Crop/MW →{' '}
            <strong className="text-[var(--accent-text)]">④</strong> Antibody
          </span>
        </div>
        <button
          onClick={() => setActiveTab('figure')}
          className="px-2.5 py-1 rounded bg-[var(--accent-soft)] hover:opacity-90 border border-[var(--accent-border)] text-[var(--accent-text)] font-medium flex items-center gap-1 shrink-0"
        >
          <span>Next: Compose Figure</span>
          <ArrowRight className="w-3 h-3" />
        </button>
      </div>

      {/* Editor Toolbar */}
      <div className="h-9 shrink-0 bg-[var(--bg-panel-bar)] border-b border-[var(--border)] px-3 flex items-center justify-between gap-3 select-none">
        <div className="flex items-center gap-1">
          <button
            onClick={() => setEditorTool('crop')}
            className={`px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 border ${
              editorTool === 'crop'
                ? 'bg-[var(--bg-card)] text-[var(--accent-text)] border-[var(--accent-border)] shadow-xs'
                : 'text-[var(--fg-muted)] border-transparent hover:text-[var(--fg)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            <Crop className="w-3 h-3" /> Crop
          </button>
          <button
            onClick={() => setEditorTool('horizon')}
            className={`px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 border ${
              editorTool === 'horizon'
                ? 'bg-[var(--bg-card)] text-[var(--accent-text)] border-[var(--accent-border)] shadow-xs'
                : 'text-[var(--fg-muted)] border-transparent hover:text-[var(--fg)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            <Ruler className="w-3 h-3" /> Level
          </button>
          <button
            onClick={() => setEditorTool('mw')}
            className={`px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 border ${
              editorTool === 'mw'
                ? 'bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)] shadow-xs'
                : 'text-[var(--fg-muted)] border-transparent hover:text-[var(--fg)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            <Tag className="w-3 h-3" /> MW ({activeMwKda} kDa)
          </button>
        </div>

        <div className="flex items-center gap-2 text-[11px]">
          <button
            onClick={() => setShowLaneGuides(!showLaneGuides)}
            className={`px-2 py-0.5 rounded flex items-center gap-1 border ${
              showLaneGuides ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]' : 'border-transparent text-[var(--fg-muted)]'
            }`}
          >
            <Grid className="w-3 h-3" /> Lanes
          </button>
          <button
            onClick={() => setShowSaturation(!showSaturation)}
            className={`px-2 py-0.5 rounded border ${
              showSaturation ? 'border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-fg)]' : 'border-transparent text-[var(--fg-muted)]'
            }`}
            title="Highlight saturated pixels in yellow"
          >
            Sat
          </button>
          <div className="h-3.5 w-px bg-[var(--border-strong)]" />
          <button onClick={() => setZoom((z) => Math.max(0.2, z * 0.85))} className="p-0.5 text-[var(--fg-muted)] hover:text-[var(--fg)]">
            <Minus className="w-3.5 h-3.5" />
          </button>
          <span className="w-10 text-center tabular-nums text-[var(--fg-secondary)]">{Math.round(zoom * 100)}%</span>
          <button onClick={() => setZoom((z) => Math.min(8, z * 1.18))} className="p-0.5 text-[var(--fg-muted)] hover:text-[var(--fg)]">
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button onClick={fitToView} title="Fit to view" className="p-0.5 text-[var(--fg-muted)] hover:text-[var(--fg)]">
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Viewport */}
      <div
        ref={containerRef}
        className={`flex-1 relative overflow-hidden ${cursorClass}`}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          setHoverY(null);
          if (drag) setDrag(null);
        }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDrop}
        style={{
          backgroundImage: 'radial-gradient(circle at 1px 1px, var(--viewport-dot) 1px, transparent 0)',
          backgroundSize: '20px 20px',
        }}
      >
        <div
          className="absolute left-1/2 top-1/2 origin-center"
          style={{
            width: imgDims.width,
            height: imgDims.height,
            transform: `translate(calc(-50% + ${pan.x}px), calc(-50% + ${pan.y}px)) scale(${zoom})`,
          }}
        >
          <canvas
            ref={canvasRef}
            className="block shadow-xl shadow-black/25 select-none pointer-events-none"
            style={{ imageRendering: zoom >= 2 ? 'pixelated' : 'auto' }}
          />

          <svg
            width={imgDims.width}
            height={imgDims.height}
            viewBox={`0 0 ${imgDims.width} ${imgDims.height}`}
            className="absolute inset-0 overflow-visible"
          >
            <path
              fillRule="evenodd"
              fill="var(--crop-mask)"
              d={`M0,0 H${imgDims.width} V${imgDims.height} H0 Z M${c.x},${c.y} H${c.x + c.width} V${c.y + c.height} H${c.x} Z`}
              className="pointer-events-none"
            />
            <rect
              x={c.x}
              y={c.y}
              width={c.width}
              height={c.height}
              fill="transparent"
              stroke="var(--crop-stroke)"
              strokeWidth={1.6 / zoom}
              className="pointer-events-none"
            />

            {showLaneGuides &&
              lanes.map((lane, i) => {
                if (i === 0) return null;
                const gx = c.x + (i / lanes.length) * c.width;
                return (
                  <line
                    key={lane.id}
                    x1={gx}
                    y1={c.y}
                    x2={gx}
                    y2={c.y + c.height}
                    stroke="var(--crop-stroke)"
                    strokeOpacity={0.45}
                    strokeWidth={1 / zoom}
                    strokeDasharray={`${4 / zoom},${3 / zoom}`}
                    className="pointer-events-none"
                  />
                );
              })}

            {strip.mwMarkers.map((m) => (
              <g key={m.id} className="pointer-events-none">
                <line
                  x1={0}
                  y1={m.yPx}
                  x2={imgDims.width}
                  y2={m.yPx}
                  stroke={m.visible ? '#d97706' : '#64748b'}
                  strokeWidth={1.2 / zoom}
                  strokeDasharray={m.visible ? `${5 / zoom},${3 / zoom}` : `${2 / zoom},${4 / zoom}`}
                />
                <rect
                  x={Math.max(2, c.x - 42 / zoom)}
                  y={m.yPx - 8 / zoom}
                  width={38 / zoom}
                  height={16 / zoom}
                  rx={3 / zoom}
                  fill="#f59e0b"
                />
                <text
                  x={Math.max(2, c.x - 42 / zoom) + 19 / zoom}
                  y={m.yPx + 3.5 / zoom}
                  fontSize={10 / zoom}
                  fontWeight={700}
                  fill="#0b0e12"
                  textAnchor="middle"
                >
                  {m.kDa}
                </text>
              </g>
            ))}

            {editorTool === 'mw' && hoverY !== null && (
              <g className="pointer-events-none">
                <line x1={0} y1={hoverY} x2={imgDims.width} y2={hoverY} stroke="#d97706" strokeWidth={1.2 / zoom} />
                <text x={Math.max(6 / zoom, c.x + 6 / zoom)} y={hoverY - 5 / zoom} fontSize={11 / zoom} fontWeight={700} fill="#d97706">
                  Click: {activeMwKda} kDa
                </text>
              </g>
            )}

            {drag?.kind === 'horizon' && (
              <line x1={drag.x1} y1={drag.y1} x2={drag.x2} y2={drag.y2} stroke="#16a34a" strokeWidth={2 / zoom} strokeDasharray={`${6 / zoom},${4 / zoom}`} className="pointer-events-none" />
            )}

            {editorTool === 'crop' &&
              [
                { id: 'nw', x: c.x, y: c.y, cursor: 'nwse-resize' },
                { id: 'n', x: c.x + c.width / 2, y: c.y, cursor: 'ns-resize' },
                { id: 'ne', x: c.x + c.width, y: c.y, cursor: 'nesw-resize' },
                { id: 'e', x: c.x + c.width, y: c.y + c.height / 2, cursor: 'ew-resize' },
                { id: 'se', x: c.x + c.width, y: c.y + c.height, cursor: 'nwse-resize' },
                { id: 's', x: c.x + c.width / 2, y: c.y + c.height, cursor: 'ns-resize' },
                { id: 'sw', x: c.x, y: c.y + c.height, cursor: 'nesw-resize' },
                { id: 'w', x: c.x, y: c.y + c.height / 2, cursor: 'ew-resize' },
              ].map((h) => (
                <rect
                  key={h.id}
                  x={h.x - 5 / zoom}
                  y={h.y - 5 / zoom}
                  width={10 / zoom}
                  height={10 / zoom}
                  rx={2 / zoom}
                  fill="var(--bg-card)"
                  stroke="var(--crop-stroke)"
                  strokeWidth={1.6 / zoom}
                  style={{ cursor: h.cursor }}
                  onPointerDown={handleHandleDown(h.id)}
                />
              ))}
          </svg>
        </div>

        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 bg-[var(--bg-card)]/95 backdrop-blur border border-[var(--border-strong)] rounded-full px-3.5 py-1 text-[10.5px] text-[var(--fg-secondary)] shadow-md pointer-events-none flex items-center gap-3">
          <span>
            {editorTool === 'crop' && 'Drag crop box or handles · Alt+Drag / scroll to pan & zoom'}
            {editorTool === 'horizon' && 'Drag along a tilted band to auto-level rotation'}
            {editorTool === 'mw' && `Click the ${activeMwKda} kDa ladder band`}
          </span>
          <span className="opacity-35">|</span>
          <span className="tabular-nums font-medium text-[var(--accent-text)]">{c.width}×{c.height} px</span>
        </div>
      </div>
    </main>
  );
};
