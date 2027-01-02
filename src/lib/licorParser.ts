import JSZip from 'jszip';
import {
  type AcquisitionMetadata,
  type BlotAsset,
  type DefaultLevels,
  type RawChannelBuffer,
  makeId,
} from '../types/project';
import { parseBioRadScnBytes } from './bioradScnParser';
import { float16ToFloat32 } from './float16';
import {
  type TiffBatchInput,
  parseTiffBatchToBlotAssets,
  parseTiffBytesToBlotAsset,
} from './multiChannelTiffParser';
import { sha256Hex } from './sha256';
import { computeChannelStats, computeTiffPhysicalSizeMm, decodeTiff } from './tiffDecoder';

/**
 * Parse Java-properties style LI-COR *_acq.txt metadata files.
 * Note: LI-COR TimeStamp month is 0-indexed (e.g. 9 -> October = 10).
 */
export function parseLicorAcqText(text: string): {
  acquisition: AcquisitionMetadata;
  isPreview: boolean;
  channelNames: string[];
  channelDefaultLevels: Record<string, DefaultLevels>;
} {
  const props: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    props[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
  }

  let timestamp: string | undefined;
  if (props.TimeStamp) {
    const parts = props.TimeStamp.split(',').map((p) => Number.parseInt(p.trim(), 10));
    if (parts.length >= 6 && parts.every((n) => Number.isFinite(n))) {
      const [y, m0, d, hh, mm, ss] = parts;
      const month = String(m0 + 1).padStart(2, '0');
      const day = String(d).padStart(2, '0');
      timestamp = `${y}-${month}-${day} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
    }
  }

  const res = props.AcqResolution ?? '';
  const qual = props.Quality ?? '';
  const isPreview = res.toLowerCase() === 'preview' || qual.toLowerCase() === 'lowest';

  const channelNames = props.ChannelNames
    ? props.ChannelNames.split(',').map((s) => s.trim()).filter(Boolean)
    : ['700', '800'];

  const channelDefaultLevels: Record<string, DefaultLevels> = {};
  for (const ch of channelNames) {
    const settingStr = props[`${ch}_ChannelSettings`];
    if (!settingStr) continue;
    const nums = settingStr.split(',').map((s) => Number.parseInt(s.trim(), 10));
    if (nums.length >= 4 && nums.slice(0, 4).every((n) => Number.isFinite(n))) {
      const minVal = float16ToFloat32(nums[1] & 0xffff);
      const maxVal = float16ToFloat32(nums[2] & 0xffff);
      const kScaled = nums[0]; // ~504 means gamma ~1.0 in LI-COR Odyssey channel settings
      const gamma = kScaled > 0 ? Math.min(4, Math.max(0.2, 504 / kScaled)) : 1.0;
      const invert = nums[3] === 10000 || (nums[4] === 0 && nums[5] === 0 && nums[6] === 0);
      if (Number.isFinite(minVal) && Number.isFinite(maxVal) && maxVal > minVal) {
        channelDefaultLevels[ch] = { min: minVal, max: maxVal, gamma: Math.round(gamma * 100) / 100, invert };
      }
    }
  }

  const widthMm = props.Width ? Number.parseFloat(props.Width) : undefined;
  const heightMm = props.Height ? Number.parseFloat(props.Height) : undefined;

  return {
    acquisition: {
      instrumentModel: props.InstrumentModel || undefined,
      instrumentName: props.InstrumentName || undefined,
      resolution: res || undefined,
      quality: qual || undefined,
      timestamp,
      widthMm: Number.isFinite(widthMm) ? widthMm : undefined,
      heightMm: Number.isFinite(heightMm) ? heightMm : undefined,
      remarks: props.Remarks || undefined,
      rawAcqText: text,
    },
    isPreview,
    channelNames,
    channelDefaultLevels,
  };
}

export const IBRIGHT_G2I_UNSUPPORTED_MESSAGE =
  'Thermo iBright .g2i files are encrypted archives. Please import the sibling _(...)_raw.tif files exported alongside the .g2i (or use Export -> Analysis -> TIFF in iBright).';

/**
 * Decode a LI-COR Odyssey .zip archive into BlotAssets.
 */
export async function parseLicorZipBytes(
  zipBytes: Uint8Array,
  sourceFileName: string
): Promise<BlotAsset[]> {
  const zip = await JSZip.loadAsync(zipBytes);
  const groups = new Map<
    string,
    { folder: string; stem: string; acq?: string; tifs: Map<string, string> }
  >();

  // If this ZIP has NO LI-COR metadata files, also support generic multi-channel TIFF / Bio-Rad SCN archives
  let hasAnyAcqFile = false;
  let hasAnyLicorChannelTiff = false;
  let hasAnyNonLicorTiff = false;
  let hasAnyG2i = false;
  const genericScnPaths: string[] = [];
  const genericTiffPaths: { path: string; folder: string; baseName: string }[] = [];

  for (const path of Object.keys(zip.files)) {
    const entry = zip.files[path];
    if (entry.dir) continue;
    if (path.startsWith('__MACOSX/') || path.includes('/__MACOSX/')) continue;
    const baseName = path.split('/').pop() ?? path;
    if (baseName.startsWith('._')) continue;
    const folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : 'root';
    if (/_acq\.txt$/i.test(baseName)) hasAnyAcqFile = true;
    else if (/\.g2i$/i.test(baseName)) {
      hasAnyG2i = true;
    } else if (/_(700|800|600|520|488|chemi|white)\.tiff?$/i.test(baseName)) {
      hasAnyLicorChannelTiff = true;
      genericTiffPaths.push({ path, folder, baseName });
    } else if (/\.(scn|mscn)$/i.test(baseName)) {
      genericScnPaths.push(path);
    } else if (/\.tiff?$/i.test(baseName)) {
      hasAnyNonLicorTiff = true;
      genericTiffPaths.push({ path, folder, baseName });
    }
  }

  if (
    hasAnyG2i &&
    !hasAnyAcqFile &&
    genericScnPaths.length === 0 &&
    genericTiffPaths.length === 0
  ) {
    throw new Error(IBRIGHT_G2I_UNSUPPORTED_MESSAGE);
  }

  if (
    !hasAnyAcqFile &&
    (genericScnPaths.length > 0 || hasAnyNonLicorTiff || !hasAnyLicorChannelTiff) &&
    (genericScnPaths.length > 0 || genericTiffPaths.length > 0)
  ) {
    const out: BlotAsset[] = [];
    for (const scnPath of genericScnPaths.sort()) {
      const baseName = scnPath.split('/').pop() ?? scnPath;
      const scnBytes = await zip.file(scnPath)!.async('uint8array');
      const scnAssets = await parseBioRadScnBytes(scnBytes, baseName);
      out.push(
        ...scnAssets.map((a) => ({
          ...a,
          sourceFileName: `${sourceFileName}/${scnPath}`,
        }))
      );
    }
    if (genericTiffPaths.length > 0) {
      const sortedTiffs = [...genericTiffPaths].sort((a, b) => a.path.localeCompare(b.path));
      const inputs: TiffBatchInput[] = [];
      for (const t of sortedTiffs) {
        inputs.push({
          rawBytes: await zip.file(t.path)!.async('uint8array'),
          fileName: t.baseName,
          folder: t.folder,
        });
      }
      const tiffAssets = await parseTiffBatchToBlotAssets(inputs);
      out.push(
        ...tiffAssets.map((a) => ({
          ...a,
          sourceFileName: `${sourceFileName}/${a.sourceFileName}`,
        }))
      );
    }
    return out;
  }

  for (const path of Object.keys(zip.files)) {
    const entry = zip.files[path];
    if (entry.dir) continue;
    // Ignore macOS archive metadata artifacts
    if (path.startsWith('__MACOSX/') || path.includes('/__MACOSX/')) continue;
    const baseName = path.split('/').pop() ?? path;
    if (baseName.startsWith('._')) continue;

    const folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : 'root';

    const acqSuffixMatch = baseName.match(/_acq\.txt$/i);
    const tifSuffixMatch = baseName.match(/_(700|800|600|520|488|chemi|white)\.tiff?$/i);
    if (!acqSuffixMatch && !tifSuffixMatch) continue;

    const acqMatch = baseName.match(/^(.+)_acq\.txt$/i);
    const tifMatch = baseName.match(/^(.+)_(700|800|600|520|488|chemi|white)\.tiff?$/i);
    if ((acqSuffixMatch && !acqMatch) || (tifSuffixMatch && !tifMatch)) {
      throw new Error(`Invalid LI-COR filename (missing acquisition stem): ${path}`);
    }

    const stem = (acqMatch ? acqMatch[1] : tifMatch![1]).trim();
    if (!stem) {
      throw new Error(`Invalid LI-COR filename (empty acquisition stem): ${path}`);
    }

    const groupKey = `${folder}\0${stem.toLowerCase()}`;
    if (!groups.has(groupKey)) {
      groups.set(groupKey, { folder, stem, tifs: new Map() });
    }
    const rec = groups.get(groupKey)!;

    if (acqMatch) {
      if (rec.acq) {
        throw new Error(
          `Ambiguous LI-COR archive: duplicate metadata file for "${stem}" in "${folder}" (${rec.acq} and ${path})`
        );
      }
      rec.acq = path;
    } else if (tifMatch) {
      const chKey = tifMatch[2].toLowerCase();
      if (rec.tifs.has(chKey)) {
        throw new Error(
          `Ambiguous LI-COR archive: duplicate ${chKey} channel TIFF for "${stem}" in "${folder}" (${rec.tifs.get(chKey)} and ${path})`
        );
      }
      rec.tifs.set(chKey, path);
    }
  }

  // Detect orphan _acq.txt files in folders that also contain TIFFs lacking matching metadata
  const folderStats = new Map<string, { orphanAcqs: string[]; unmetadataTifs: string[] }>();
  for (const rec of groups.values()) {
    let st = folderStats.get(rec.folder);
    if (!st) {
      st = { orphanAcqs: [], unmetadataTifs: [] };
      folderStats.set(rec.folder, st);
    }
    if (rec.acq && rec.tifs.size === 0) {
      st.orphanAcqs.push(rec.acq);
    } else if (!rec.acq && rec.tifs.size > 0) {
      st.unmetadataTifs.push(...rec.tifs.values());
    }
  }
  for (const [folder, st] of folderStats.entries()) {
    if (st.orphanAcqs.length > 0 && st.unmetadataTifs.length > 0) {
      throw new Error(
        `Ambiguous LI-COR archive in "${folder}": metadata file (${st.orphanAcqs.join(', ')}) does not match TIFF stem(s) (${st.unmetadataTifs.join(', ')})`
      );
    }
  }

  // Count how many TIFF-bearing stems exist per folder for naming disambiguation
  const stemsPerFolder = new Map<string, number>();
  for (const rec of groups.values()) {
    if (rec.tifs.size > 0) {
      stemsPerFolder.set(rec.folder, (stemsPerFolder.get(rec.folder) ?? 0) + 1);
    }
  }

  const assets: BlotAsset[] = [];
  const sortedGroups = Array.from(groups.values()).sort((a, b) => {
    const fc = a.folder.localeCompare(b.folder);
    return fc !== 0 ? fc : a.stem.localeCompare(b.stem);
  });

  for (const rec of sortedGroups) {
    if (rec.tifs.size === 0) continue;

    let acqMeta: AcquisitionMetadata = {};
    let isPreview = false;
    let channelDefaultLevels: Record<string, DefaultLevels> = {};

    if (rec.acq) {
      const text = await zip.file(rec.acq)!.async('string');
      const parsed = parseLicorAcqText(text);
      acqMeta = parsed.acquisition;
      isPreview = parsed.isPreview;
      channelDefaultLevels = parsed.channelDefaultLevels;
    }

    const channels: Record<string, RawChannelBuffer> = {};
    let width = 0;
    let height = 0;
    let firstTiffPhys: { widthMm: number; heightMm: number } | undefined;

    const sortedChannels = Array.from(rec.tifs.entries()).sort((a, b) =>
      a[0].localeCompare(b[0])
    );

    for (const [chName, entryPath] of sortedChannels) {
      const rawBytes = await zip.file(entryPath)!.async('uint8array');
      const decoded = decodeTiff(rawBytes);
      const sha256 = await sha256Hex(rawBytes);
      if (!firstTiffPhys) {
        firstTiffPhys = computeTiffPhysicalSizeMm(decoded);
      }

      if (width === 0 && height === 0) {
        width = decoded.width;
        height = decoded.height;
      } else if (decoded.width !== width || decoded.height !== height) {
        throw new Error(
          `Mismatched channel dimensions in LI-COR scan "${rec.stem}" (${rec.folder}): channel "${chName}" is ${decoded.width}x${decoded.height}, expected ${width}x${height}`
        );
      }

      channels[chName] = {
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
        originalFileName: entryPath,
        rawBytes,
        defaultLevels: channelDefaultLevels[chName],
      };
    }

    // Derive or cross-check physical dimensions (mm) from LI-COR AcqResolution (e.g. 169um) or TIFF tags
    const resMatch = acqMeta.resolution?.trim().match(/^(\d+(?:\.\d+)?)\s*(?:u|µ|μ)m$/i);
    const umPerPx = resMatch ? Number.parseFloat(resMatch[1]) : undefined;
    if (umPerPx && Number.isFinite(umPerPx) && umPerPx > 0 && width > 0 && height > 0) {
      const calcW = Math.round(((width * umPerPx) / 1000) * 10) / 10;
      const calcH = Math.round(((height * umPerPx) / 1000) * 10) / 10;
      const rawLooksLikeCm =
        acqMeta.widthMm !== undefined &&
        calcW > 0 &&
        Math.abs(acqMeta.widthMm * 10 - calcW) / calcW < 0.15;
      if (acqMeta.widthMm === undefined || acqMeta.heightMm === undefined || rawLooksLikeCm) {
        acqMeta = { ...acqMeta, widthMm: calcW, heightMm: calcH };
      }
    } else if ((acqMeta.widthMm === undefined || acqMeta.heightMm === undefined) && firstTiffPhys) {
      acqMeta = {
        ...acqMeta,
        widthMm: acqMeta.widthMm ?? firstTiffPhys.widthMm,
        heightMm: acqMeta.heightMm ?? firstTiffPhys.heightMm,
      };
    }

    const folderBase = rec.folder.split('/').pop() || rec.folder;
    const multiInFolder = (stemsPerFolder.get(rec.folder) ?? 0) > 1;
    const displayName = multiInFolder
      ? acqMeta.remarks
        ? `${acqMeta.remarks} (${rec.stem})`
        : rec.stem
      : acqMeta.remarks
        ? `${acqMeta.remarks} (${folderBase})`
        : folderBase;
    const assetSourceName = multiInFolder
      ? `${sourceFileName}/${folderBase}/${rec.stem}`
      : `${sourceFileName}/${folderBase}`;

    assets.push({
      id: makeId('blot'),
      name: displayName,
      sourceFileName: assetSourceName,
      isPreview,
      width,
      height,
      channels,
      acquisition: acqMeta,
    });
  }

  return assets;
}

/**
 * Decode a standalone TIFF file (single-page or multi-page) into a BlotAsset.
 */
export async function parseStandaloneTiffBytes(
  rawBytes: Uint8Array,
  fileName: string
): Promise<BlotAsset> {
  return parseTiffBytesToBlotAsset(rawBytes, fileName);
}

/**
 * Decode a PNG/JPEG/WebP image file in the browser via HTMLImageElement + Canvas.
 */
export async function parseRasterImageFile(file: File): Promise<BlotAsset> {
  const rawBytes = new Uint8Array(await file.arrayBuffer());
  const sha256 = await sha256Hex(rawBytes);
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Failed to load image: ${file.name}`));
      el.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const idata = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = new Float32Array(canvas.width * canvas.height);
    for (let i = 0; i < data.length; i++) {
      const o = i * 4;
      data[i] = 0.2126 * idata.data[o] + 0.7152 * idata.data[o + 1] + 0.0722 * idata.data[o + 2];
    }
    const stats = computeChannelStats(data);
    const isBrightBg = stats.p50 > (stats.min + stats.max) * 0.5;
    const channel: RawChannelBuffer = {
      channelName: 'gray',
      width: canvas.width,
      height: canvas.height,
      data,
      ...stats,
      bitDepth: 8,
      sampleFormat: 1,
      sha256,
      originalFileName: file.name,
      rawBytes,
      defaultLevels: {
        min: isBrightBg ? stats.p01 : stats.p15,
        max: isBrightBg ? stats.p999 : stats.p996,
        gamma: 1.0,
        invert: !isBrightBg,
      },
    };
    return {
      id: makeId('blot'),
      name: file.name.replace(/\.(png|jpe?g|webp)$/i, ''),
      sourceFileName: file.name,
      isPreview: false,
      width: canvas.width,
      height: canvas.height,
      channels: { gray: channel },
      acquisition: { remarks: file.name },
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Unified importer for File objects (supports LI-COR .zip, Bio-Rad .scn/.mscn, .tif/.tiff, .png/.jpg/.webp).
 */
export async function importBlotFile(file: File): Promise<BlotAsset[]> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.g2i')) {
    throw new Error(IBRIGHT_G2I_UNSUPPORTED_MESSAGE);
  }
  if (name.endsWith('.scn') || name.endsWith('.mscn')) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    return parseBioRadScnBytes(bytes, file.name);
  }
  if (name.endsWith('.zip')) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    return parseLicorZipBytes(bytes, file.name);
  }
  if (name.endsWith('.tif') || name.endsWith('.tiff')) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    return [await parseStandaloneTiffBytes(bytes, file.name)];
  }
  if (name.endsWith('.png') || name.endsWith('.jpg') || name.endsWith('.jpeg') || name.endsWith('.webp')) {
    return [await parseRasterImageFile(file)];
  }
  throw new Error(`Unsupported file format: ${file.name}`);
}

/**
 * Batch importer for multiple File objects.
 * Standalone TIFFs sharing a stem + folder + dimensions with distinct recognized channel names
 * (e.g. Thermo iBright Analysis TIFF exports) are grouped into a single multi-channel BlotAsset.
 */
export async function importBlotFiles(
  files: File[],
  sourceHints?: Record<string, { fullPath: string; parentDir: string }>
): Promise<BlotAsset[]> {
  const results: { order: number; assets: BlotAsset[] }[] = [];
  const tiffItems: { order: number; input: TiffBatchInput }[] = [];
  let sawG2i = false;

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const lower = file.name.toLowerCase();
    const hint = sourceHints?.[file.name];
    if (lower.endsWith('.g2i')) {
      sawG2i = true;
      continue;
    }
    if (lower.endsWith('.tif') || lower.endsWith('.tiff')) {
      const rawBytes = new Uint8Array(await file.arrayBuffer());
      tiffItems.push({
        order: i,
        input: {
          rawBytes,
          fileName: file.name,
          folder: hint?.parentDir ?? '',
          fullPath: hint?.fullPath,
        },
      });
    } else {
      const assets = await importBlotFile(file);
      if (hint) {
        for (const a of assets) a.sourceFullPath = hint.fullPath;
      }
      results.push({ order: i, assets });
    }
  }

  if (tiffItems.length > 0) {
    const grouped = await parseTiffBatchToBlotAssets(tiffItems.map((t) => t.input));
    // Place grouped TIFFs starting at the first TIFF's position
    results.push({ order: tiffItems[0].order, assets: grouped });
  }

  if (results.length === 0 && sawG2i) {
    throw new Error(IBRIGHT_G2I_UNSUPPORTED_MESSAGE);
  }

  results.sort((a, b) => a.order - b.order);
  return results.flatMap((r) => r.assets);
}
