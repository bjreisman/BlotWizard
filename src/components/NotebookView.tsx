import React from 'react';
import { AlertTriangle, CheckCircle2, ShieldCheck } from 'lucide-react';
import { useProjectStore } from '../store/useProjectStore';

export const NotebookView: React.FC = () => {
  const metadata = useProjectStore((s) => s.metadata);
  const updateMetadata = useProjectStore((s) => s.updateMetadata);
  const strips = useProjectStore((s) => s.strips);
  const blots = useProjectStore((s) => s.blots);
  const updateStrip = useProjectStore((s) => s.updateStrip);

  const blotMap = new Map(blots.map((b) => [b.id, b]));

  const field = (
    label: string,
    key: keyof typeof metadata,
    placeholder = ''
  ) => (
    <label className="space-y-1 block">
      <span className="text-[11px] font-medium text-slate-400">{label}</span>
      <input
        type="text"
        value={metadata[key]}
        onChange={(e) => updateMetadata({ [key]: e.target.value })}
        placeholder={placeholder}
        className="w-full bg-[#0E1118] border border-[#2A3140] rounded-md px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-cyan-500"
      />
    </label>
  );

  return (
    <main className="flex-1 bg-[#0F1117] overflow-y-auto p-6">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Experiment Metadata */}
        <section className="bg-[#141720] border border-[#252B38] rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Experiment & Biological Metadata</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Embedded inside the Journal Source-Data Supplement PDF and portable <code className="text-cyan-300">.wbs.zip</code> archive.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {field('Figure / Experiment Title', 'title', 'OMA1 CRISPR clones / AMPK activation')}
            {field('Notebook Page / ID', 'notebookId', 'BJR-03-062')}
            {field('Experiment Date', 'date', '2026-10-20')}
            {field('Researcher', 'researcher', 'Name / Initials')}
            {field('Cell Lines / Samples', 'cellLines', 'MOLM-14, MV-411')}
            {field('Treatment / Timepoint', 'treatment', 'EB2023 1 μM, BAY-3827 2.5 μM')}
            {field('Lysis Buffer', 'lysisBuffer', 'RIPA + protease/phosphatase inhibitors')}
            {field('Protein Loaded (μg)', 'proteinLoadUg', '20')}
            {field('Gel Type', 'gelType', '4–12% Bis-Tris')}
            {field('Membrane', 'membrane', 'Nitrocellulose (0.2 μm)')}
            {field('Blocking Buffer', 'blockingBuffer', 'LI-COR Intercept (TBS)')}
            {field('Transfer Conditions', 'transferConditions', 'Wet / semi-dry transfer')}
          </div>

          <label className="space-y-1 block">
            <span className="text-[11px] font-medium text-slate-400">Protocol & Bench Notes (Markdown)</span>
            <textarea
              rows={4}
              value={metadata.notesMarkdown}
              onChange={(e) => updateMetadata({ notesMarkdown: e.target.value })}
              placeholder="Record observations, unexpected bands, re-probing order, antibody lots, or exclusion notes..."
              className="w-full bg-[#0E1118] border border-[#2A3140] rounded-md p-3 text-xs text-slate-100 font-mono leading-relaxed focus:outline-none focus:border-cyan-500"
            />
          </label>
        </section>

        {/* Antibody Registry */}
        <section className="bg-[#141720] border border-[#252B38] rounded-xl p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Antibody & Probing Registry</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              One record per protein strip for Methods sections and lab auditability.
            </p>
          </div>

          {strips.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">No protein strips created yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#252B38] text-[10px] uppercase tracking-wider text-slate-400">
                    <th className="py-2 pr-2">Strip</th>
                    <th className="py-2 px-1">Vendor</th>
                    <th className="py-2 px-1">Catalog #</th>
                    <th className="py-2 px-1">Host</th>
                    <th className="py-2 px-1">Dilution</th>
                    <th className="py-2 px-1">Incubation</th>
                    <th className="py-2 px-1">Secondary Ab</th>
                    <th className="py-2 pl-1">Sec. Dil.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#202634]">
                  {strips.map((st) => {
                    const ab = st.antibody;
                    const setAb = (k: keyof typeof ab, v: string) =>
                      updateStrip(st.id, { antibody: { ...ab, [k]: v } });
                    return (
                      <tr key={st.id}>
                        <td className="py-2 pr-2 font-medium text-slate-100 whitespace-nowrap">
                          {st.name}
                          <span className="ml-1.5 text-[10px] text-slate-400">({st.channel})</span>
                        </td>
                        <td className="py-1.5 px-1">
                          <input
                            value={ab.primaryVendor}
                            onChange={(e) => setAb('primaryVendor', e.target.value)}
                            placeholder="CST"
                            className="w-24 bg-[#0E1118] border border-[#2A3140] rounded px-1.5 py-1 text-[11px] text-slate-100"
                          />
                        </td>
                        <td className="py-1.5 px-1">
                          <input
                            value={ab.primaryCatalog}
                            onChange={(e) => setAb('primaryCatalog', e.target.value)}
                            placeholder="#2535"
                            className="w-20 bg-[#0E1118] border border-[#2A3140] rounded px-1.5 py-1 text-[11px] text-slate-100"
                          />
                        </td>
                        <td className="py-1.5 px-1">
                          <input
                            value={ab.primaryHost}
                            onChange={(e) => setAb('primaryHost', e.target.value)}
                            placeholder="Rabbit"
                            className="w-16 bg-[#0E1118] border border-[#2A3140] rounded px-1.5 py-1 text-[11px] text-slate-100"
                          />
                        </td>
                        <td className="py-1.5 px-1">
                          <input
                            value={ab.primaryDilution}
                            onChange={(e) => setAb('primaryDilution', e.target.value)}
                            placeholder="1:1000"
                            className="w-16 bg-[#0E1118] border border-[#2A3140] rounded px-1.5 py-1 text-[11px] text-slate-100"
                          />
                        </td>
                        <td className="py-1.5 px-1">
                          <input
                            value={ab.primaryIncubation}
                            onChange={(e) => setAb('primaryIncubation', e.target.value)}
                            placeholder="O/N 4°C"
                            className="w-28 bg-[#0E1118] border border-[#2A3140] rounded px-1.5 py-1 text-[11px] text-slate-100"
                          />
                        </td>
                        <td className="py-1.5 px-1">
                          <input
                            value={ab.secondaryAb}
                            onChange={(e) => setAb('secondaryAb', e.target.value)}
                            placeholder="IRDye 800CW anti-Rb"
                            className="w-32 bg-[#0E1118] border border-[#2A3140] rounded px-1.5 py-1 text-[11px] text-slate-100"
                          />
                        </td>
                        <td className="py-1.5 pl-1">
                          <input
                            value={ab.secondaryDilution}
                            onChange={(e) => setAb('secondaryDilution', e.target.value)}
                            placeholder="1:10000"
                            className="w-16 bg-[#0E1118] border border-[#2A3140] rounded px-1.5 py-1 text-[11px] text-slate-100"
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Auto-Generated Provenance Audit Trail */}
        <section className="bg-[#141720] border border-[#252B38] rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Reproducibility & Raw Data Audit Trail</h2>
              <p className="text-xs text-slate-400">
                Read-only cryptographic provenance computed directly from your unmodified raw scan files.
              </p>
            </div>
          </div>

          {strips.length === 0 ? (
            <p className="text-xs text-slate-500 py-2">Import blots and add strips to inspect provenance.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[11px] border-collapse">
                <thead>
                  <tr className="border-b border-[#252B38] text-[10px] uppercase tracking-wider text-slate-400">
                    <th className="py-2 pr-2">Strip</th>
                    <th className="py-2 px-2">Source / Instrument</th>
                    <th className="py-2 px-2">Ch / Res</th>
                    <th className="py-2 px-2">Rotate</th>
                    <th className="py-2 px-2">Crop (x,y,w,h px)</th>
                    <th className="py-2 px-2">Levels (min/max/γ)</th>
                    <th className="py-2 px-2">Compliance</th>
                    <th className="py-2 pl-2">Raw SHA-256</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#202634] font-mono text-[10.5px]">
                  {strips.map((st) => {
                    const blot = blotMap.get(st.blotId);
                    const ch = blot?.channels[st.channel];
                    const isLinear = Math.abs(st.levels.gamma - 1) < 0.01;
                    return (
                      <tr key={st.id} className="text-slate-300">
                        <td className="py-2 pr-2 font-sans font-medium text-slate-100">{st.name}</td>
                        <td className="py-2 px-2 font-sans">
                          <div>{blot?.name ?? '—'}</div>
                          <div className="text-[10px] text-slate-500">
                            {[blot?.acquisition.instrumentModel, blot?.acquisition.instrumentName, blot?.acquisition.timestamp]
                              .filter(Boolean)
                              .join(' · ') || '—'}
                          </div>
                        </td>
                        <td className="py-2 px-2">
                          {st.channel} nm
                          <div className="text-[10px] text-slate-500">{blot?.acquisition.resolution ?? ''}</div>
                        </td>
                        <td className="py-2 px-2">{st.rotationDeg.toFixed(1)}°</td>
                        <td className="py-2 px-2">
                          {st.crop.x},{st.crop.y},{st.crop.width},{st.crop.height}
                        </td>
                        <td className="py-2 px-2">
                          {st.levels.min.toPrecision(3)} / {st.levels.max.toPrecision(3)} / {st.levels.gamma.toFixed(2)}
                        </td>
                        <td className="py-2 px-2 font-sans">
                          {isLinear ? (
                            <span className="inline-flex items-center gap-1 text-emerald-400">
                              <CheckCircle2 className="w-3 h-3" /> Linear
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-amber-400">
                              <AlertTriangle className="w-3 h-3" /> Gamma
                            </span>
                          )}
                        </td>
                        <td className="py-2 pl-2 text-cyan-300/90" title={ch?.sha256}>
                          {ch ? ch.sha256.slice(0, 12) + '…' : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </main>
  );
};
