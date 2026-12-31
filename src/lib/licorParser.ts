import JSZip from 'jszip';
import {
  type AcquisitionMetadata,
  type BlotAsset,
  type DefaultLevels,
  type RawChannelBuffer,
  makeId,
} from '../types/project';
import { float16ToFloat32 } from './float16';
import { sha256Hex } from './sha256';
import { computeChannelStats, decodeTiff } from './tiffDecoder';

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

/**
 * Decode a LI-COR Odyssey .zip archive into BlotAssets.
 */
export async function parseLicorZipBytes(
  zipBytes: Uint8Array,
  sourceFileName: string
): Promise<BlotAsset[]> {
  const zip = await JSZip.loadAsync(zipBytes);
  const folders = new Map<string, { acq?: string; tifs: Map<string, string> }>();

  for (const path of Object.keys(zip.files)) {
    const entry = zip.files[path];
    if (entry.dir) continue;
    const baseName = path.split('/').pop() ?? path;
    const folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : 'root';

    const acqMatch = baseName.match(/_acq\.txt$/i);
    const tifMatch = baseName.match(/_(700|800|600|520|488|chemi|white)\.tiff?$/i);
    if (!acqMatch && !tifMatch) continue;

    if (!folders.has(folder)) {
      folders.set(folder, { tifs: new Map() });
    }
    const rec = folders.get(folder)!;
    if (acqMatch) {
      rec.acq = path;
    } else if (tifMatch) {
      rec.tifs.set(tifMatch[1], path);
    }
  }

  const assets: BlotAsset[] = [];
  const sortedFolders = Array.from(folders.entries()).sort((a, b) => a[0].localeCompare(b[0]));

  for (const [folder, rec] of sortedFolders) {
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

    for (const [chName, entryPath] of rec.tifs.entries()) {
      const rawBytes = await zip.file(entryPath)!.async('uint8array');
      const decoded = decodeTiff(rawBytes);
      const sha256 = await sha256Hex(rawBytes);
      width = decoded.width;
      height = decoded.height;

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

    const folderBase = folder.split('/').pop() || folder;
    const displayName = acqMeta.remarks ? `${acqMeta.remarks} (${folderBase})` : folderBase;

    assets.push({
      id: makeId('blot'),
      name: displayName,
      sourceFileName: `${sourceFileName}/${folderBase}`,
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
 * Decode a standalone TIFF file into a single-channel BlotAsset.
 */
export async function parseStandaloneTiffBytes(
  rawBytes: Uint8Array,
  fileName: string
): Promise<BlotAsset> {
  const decoded = decodeTiff(rawBytes);
  const sha256 = await sha256Hex(rawBytes);

  // Detect channel hint from filename if present
  let chName = 'gray';
  if (/700/i.test(fileName)) chName = '700';
  else if (/800/i.test(fileName)) chName = '800';

  // Detect whether TIFF is already black-on-white (bright median)
  const isBrightBg = decoded.p50 > (decoded.min + decoded.max) * 0.5;
  const stats = decoded;

  const channel: RawChannelBuffer = {
    channelName: chName,
    width: decoded.width,
    height: decoded.height,
    data: decoded.data,
    min: stats.min,
    max: stats.max,
    p01: stats.p01,
    p15: stats.p15,
    p50: stats.p50,
    p99: stats.p99,
    p996: stats.p996,
    p999: stats.p999,
    bitDepth: decoded.bitDepth,
    sampleFormat: decoded.sampleFormat,
    sha256,
    originalFileName: fileName,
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
    name: fileName.replace(/\.tiff?$/i, ''),
    sourceFileName: fileName,
    isPreview: false,
    width: decoded.width,
    height: decoded.height,
    channels: { [chName]: channel },
    acquisition: {
      resolution: decoded.xResolution ? `${Math.round(decoded.xResolution)} dpi` : undefined,
      remarks: fileName,
    },
  };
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
 * Unified importer for File objects (supports LI-COR .zip, .tif/.tiff, .png/.jpg/.webp).
 */
export async function importBlotFile(file: File): Promise<BlotAsset[]> {
  const name = file.name.toLowerCase();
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
