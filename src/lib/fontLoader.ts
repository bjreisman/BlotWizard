import fontkit from '@pdf-lib/fontkit';
import type { PDFDocument, PDFFont } from 'pdf-lib';

export interface FontBytesBundle {
  regular: Uint8Array;
  bold: Uint8Array;
  italic: Uint8Array;
  boldItalic: Uint8Array;
}

export interface EmbeddedFontSet {
  regular: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
  boldItalic: PDFFont;
}

let cachedFontBytes: FontBytesBundle | null = null;

async function fetchFont(relPath: string): Promise<Uint8Array> {
  const res = await fetch(relPath);
  if (!res.ok) {
    throw new Error(`Failed to load bundled font: ${relPath} (${res.status})`);
  }
  return new Uint8Array(await res.arrayBuffer());
}

/**
 * Load bundled Liberation Sans TTF fonts (Unicode-safe for Greek letters like β, μ, °).
 * Uses relative `./fonts/...` paths so both GitHub Pages subpaths and Electron file:// work.
 */
export async function loadBundledFontBytes(): Promise<FontBytesBundle> {
  if (cachedFontBytes) return cachedFontBytes;
  const [regular, bold, italic, boldItalic] = await Promise.all([
    fetchFont('./fonts/LiberationSans-Regular.ttf'),
    fetchFont('./fonts/LiberationSans-Bold.ttf'),
    fetchFont('./fonts/LiberationSans-Italic.ttf'),
    fetchFont('./fonts/LiberationSans-BoldItalic.ttf'),
  ]);
  cachedFontBytes = { regular, bold, italic, boldItalic };
  return cachedFontBytes;
}

export async function embedFontSet(
  pdfDoc: PDFDocument,
  overrideBytes?: FontBytesBundle
): Promise<EmbeddedFontSet> {
  pdfDoc.registerFontkit(fontkit);
  const bytes = overrideBytes ?? (await loadBundledFontBytes());
  const [regular, bold, italic, boldItalic] = await Promise.all([
    pdfDoc.embedFont(bytes.regular, { subset: true }),
    pdfDoc.embedFont(bytes.bold, { subset: true }),
    pdfDoc.embedFont(bytes.italic, { subset: true }),
    pdfDoc.embedFont(bytes.boldItalic, { subset: true }),
  ]);
  return { regular, bold, italic, boldItalic };
}

export function pickFont(fonts: EmbeddedFontSet, bold: boolean, italic: boolean): PDFFont {
  if (bold && italic) return fonts.boldItalic;
  if (bold) return fonts.bold;
  if (italic) return fonts.italic;
  return fonts.regular;
}
