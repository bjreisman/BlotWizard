import {
  type AcquisitionMetadata,
  type BlotAsset,
  type RawChannelBuffer,
  makeId,
} from '../types/project';
import { sha256Hex } from './sha256';
import { type DecodedTiff, computeTiffPhysicalSizeMm, decodeTiffAllPages } from './tiffDecoder';

const RECOGNIZED_CHANNEL_RULES: { pattern: RegExp; key: string }[] = [
  // Wavelengths (optional nm suffix)
  { pattern: /^800(?:nm)?$/i, key: '800' },
  { pattern: /^700(?:nm)?$/i, key: '700' },
  { pattern: /^680(?:nm)?$/i, key: '680' },
  { pattern: /^647(?:nm)?$/i, key: '647' },
  { pattern: /^555(?:nm)?$/i, key: '555' },
  { pattern: /^546(?:nm)?$/i, key: '546' },
  { pattern: /^520(?:nm)?$/i, key: '520' },
  { pattern: /^488(?:nm)?$/i, key: '488' },
  { pattern: /^405(?:nm)?$/i, key: '405' },
  // Imager modalities
  { pattern: /^(?:chemi|chemiluminescence|ecl)$/i, key: 'chemi' },
  { pattern: /^(?:colorimetric|colormetric|color)$/i, key: 'colorimetric' },
  { pattern: /^(?:marker|mw|ladder)$/i, key: 'marker' },
  { pattern: /^(?:visible|vis)$/i, key: 'visible' },
  { pattern: /^(?:brightfield|bf)$/i, key: 'brightfield' },
  { pattern: /^(?:white|epi[-_ ]?white|trans[-_ ]?white|no[-_ ]?filter)$/i, key: 'white' },
  { pattern: /^(?:stain[-_ ]?free|total[-_ ]?protein)$/i, key: 'stain-free' },
  { pattern: /^nucleic[-_ ]?acid$/i, key: 'nucleic-acid' },
  { pattern: /^protein[-_ ]?gel$/i, key: 'protein-gel' },
  // Common fluorophores & vendor dye names
  { pattern: /^cy2$/i, key: 'cy2' },
  { pattern: /^cy3$/i, key: 'cy3' },
  { pattern: /^cy5$/i, key: 'cy5' },
  { pattern: /^cy7$/i, key: 'cy7' },
  { pattern: /^alexa[-_ ]?(?:fluor[-_ ]?)?488$/i, key: '488' },
  { pattern: /^alexa[-_ ]?(?:fluor[-_ ]?)?546$/i, key: '546' },
  { pattern: /^alexa[-_ ]?(?:fluor[-_ ]?)?555$/i, key: '555' },
  { pattern: /^alexa[-_ ]?(?:fluor[-_ ]?)?647$/i, key: '647' },
  { pattern: /^alexa[-_ ]?(?:fluor[-_ ]?)?680$/i, key: '680' },
  { pattern: /^alexa[-_ ]?(?:fluor[-_ ]?)?(?:790|800)$/i, key: '800' },
  { pattern: /^dylight[-_ ]?488$/i, key: '488' },
  { pattern: /^dylight[-_ ]?680$/i, key: '680' },
  { pattern: /^dylight[-_ ]?800$/i, key: '800' },
  { pattern: /^irdye[-_ ]?680(?:rd|lt)?$/i, key: '700' },
  { pattern: /^irdye[-_ ]?800(?:cw)?$/i, key: '800' },
  { pattern: /^nir[-_ ]?680$/i, key: '680' },
  { pattern: /^nir[-_ ]?700$/i, key: '700' },
  { pattern: /^nir[-_ ]?800$/i, key: '800' },
  { pattern: /^starbright[-_ ]?b?520$/i, key: '520' },
  { pattern: /^starbright[-_ ]?b?700$/i, key: '700' },
  { pattern: /^dapi$/i, key: 'dapi' },
  { pattern: /^fitc$/i, key: 'fitc' },
  { pattern: /^tritc$/i, key: 'tritc' },
  { pattern: /^gfp$/i, key: 'gfp' },
  { pattern: /^rfp$/i, key: 'rfp' },
  { pattern: /^(?:txr|texas[-_ ]?red)$/i, key: 'txr' },
  { pattern: /^red$/i, key: 'red' },
  { pattern: /^green$/i, key: 'green' },
  { pattern: /^blue$/i, key: 'blue' },
  { pattern: /^far[-_ ]?red$/i, key: 'far-red' },
  { pattern: /^near[-_ ]?ir$/i, key: 'near-ir' },
];

function matchChannelToken(token: string): string | null {
  const cleaned = token.trim();
  if (!cleaned) return null;
  for (const rule of RECOGNIZED_CHANNEL_RULES) {
    if (rule.pattern.test(cleaned)) return rule.key;
  }
  const chNum = cleaned.match(/^(?:ch|channel|c)([1-8])$/i);
  if (chNum) return `ch${chNum[1]}`;
  return null;
}

/**
 * Extract a base blot stem and recognized channel key from a TIFF filename.
 * Intentionally conservative: plain sequential numbers like `gel_1.tif` or `blot_2.tif`
 * return `channelKey: null` so distinct gels are never merged by mistake.
 */
export function extractTiffStemAndChannel(fileName: string): {
  stem: string;
  channelKey: string | null;
} {
  const withoutExt = fileName.replace(/\.tiff?$/i, '').trim();

  // Thermo iBright parenthesized export pattern:
  // e.g. `NUCLEIC_ACID_09212026_143042_(Nucleic Acid)_raw.tif` or `BLOT_(Chemi).tif`
  const parenMatch = withoutExt.match(/^(.+?)[_\-. ]?\(([^()]+)\)(?:[_\-. ]raw)?$/i);
  if (parenMatch) {
    const stem = parenMatch[1].replace(/[_\-. ]+$/, '').trim();
    const inner = parenMatch[2].trim();
    const hasRawSuffix = /[_\-. ]raw$/i.test(withoutExt);
    const recognized = matchChannelToken(inner);
    if (recognized && stem) {
      return { stem, channelKey: recognized };
    }
    if (hasRawSuffix && stem && inner) {
      const sanitized = inner
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
      if (sanitized) {
        return { stem, channelKey: sanitized };
      }
    }
  }

  // Strip optional trailing `_raw` before matching regular channel suffixes (e.g. `_Chemi_raw.tif`)
  const base = withoutExt.replace(/[_\-. ]raw$/i, '').trim();

  // Check compound suffixes like `_ch1_488`, `_ch2_chemi`, `_epi_white`, `_stain_free`, `_far_red`, `_near_ir`
  const compoundMatch = base.match(/^(.+?)[_\-. ]((?:ch|channel|c)[1-8])[_\-. ]([a-z0-9]+(?:nm)?)$/i);
  if (compoundMatch) {
    const specific = matchChannelToken(compoundMatch[3]);
    if (specific) {
      return { stem: compoundMatch[1].trim(), channelKey: specific };
    }
  }

  const twoWordMatch = base.match(
    /^(.+?)[_\-. ](epi[_\-. ]white|trans[_\-. ]white|no[_\-. ]filter|stain[_\-. ]free|total[_\-. ]protein|nucleic[_\-. ]acid|protein[_\-. ]gel|far[_\-. ]red|near[_\-. ]ir|alexa[_\-. ]?(?:fluor[_\-. ]?)?\d{3}|dylight[_\-. ]?\d{3}|irdye[_\-. ]?\d{3}(?:rd|lt|cw)?|starbright[_\-. ]?b?\d{3}|texas[_\-. ]red|nir[_\-. ]?\d{3})$/i
  );
  if (twoWordMatch) {
    const key = matchChannelToken(twoWordMatch[2]);
    if (key) {
      return { stem: twoWordMatch[1].trim(), channelKey: key };
    }
  }

  const singleMatch = base.match(/^(.+?)[_\-. ]([a-z0-9]+)$/i);
  if (singleMatch) {
    const key = matchChannelToken(singleMatch[2]);
    if (key) {
      return { stem: singleMatch[1].trim(), channelKey: key };
    }
  }

  return { stem: withoutExt, channelKey: null };
}

function hintChannelFromTiffMeta(page: DecodedTiff): string | null {
  const candidates = [page.pageName, page.imageDescription];
  for (const raw of candidates) {
    if (!raw) continue;
    const direct = matchChannelToken(raw);
    if (direct) return direct;
    // Also inspect key=value or short tokens inside ImageDescription
    const tokens = raw.split(/[\s,;|:=]+/).filter(Boolean);
    for (const tok of tokens) {
      const m = matchChannelToken(tok);
      if (m) return m;
    }
  }
  return null;
}

function buildChannelBuffer(
  chName: string,
  decoded: DecodedTiff,
  rawBytes: Uint8Array,
  sha256: string,
  originalFileName: string,
  tiffPageIndex?: number
): RawChannelBuffer {
  const isBrightBg =
    decoded.sampleFormat === 1 &&
    (decoded.bitDepth === 8 || decoded.bitDepth === 16) &&
    decoded.p50 > (decoded.min + decoded.max) * 0.5;

  return {
    channelName: chName,
    width: decoded.width,
    height: decoded.height,
    data: decoded.data,
    min: decoded.min,
    max: decoded.max,
    p01: decoded.p01,
    p15: decoded.p15,
    p50: decoded.p50,
    p99: decoded.p99,
    p996: decoded.p996,
    p999: decoded.p999,
    bitDepth: decoded.bitDepth,
    sampleFormat: decoded.sampleFormat,
    sha256,
    originalFileName,
    rawBytes,
    defaultLevels: {
      min: isBrightBg ? decoded.p01 : decoded.p15,
      max: isBrightBg ? decoded.p999 : decoded.p996,
      gamma: 1.0,
      invert: !isBrightBg,
    },
    ...(tiffPageIndex !== undefined ? { tiffPageIndex } : {}),
  };
}

function formatTiffDateTime(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const m = raw.trim().match(/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}:\d{2}:\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}` : raw.trim();
}

function buildTiffAcquisition(decoded: DecodedTiff, remarks?: string): AcquisitionMetadata {
  const phys = computeTiffPhysicalSizeMm(decoded);
  let resolution: string | undefined;
  if (decoded.xResolution && decoded.xResolution > 0) {
    if (decoded.resolutionUnit === 3) {
      resolution = `${Math.round(decoded.xResolution)} px/cm`;
    } else if (decoded.resolutionUnit === 2 || decoded.resolutionUnit === undefined) {
      resolution = `${Math.round(decoded.xResolution)} dpi`;
    }
  }
  return {
    instrumentModel: decoded.software || undefined,
    resolution,
    timestamp: formatTiffDateTime(decoded.dateTime),
    ...(phys ? { widthMm: phys.widthMm, heightMm: phys.heightMm } : {}),
    remarks,
  };
}

function buildSinglePageAsset(
  decoded: DecodedTiff,
  rawBytes: Uint8Array,
  sha256: string,
  fileName: string,
  channelKeyOverride?: string,
  fullPath?: string
): BlotAsset {
  const { channelKey } = extractTiffStemAndChannel(fileName);
  const metaHint = channelKey ? null : hintChannelFromTiffMeta(decoded);
  const chName = channelKeyOverride ?? channelKey ?? metaHint ?? 'gray';

  return {
    id: makeId('blot'),
    name: fileName.replace(/\.tiff?$/i, ''),
    sourceFileName: fileName,
    ...(fullPath ? { sourceFullPath: fullPath } : {}),
    isPreview: false,
    width: decoded.width,
    height: decoded.height,
    channels: {
      [chName]: buildChannelBuffer(chName, decoded, rawBytes, sha256, fileName),
    },
    acquisition: buildTiffAcquisition(decoded, fileName),
  };
}

function buildMultiPageAsset(
  pages: DecodedTiff[],
  rawBytes: Uint8Array,
  sha256: string,
  fileName: string,
  fullPath?: string
): BlotAsset {
  const used = new Set<string>();
  const channels: Record<string, RawChannelBuffer> = {};

  for (let idx = 0; idx < pages.length; idx++) {
    const page = pages[idx];
    let key = hintChannelFromTiffMeta(page) ?? `ch${idx + 1}`;
    const baseKey = key;
    let suffix = 2;
    while (used.has(key)) {
      key = `${baseKey}_${suffix++}`;
    }
    used.add(key);
    channels[key] = buildChannelBuffer(
      key,
      page,
      rawBytes,
      sha256,
      `${fileName}#page${idx + 1}`,
      idx
    );
  }

  return {
    id: makeId('blot'),
    name: fileName.replace(/\.tiff?$/i, ''),
    sourceFileName: fileName,
    ...(fullPath ? { sourceFullPath: fullPath } : {}),
    isPreview: false,
    width: pages[0].width,
    height: pages[0].height,
    channels,
    acquisition: buildTiffAcquisition(pages[0], fileName),
  };
}

/**
 * Decode a single- or multi-page TIFF file into a `BlotAsset`.
 * Multi-page TIFFs whose pages share identical dimensions become multi-channel `BlotAsset`s;
 * pyramidal/thumbnail TIFFs with differing page dimensions use page 0 cleanly.
 */
export async function parseTiffBytesToBlotAsset(
  rawBytes: Uint8Array,
  fileName: string,
  options?: { fullPath?: string }
): Promise<BlotAsset> {
  const pages = decodeTiffAllPages(rawBytes);
  const sha256 = await sha256Hex(rawBytes);
  if (
    pages.length >= 2 &&
    pages.every((p) => p.width === pages[0].width && p.height === pages[0].height)
  ) {
    return buildMultiPageAsset(pages, rawBytes, sha256, fileName, options?.fullPath);
  }
  return buildSinglePageAsset(pages[0], rawBytes, sha256, fileName, undefined, options?.fullPath);
}

export interface TiffBatchInput {
  rawBytes: Uint8Array;
  fileName: string;
  folder?: string;
  fullPath?: string;
}

interface DecodedTiffItem {
  order: number;
  input: TiffBatchInput;
  pages: DecodedTiff[];
  sha256: string;
  stem: string;
  channelKey: string | null;
  isMultiPageSameDim: boolean;
}

/**
 * Decode a batch of TIFF files (from multi-select, drag-drop, folder scan, or generic ZIP),
 * grouping single-page TIFFs that share a folder + stem + dimensions with distinct recognized
 * channel names into unified multi-channel `BlotAsset`s (e.g. Thermo iBright Analysis TIFF exports).
 */
export async function parseTiffBatchToBlotAssets(inputs: TiffBatchInput[]): Promise<BlotAsset[]> {
  if (inputs.length === 0) return [];

  const items: DecodedTiffItem[] = [];
  for (let i = 0; i < inputs.length; i++) {
    const input = inputs[i];
    const pages = decodeTiffAllPages(input.rawBytes);
    const sha256 = await sha256Hex(input.rawBytes);
    const { stem, channelKey } = extractTiffStemAndChannel(input.fileName);
    const isMultiPageSameDim =
      pages.length >= 2 &&
      pages.every((p) => p.width === pages[0].width && p.height === pages[0].height);
    items.push({
      order: i,
      input,
      pages,
      sha256,
      stem,
      channelKey,
      isMultiPageSameDim,
    });
  }

  // Group eligible single-page TIFFs by (folder, stem)
  const candidateGroups = new Map<string, DecodedTiffItem[]>();
  for (const item of items) {
    if (item.isMultiPageSameDim || !item.channelKey) continue;
    const key = `${item.input.folder ?? ''}\0${item.stem.toLowerCase()}`;
    const list = candidateGroups.get(key);
    if (list) list.push(item);
    else candidateGroups.set(key, [item]);
  }

  const emittedOrder = new Set<number>();
  const orderedResults: { order: number; asset: BlotAsset }[] = [];

  for (const group of candidateGroups.values()) {
    if (group.length < 2) continue;
    const firstPage = group[0].pages[0];
    const sameDims = group.every(
      (g) => g.pages[0].width === firstPage.width && g.pages[0].height === firstPage.height
    );
    const chKeys = new Set(group.map((g) => g.channelKey!));
    const distinctChannels = chKeys.size === group.length;

    if (!sameDims || !distinctChannels) continue;

    // Sort channels deterministically while placing asset at the earliest input order
    const minOrder = Math.min(...group.map((g) => g.order));
    const sorted = [...group].sort((a, b) => a.channelKey!.localeCompare(b.channelKey!));
    const channels: Record<string, RawChannelBuffer> = {};
    const channelNames: string[] = [];

    for (const item of sorted) {
      const chName = item.channelKey!;
      channelNames.push(chName);
      channels[chName] = buildChannelBuffer(
        chName,
        item.pages[0],
        item.input.rawBytes,
        item.sha256,
        item.input.fileName
      );
      emittedOrder.add(item.order);
    }

    const stem = group[0].stem;
    orderedResults.push({
      order: minOrder,
      asset: {
        id: makeId('blot'),
        name: stem,
        sourceFileName: `${stem} (${channelNames.join(', ')})`,
        ...(group[0].input.fullPath ? { sourceFullPath: group[0].input.fullPath } : {}),
        isPreview: false,
        width: firstPage.width,
        height: firstPage.height,
        channels,
        acquisition: buildTiffAcquisition(firstPage, `${stem} (${channelNames.join(', ')})`),
      },
    });
  }

  // Emit remaining ungrouped / multi-page / fallback-conflict items individually
  for (const item of items) {
    if (emittedOrder.has(item.order)) continue;
    const asset = item.isMultiPageSameDim
      ? buildMultiPageAsset(
          item.pages,
          item.input.rawBytes,
          item.sha256,
          item.input.fileName,
          item.input.fullPath
        )
      : buildSinglePageAsset(
          item.pages[0],
          item.input.rawBytes,
          item.sha256,
          item.input.fileName,
          undefined,
          item.input.fullPath
        );
    orderedResults.push({ order: item.order, asset });
  }

  orderedResults.sort((a, b) => a.order - b.order);
  return orderedResults.map((r) => r.asset);
}
