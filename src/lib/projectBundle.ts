import JSZip from 'jszip';
import type { BlotAsset, DefaultLevels, ProjectData, RawChannelBuffer } from '../types/project';
import { parseLicorAcqText } from './licorParser';
import { sha256Hex } from './sha256';
import { computeChannelStats, decodeTiff } from './tiffDecoder';

interface SerializedChannelMeta extends Omit<RawChannelBuffer, 'data' | 'rawBytes'> {
  rawPath: string;
  isPngOrJpg?: boolean;
}

interface SerializedBlotMeta extends Omit<BlotAsset, 'channels'> {
  channels: Record<string, SerializedChannelMeta>;
}

interface SerializedProject {
  schemaVersion: 1;
  blots: SerializedBlotMeta[];
  strips: ProjectData['strips'];
  lanes: ProjectData['lanes'];
  groups: ProjectData['groups'];
  annotationRows?: ProjectData['annotationRows'];
  figureSettings: ProjectData['figureSettings'];
  metadata: ProjectData['metadata'];
  quantification?: ProjectData['quantification'];
}

function isTiffHeader(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  return (
    (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 42 && bytes[3] === 0) ||
    (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0 && bytes[3] === 42)
  );
}

/**
 * Decode a raw instrument pixel buffer (e.g. Bio-Rad SCN/MSCN ImageData payload) into Float32Array.
 * Validates exact byte length so truncated or mismatched buffers fail loudly.
 */
export function decodeRawPixelBuffer(
  bytes: Uint8Array,
  width: number,
  height: number,
  format: 'uint8' | 'uint16_le' | 'uint16_be'
): Float32Array {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error(`Invalid raw pixel buffer dimensions: ${width}x${height}`);
  }
  const bytesPerSample = format === 'uint8' ? 1 : 2;
  const expectedBytes = width * height * bytesPerSample;
  if (bytes.byteLength !== expectedBytes) {
    throw new Error(
      `Raw pixel buffer size mismatch for ${width}x${height} (${format}): expected ${expectedBytes} bytes, got ${bytes.byteLength}`
    );
  }
  const count = width * height;
  const out = new Float32Array(count);
  if (format === 'uint8') {
    for (let i = 0; i < count; i++) out[i] = bytes[i];
  } else {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const littleEndian = format === 'uint16_le';
    for (let i = 0; i < count; i++) out[i] = view.getUint16(i * 2, littleEndian);
  }
  return out;
}

/**
 * Save complete BlotWizard project (raw unmodified source bytes + all strips, layout, and lab notes)
 * as a portable .bwz.zip archive.
 */
export async function exportProjectBundle(project: ProjectData): Promise<Uint8Array> {
  const zip = new JSZip();
  const serializedBlots: SerializedBlotMeta[] = [];

  for (const blot of project.blots) {
    const chMap: Record<string, SerializedChannelMeta> = {};
    for (const [chName, ch] of Object.entries(blot.channels)) {
      const safeCh = chName.replace(/[^a-zA-Z0-9._-]/g, '_');
      const ext = ch.rawEncoding ? 'raw' : isTiffHeader(ch.rawBytes) ? 'tif' : 'bin';
      const rawPath = `raw/${blot.id}_${safeCh}.${ext}`;
      zip.file(rawPath, ch.rawBytes);
      const { data: _d, rawBytes: _r, ...meta } = ch;
      void _d;
      void _r;
      chMap[chName] = {
        ...meta,
        rawPath,
        isPngOrJpg: ch.rawEncoding ? false : !isTiffHeader(ch.rawBytes),
      };
    }
    serializedBlots.push({
      id: blot.id,
      name: blot.name,
      sourceFileName: blot.sourceFileName,
      ...(blot.sourceFullPath ? { sourceFullPath: blot.sourceFullPath } : {}),
      isPreview: blot.isPreview,
      width: blot.width,
      height: blot.height,
      acquisition: blot.acquisition,
      channels: chMap,
    });
  }

  const serialized: SerializedProject = {
    schemaVersion: 1,
    blots: serializedBlots,
    strips: project.strips,
    lanes: project.lanes,
    groups: project.groups,
    annotationRows: project.annotationRows,
    figureSettings: project.figureSettings,
    metadata: project.metadata,
    quantification: project.quantification,
  };

  zip.file('project.json', JSON.stringify(serialized, null, 2));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}

async function decodeRasterFallback(bytes: Uint8Array): Promise<{ width: number; height: number; data: Float32Array }> {
  const blob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer]);
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode embedded raster image'));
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
    return { width: canvas.width, height: canvas.height, data };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Restore a complete BlotWizard project from a .bwz.zip archive.
 */
export async function importProjectBundle(
  bytes: Uint8Array,
  options?: {
    decodeRasterFallback?: (
      bytes: Uint8Array
    ) => Promise<{ width: number; height: number; data: Float32Array }>;
  }
): Promise<ProjectData> {
  const zip = await JSZip.loadAsync(bytes);
  const jsonFile = zip.file('project.json');
  if (!jsonFile) {
    throw new Error('Invalid BlotWizard bundle: missing project.json');
  }
  const serialized = JSON.parse(await jsonFile.async('string')) as SerializedProject;
  if (serialized.schemaVersion !== 1) {
    throw new Error(`Unsupported project schema version: ${serialized.schemaVersion}`);
  }

  const blots: BlotAsset[] = [];
  for (const sb of serialized.blots) {
    const verifiedLicorDefaults = sb.acquisition?.rawAcqText
      ? parseLicorAcqText(sb.acquisition.rawAcqText).channelDefaultLevels
      : undefined;
    const channels: Record<string, RawChannelBuffer> = {};
    for (const [chName, sc] of Object.entries(sb.channels)) {
      const rawEntry = zip.file(sc.rawPath);
      if (!rawEntry) {
        throw new Error(`Missing raw channel file in bundle: ${sc.rawPath}`);
      }
      const rawBytes = await rawEntry.async('uint8array');
      const { rawPath: _rp, isPngOrJpg, defaultLevels: rawDefaultLevels, ...restMeta } = sc;
      void _rp;
      let verifiedDefaultLevels: DefaultLevels | undefined;
      if (rawDefaultLevels?.source === 'imager') {
        verifiedDefaultLevels = rawDefaultLevels;
      } else if (rawDefaultLevels && verifiedLicorDefaults?.[chName]) {
        verifiedDefaultLevels = { ...rawDefaultLevels, source: 'imager' };
      }
      const actualSha256 = await sha256Hex(rawBytes);
      if (restMeta.sha256 && restMeta.sha256.toLowerCase() !== actualSha256.toLowerCase()) {
        throw new Error(
          `Bundle integrity error for "${sb.name}" (${chName}): SHA-256 mismatch (expected ${restMeta.sha256}, got ${actualSha256})`
        );
      }

      if (restMeta.rawEncoding) {
        const data = decodeRawPixelBuffer(
          rawBytes,
          restMeta.width,
          restMeta.height,
          restMeta.rawEncoding.format
        );
        const stats = computeChannelStats(data);
        channels[chName] = {
          ...restMeta,
          ...(verifiedDefaultLevels ? { defaultLevels: verifiedDefaultLevels } : {}),
          data,
          ...stats,
          rawBytes,
          sha256: actualSha256,
        };
      } else if (isTiffHeader(rawBytes)) {
        const decoded = decodeTiff(rawBytes, restMeta.tiffPageIndex ?? 0);
        if (
          restMeta.width > 0 &&
          restMeta.height > 0 &&
          (decoded.width !== restMeta.width || decoded.height !== restMeta.height)
        ) {
          throw new Error(
            `Bundle integrity error for "${sb.name}" (${chName}): dimension mismatch (expected ${restMeta.width}x${restMeta.height}, got ${decoded.width}x${decoded.height})`
          );
        }
        channels[chName] = {
          ...restMeta,
          ...(verifiedDefaultLevels ? { defaultLevels: verifiedDefaultLevels } : {}),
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
          rawBytes,
          sha256: actualSha256,
        };
      } else if (options?.decodeRasterFallback) {
        const decoded = await options.decodeRasterFallback(rawBytes);
        if (
          restMeta.width > 0 &&
          restMeta.height > 0 &&
          (decoded.width !== restMeta.width || decoded.height !== restMeta.height)
        ) {
          throw new Error(
            `Bundle integrity error for "${sb.name}" (${chName}): dimension mismatch (expected ${restMeta.width}x${restMeta.height}, got ${decoded.width}x${decoded.height})`
          );
        }
        const stats = computeChannelStats(decoded.data);
        channels[chName] = {
          ...restMeta,
          ...(verifiedDefaultLevels ? { defaultLevels: verifiedDefaultLevels } : {}),
          width: decoded.width,
          height: decoded.height,
          data: decoded.data,
          ...stats,
          rawBytes,
          sha256: actualSha256,
        };
      } else if (isPngOrJpg || typeof Image !== 'undefined') {
        const decoded = await decodeRasterFallback(rawBytes);
        if (
          restMeta.width > 0 &&
          restMeta.height > 0 &&
          (decoded.width !== restMeta.width || decoded.height !== restMeta.height)
        ) {
          throw new Error(
            `Bundle integrity error for "${sb.name}" (${chName}): dimension mismatch (expected ${restMeta.width}x${restMeta.height}, got ${decoded.width}x${decoded.height})`
          );
        }
        const stats = computeChannelStats(decoded.data);
        channels[chName] = {
          ...restMeta,
          ...(verifiedDefaultLevels ? { defaultLevels: verifiedDefaultLevels } : {}),
          width: decoded.width,
          height: decoded.height,
          data: decoded.data,
          ...stats,
          rawBytes,
          sha256: actualSha256,
        };
      } else {
        throw new Error(`Cannot decode embedded non-TIFF image in headless context: ${sc.rawPath}`);
      }
    }

    const firstCh = Object.values(channels)[0];
    if (
      firstCh &&
      sb.width > 0 &&
      sb.height > 0 &&
      (firstCh.width !== sb.width || firstCh.height !== sb.height)
    ) {
      throw new Error(
        `Bundle integrity error for blot "${sb.name}": blot dimensions ${sb.width}x${sb.height} do not match decoded channel dimensions ${firstCh.width}x${firstCh.height}`
      );
    }

    blots.push({
      id: sb.id,
      name: sb.name,
      sourceFileName: sb.sourceFileName,
      ...(sb.sourceFullPath ? { sourceFullPath: sb.sourceFullPath } : {}),
      isPreview: sb.isPreview,
      width: firstCh ? firstCh.width : sb.width,
      height: firstCh ? firstCh.height : sb.height,
      acquisition: sb.acquisition,
      channels,
    });
  }

  // Validate strip dual-channel references against decoded blot channels (catches legacy invalid bundles)
  const blotMap = new Map(blots.map((b) => [b.id, b]));
  for (const st of serialized.strips) {
    if (st.displayMode === 'dual' && st.dualChannels) {
      const blot = blotMap.get(st.blotId);
      const { ch700Key, ch800Key } = st.dualChannels;
      if (!ch700Key || !ch800Key || ch700Key === ch800Key) {
        throw new Error(
          `Invalid dual-channel configuration on strip "${st.name}" (${st.id}): both slots map to "${ch700Key}". Remap channels before opening.`
        );
      }
      if (blot && (!blot.channels[ch700Key] || !blot.channels[ch800Key])) {
        throw new Error(
          `Invalid dual-channel configuration on strip "${st.name}" (${st.id}): channel "${ch700Key}" or "${ch800Key}" is missing from blot "${blot.name}".`
        );
      }
    }
  }

  return {
    schemaVersion: 1,
    blots,
    strips: serialized.strips,
    lanes: serialized.lanes,
    groups: serialized.groups,
    annotationRows: serialized.annotationRows,
    figureSettings: serialized.figureSettings,
    metadata: serialized.metadata,
    quantification: serialized.quantification,
  };
}
