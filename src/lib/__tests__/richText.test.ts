import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  type ProjectData,
  createDefaultFigureSettings,
  createDefaultMetadata,
} from '../../types/project';
import { computeFigureLayout } from '../figureLayout';
import type { FontBytesBundle } from '../fontLoader';
import { createAnnotationRow } from '../laneAnnotations';
import { exportLayeredVectorPdf } from '../pdfExporter';
import { parseRichTextLine, stripRichTextMarkup } from '../richText';
import { exportLinkedSvg } from '../svgLinkedExporter';

function loadNodeFonts(): FontBytesBundle {
  const dir = path.resolve(process.cwd(), 'public/fonts');
  return {
    regular: new Uint8Array(fs.readFileSync(path.join(dir, 'LiberationSans-Regular.ttf'))),
    bold: new Uint8Array(fs.readFileSync(path.join(dir, 'LiberationSans-Bold.ttf'))),
    italic: new Uint8Array(fs.readFileSync(path.join(dir, 'LiberationSans-Italic.ttf'))),
    boldItalic: new Uint8Array(fs.readFileSync(path.join(dir, 'LiberationSans-BoldItalic.ttf'))),
  };
}

describe('Rich inline footer text parser & exporters', () => {
  it('parses bold, italic (* and _), bold-italic, nesting, superscript, subscript, and escapes', () => {
    expect(parseRichTextLine('**bold** and *italic* and _also italic_')).toEqual([
      { text: 'bold', bold: true, italic: false },
      { text: ' and ', bold: false, italic: false },
      { text: 'italic', bold: false, italic: true },
      { text: ' and ', bold: false, italic: false },
      { text: 'also italic', bold: false, italic: true },
    ]);

    expect(parseRichTextLine('__bold2__ and ***both***')).toEqual([
      { text: 'bold2', bold: true, italic: false },
      { text: ' and ', bold: false, italic: false },
      { text: 'both', bold: true, italic: true },
    ]);

    expect(parseRichTextLine('**pAMPK (*T172*)**')).toEqual([
      { text: 'pAMPK (', bold: true, italic: false },
      { text: 'T172', bold: true, italic: true },
      { text: ')', bold: true, italic: false },
    ]);

    expect(parseRichTextLine('**10^6^** cells, H~2~O')).toEqual([
      { text: '10', bold: true, italic: false },
      { text: '6', bold: true, italic: false, script: 'sup' },
      { text: ' cells, H', bold: false, italic: false },
      { text: '2', bold: false, italic: false, script: 'sub' },
      { text: 'O', bold: false, italic: false },
    ]);

    expect(stripRichTextMarkup('\\*literal\\* and \\_under\\_')).toBe('*literal* and _under_');
  });

  it('keeps scientific identifiers, multiplication, and unmatched markers literal', () => {
    expect(parseRichTextLine('ID BJR_03_062_OMA1, 2 * 3 = 6, p < 0.05*')).toEqual([
      { text: 'ID BJR_03_062_OMA1, 2 * 3 = 6, p < 0.05*', bold: false, italic: false },
    ]);
    expect(parseRichTextLine('(_n_ = 3)')).toEqual([
      { text: '(', bold: false, italic: false },
      { text: 'n', bold: false, italic: true },
      { text: ' = 3)', bold: false, italic: false },
    ]);
    expect(parseRichTextLine('range 10 ~ 20 min')).toEqual([
      { text: 'range 10 ~ 20 min', bold: false, italic: false },
    ]);
  });

  it('renders styled <tspan> runs with cumulative dy in SVG and exports cleanly to PDF', async () => {
    const project: ProjectData = {
      schemaVersion: 1,
      blots: [],
      strips: [],
      lanes: [],
      groups: [],
      figureSettings: {
        ...createDefaultFigureSettings(),
        footerText: '**Fig 1.** _in vitro_ 10^6^ cells, H~2~O (***β-Tubulin***, 1 μM)',
        footerAlign: 'center',
      },
      metadata: createDefaultMetadata(),
    };

    const svg = exportLinkedSvg(project, {});
    expect(svg).toContain('<tspan font-weight="700">Fig 1.</tspan>');
    expect(svg).toContain('<tspan font-style="italic">in vitro</tspan>');
    expect(svg).toContain('font-weight="700" font-style="italic"');
    expect(svg).toContain('dy="-');
    expect(svg).toContain('dy="');

    const pdf = await exportLayeredVectorPdf(project, { fontBytes: loadNodeFonts() });
    expect(Buffer.from(pdf.slice(0, 5)).toString('ascii')).toBe('%PDF-');
    expect(pdf.byteLength).toBeGreaterThan(2000);
  });

  it('supports rich formatting (e.g. ^-/-^, *italic*, **bold**, ~sub~) in lane labels, group brackets, and nested annotation tables', async () => {
    expect(parseRichTextLine('Oma1^-/-^', { bold: true })).toEqual([
      { text: 'Oma1', bold: true, italic: false },
      { text: '-/-', bold: true, italic: false, script: 'sup' },
    ]);
    expect(parseRichTextLine('*Oma1*^-/-^')).toEqual([
      { text: 'Oma1', bold: false, italic: true },
      { text: '-/-', bold: false, italic: false, script: 'sup' },
    ]);

    // 1. Legacy angled lane labels + group bracket
    const legacyProj: ProjectData = {
      schemaVersion: 1,
      blots: [],
      strips: [],
      lanes: [
        { id: 'l1', label: 'WT', isSpacer: false, color: '#000000', bold: false, italic: false },
        { id: 'l2', label: 'Oma1^-/-^', isSpacer: false, color: '#000000', bold: true, italic: false },
        { id: 'l3', label: '*Atg5*^-/-^', isSpacer: false, color: '#000000', bold: false, italic: false },
      ],
      groups: [
        {
          id: 'g1',
          label: '**KO** (*Oma1*^-/-^)',
          position: 'top',
          tier: 0,
          startLaneIdx: 1,
          endLaneIdx: 2,
          color: '#000000',
          bold: false,
          showLine: true,
        },
      ],
      figureSettings: {
        ...createDefaultFigureSettings(),
        laneLabelAngleDeg: -45,
      },
      metadata: createDefaultMetadata(),
    };

    const legacyLayout = computeFigureLayout(
      legacyProj.blots,
      legacyProj.strips,
      legacyProj.lanes,
      legacyProj.groups,
      legacyProj.figureSettings
    );
    expect(legacyLayout.placedLanes[1].text).toBe('Oma1-/-');
    expect(legacyLayout.placedLanes[1].runs?.[1].script).toBe('sup');
    expect(legacyLayout.placedGroups[0].label).toBe('KO (Oma1-/-)');

    const legacySvg = exportLinkedSvg(legacyProj, {});
    expect(legacySvg).toContain('<tspan font-size="');
    expect(legacySvg).toContain('>-/-</tspan>');
    expect(legacySvg).toContain('font-style="italic">Atg5</tspan>');
    expect(legacySvg).toContain('font-weight="700">KO</tspan>');

    const legacyPdf = await exportLayeredVectorPdf(legacyProj, { fontBytes: loadNodeFonts() });
    expect(Buffer.from(legacyPdf.slice(0, 5)).toString('ascii')).toBe('%PDF-');

    // 2. Nested annotation table (group, text, rowLabel)
    const tableProj: ProjectData = {
      ...legacyProj,
      groups: [],
      annotationRows: [
        createAnnotationRow('group', 3, 'top', {
          rowLabel: '*Genotype*',
          cells: ['WT', 'Oma1^-/-^', 'Oma1^-/-^'],
          bold: true,
        }),
        createAnnotationRow('text', 3, 'top', {
          rowLabel: 'IC~50~',
          cells: ['10 nM', '50 nM', '100 nM'],
        }),
      ],
    };

    const tableLayout = computeFigureLayout(
      tableProj.blots,
      tableProj.strips,
      tableProj.lanes,
      tableProj.groups,
      tableProj.figureSettings,
      tableProj.annotationRows
    );
    const primTexts = tableLayout.placedAnnotations.filter((p) => p.kind === 'text');
    expect(primTexts.some((p) => p.kind === 'text' && p.text === 'Oma1-/-')).toBe(true);
    expect(primTexts.some((p) => p.kind === 'text' && p.text === 'IC50')).toBe(true);

    const tableSvg = exportLinkedSvg(tableProj, {});
    expect(tableSvg).toContain('>-/-</tspan>');
    expect(tableSvg).toContain('>50</tspan>');
    expect(tableSvg).toContain('font-style="italic">Genotype</tspan>');

    const tablePdf = await exportLayeredVectorPdf(tableProj, { fontBytes: loadNodeFonts() });
    expect(Buffer.from(tablePdf.slice(0, 5)).toString('ascii')).toBe('%PDF-');
  });
});
