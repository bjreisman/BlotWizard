import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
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
  const showToast = useProjectStore((s) => s.showToast);

  const strip = strips.find((s) => s.id === selectedStripId) ?? null;
  const blot = strip ? blots.find((b) => b.id === strip.blotId) ?? null : null;

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [drag, setDrag] = useState<DragMode | null>(null);
  const [hoverY, setHoverY] = useState<number | null>(null);

  const rotatedCanvas = useMemo(() => {
    if (!strip || !blot || !blot.channels[strip.channel]) return null;
    return renderCompositePreviewCanvas(strip, blot, { showSaturation });
  }, [
    strip?.id,
    strip?.channel,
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
    if (!strip || !blot || !blot.channels[strip.channel]) return { width: 1, height: 1 };
    const ch = blot.channels[strip.channel];
    return getRotatedDimensions(ch.width, ch.height, strip.rotationDeg);
  }, [strip?.channel, strip?.rotationDeg, blot]);

  // Fit blot inside viewport on strip change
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

  // Paint rendered canvas into display canvas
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

    // Crop move if clicked inside crop box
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
    if (editorTool === 'mw') {
      setHoverY(Math.max(0, Math.min(imgDims.height, pt.y)));
    } else {
      setHoverY(null);
    }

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
    if (e.dataTransfer.files?.length) {
      void importFiles(e.dataTransfer.files);
    }
  };

  if (!strip || !blot) {
    return (
      <main
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDrop}
        className="flex-1 bg-[#0B0D12] flex items-center justify-center p-8"
      >
        <div className="max-w-md text-center border border-dashed border-[#2A3244] rounded-2xl p-10 bg-[#12161F]/60">
          <div className="w-12 h-12 rounded-xl bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center mx-auto mb-4">
            <Sparkles className="w-6 h-6 text-cyan-400" />
          </div>
          <h2 className="text-base font-semibold text-slate-100">Drop LI-COR scans to begin</h2>
          <p className="text-xs text-slate-400 mt-2 leading-relaxed">
            Import a LI-COR Image Studio <code className="text-cyan-300">.zip</code> archive (700/800 nm float16 TIFFs + metadata), standalone <code className="text-cyan-300">.tif</code>, or <code className="text-cyan-300">.png</code> blots. All processing runs 100% locally in your browser.
          </p>
          <p className="text-[11px] text-slate-500 mt-4">
            Use the <span className="text-slate-300">Import Blot</span> button in the top bar or drag files anywhere onto this window.
          </p>
        </div>
      </main>
    );
  }

  const c = strip.crop;
  const cursorClass =
    editorTool === 'mw'
      ? 'cursor-crosshair'
      : editorTool === 'horizon'
        ? 'cursor-crosshair'
        : 'cursor-default';

  return (
    <main className="flex-1 bg-[#0B0D12] flex flex-col min-w-0 relative overflow-hidden">
      {/* Editor Toolbar */}
      <div className="h-10 shrink-0 bg-[#11141D] border-b border-[#252B38] px-3 flex items-center justify-between gap-3 select-none">
        <div className="flex items-center gap-1">
          <button
            onClick={() => setEditorTool('crop')}
            className={`px-2.5 py-1 rounded text-xs font-medium flex items-center gap-1.5 border transition-colors ${
              editorTool === 'crop'
                ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40'
                : 'text-slate-400 border-transparent hover:text-slate-200 hover:bg-[#1B2130]'
            }`}
          >
            <Crop className="w-3.5 h-3.5" />
            <span>Crop Mask</span>
          </button>
          <button
            onClick={() => setEditorTool('horizon')}
            className={`px-2.5 py-1 rounded text-xs font-medium flex items-center gap-1.5 border transition-colors ${
              editorTool === 'horizon'
                ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40'
                : 'text-slate-400 border-transparent hover:text-slate-200 hover:bg-[#1B2130]'
            }`}
            title="Click and drag along a tilted band to auto-level rotation"
          >
            <Ruler className="w-3.5 h-3.5" />
            <span>Level Horizon</span>
          </button>
          <button
            onClick={() => setEditorTool('mw')}
            className={`px-2.5 py-1 rounded text-xs font-medium flex items-center gap-1.5 border transition-colors ${
              editorTool === 'mw'
                ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                : 'text-slate-400 border-transparent hover:text-slate-200 hover:bg-[#1B2130]'
            }`}
            title="Click on a ladder band to place a molecular weight marker"
          >
            <Tag className="w-3.5 h-3.5" />
            <span>Pick MW ({activeMwKda} kDa)</span>
          </button>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <button
            onClick={() => setShowLaneGuides(!showLaneGuides)}
            className={`px-2 py-1 rounded flex items-center gap-1 border text-[11px] ${
              showLaneGuides
                ? 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
            title="Toggle lane guide overlay"
          >
            <Grid className="w-3 h-3" />
            <span>Lanes</span>
          </button>
          <button
            onClick={() => setShowSaturation(!showSaturation)}
            className={`px-2 py-1 rounded border text-[11px] ${
              showSaturation
                ? 'border-fuchsia-500/40 bg-fuchsia-500/15 text-fuchsia-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
            title="Highlight clipped/saturated pixels in magenta"
          >
            Sat
          </button>

          <div className="h-4 w-px bg-[#252B38]" />

          <button onClick={() => setZoom((z) => Math.max(0.2, z * 0.85))} className="p-1 text-slate-400 hover:text-slate-100">
            <Minus className="w-3.5 h-3.5" />
          </button>
          <span className="w-11 text-center text-[11px] tabular-nums text-slate-300">
            {Math.round(zoom * 100)}%
          </span>
          <button onClick={() => setZoom((z) => Math.min(8, z * 1.18))} className="p-1 text-slate-400 hover:text-slate-100">
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button onClick={fitToView} title="Fit blot to view" className="p-1 text-slate-400 hover:text-slate-100">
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
          backgroundImage:
            'radial-gradient(circle at 1px 1px, rgba(148,163,184,0.12) 1px, transparent 0)',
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
            className="block shadow-2xl shadow-black/70 select-none pointer-events-none"
            style={{ imageRendering: zoom >= 2 ? 'pixelated' : 'auto' }}
          />

          {/* Interactive SVG Overlay */}
          <svg
            width={imgDims.width}
            height={imgDims.height}
            viewBox={`0 0 ${imgDims.width} ${imgDims.height}`}
            className="absolute inset-0 overflow-visible"
          >
            {/* Dimmed outer mask */}
            <path
              fillRule="evenodd"
              fill="rgba(7, 10, 16, 0.58)"
              d={`M0,0 H${imgDims.width} V${imgDims.height} H0 Z M${c.x},${c.y} H${c.x + c.width} V${c.y + c.height} H${c.x} Z`}
              className="pointer-events-none"
            />

            {/* Crop border */}
            <rect
              x={c.x}
              y={c.y}
              width={c.width}
              height={c.height}
              fill="transparent"
              stroke="#22d3ee"
              strokeWidth={1.6 / zoom}
              className="pointer-events-none"
            />

            {/* Lane guides */}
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
                    stroke="rgba(34,211,238,0.38)"
                    strokeWidth={1 / zoom}
                    strokeDasharray={`${4 / zoom},${3 / zoom}`}
                    className="pointer-events-none"
                  />
                );
              })}

            {/* Placed MW Marker Lines */}
            {strip.mwMarkers.map((m) => (
              <g key={m.id} className="pointer-events-none">
                <line
                  x1={0}
                  y1={m.yPx}
                  x2={imgDims.width}
                  y2={m.yPx}
                  stroke={m.visible ? '#fbbf24' : '#64748b'}
                  strokeWidth={1.2 / zoom}
                  strokeDasharray={m.visible ? `${5 / zoom},${3 / zoom}` : `${2 / zoom},${4 / zoom}`}
                />
                <rect
                  x={Math.max(2, c.x - 44 / zoom)}
                  y={m.yPx - 8 / zoom}
                  width={40 / zoom}
                  height={16 / zoom}
                  rx={3 / zoom}
                  fill="#fbbf24"
                />
                <text
                  x={Math.max(2, c.x - 44 / zoom) + 20 / zoom}
                  y={m.yPx + 3.5 / zoom}
                  fontSize={10 / zoom}
                  fontWeight={700}
                  fill="#0b0e14"
                  textAnchor="middle"
                >
                  {m.kDa}
                </text>
              </g>
            ))}

            {/* MW Hover Hairline */}
            {editorTool === 'mw' && hoverY !== null && (
              <g className="pointer-events-none">
                <line
                  x1={0}
                  y1={hoverY}
                  x2={imgDims.width}
                  y2={hoverY}
                  stroke="#f59e0b"
                  strokeWidth={1.2 / zoom}
                />
                <text
                  x={Math.max(6 / zoom, c.x + 6 / zoom)}
                  y={hoverY - 5 / zoom}
                  fontSize={11 / zoom}
                  fontWeight={700}
                  fill="#fbbf24"
                >
                  Click: {activeMwKda} kDa
                </text>
              </g>
            )}

            {/* Horizon Leveling Line */}
            {drag?.kind === 'horizon' && (
              <line
                x1={drag.x1}
                y1={drag.y1}
                x2={drag.x2}
                y2={drag.y2}
                stroke="#34d399"
                strokeWidth={2 / zoom}
                strokeDasharray={`${6 / zoom},${4 / zoom}`}
                className="pointer-events-none"
              />
            )}

            {/* Resize Handles (only in Crop tool) */}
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
                  fill="#0f172a"
                  stroke="#22d3ee"
                  strokeWidth={1.6 / zoom}
                  style={{ cursor: h.cursor }}
                  onPointerDown={handleHandleDown(h.id)}
                />
              ))}
          </svg>
        </div>

        {/* Bottom Status Hint */}
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 bg-[#141720]/90 backdrop-blur border border-[#252B38] rounded-full px-3.5 py-1 text-[11px] text-slate-300 pointer-events-none flex items-center gap-3">
          <span>
            {editorTool === 'crop' && 'Drag box or handles to crop · Alt+Drag or scroll wheel to pan/zoom'}
            {editorTool === 'horizon' && 'Click and drag along a band to level rotation horizontally'}
            {editorTool === 'mw' && `Click directly on the ${activeMwKda} kDa ladder band (turn on 700 nm overlay if needed)`}
          </span>
          <span className="text-slate-500">|</span>
          <span className="tabular-nums text-cyan-300">
            Crop {c.width}×{c.height} px
          </span>
        </div>
      </div>
    </main>
  );
};
