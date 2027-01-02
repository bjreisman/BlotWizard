import { inflateSync, unzlibSync } from 'fflate';
import { float16ToFloat32 } from './float16';

export interface DecodedTiff {
  width: number;
  height: number;
  data: Float32Array;
  bitDepth: number;
  sampleFormat: number;
  samplesPerPixel: number;
  photometric: number;
  xResolution?: number;
  yResolution?: number;
  resolutionUnit?: number;
  imageDescription?: string;
  pageName?: string;
  software?: string;
  dateTime?: string;
  pageIndex?: number;
  min: number;
  max: number;
  p01: number;
  p15: number;
  p50: number;
  p99: number;
  p996: number;
  p999: number;
}

interface TiffTag {
  type: number;
  count: number;
  values: number[];
}

const TYPE_SIZES: Record<number, number> = {
  1: 1, // BYTE
  2: 1, // ASCII
  3: 2, // SHORT
  4: 4, // LONG
  5: 8, // RATIONAL
  6: 1, // SBYTE
  7: 1, // UNDEFINED
  8: 2, // SSHORT
  9: 4, // SLONG
  10: 8, // SRATIONAL
  11: 4, // FLOAT
  12: 8, // DOUBLE
};

function readTagValues(
  view: DataView,
  type: number,
  count: number,
  valueOffsetBytes: number,
  littleEndian: boolean
): number[] {
  const unitSize = TYPE_SIZES[type] ?? 1;
  const totalBytes = unitSize * count;
  if (totalBytes > 4) {
    if (valueOffsetBytes + 4 > view.byteLength) {
      throw new Error('Invalid TIFF: tag offset out of bounds');
    }
  } else if (valueOffsetBytes + totalBytes > view.byteLength) {
    throw new Error('Invalid TIFF: inline tag value truncated');
  }
  const start = totalBytes <= 4 ? valueOffsetBytes : view.getUint32(valueOffsetBytes, littleEndian);
  if (totalBytes > 4 && start + totalBytes > view.byteLength) {
    throw new Error('Invalid TIFF: tag value data truncated');
  }
  const out: number[] = [];

  if (type === 2) {
    // ASCII — skip numeric decoding
    return out;
  }

  for (let i = 0; i < count; i++) {
    const pos = start + i * unitSize;
    if (pos + unitSize > view.byteLength) {
      throw new Error('Invalid TIFF: tag value data truncated');
    }
    switch (type) {
      case 1:
      case 7:
        out.push(view.getUint8(pos));
        break;
      case 3:
        out.push(view.getUint16(pos, littleEndian));
        break;
      case 4:
        out.push(view.getUint32(pos, littleEndian));
        break;
      case 5: {
        const num = view.getUint32(pos, littleEndian);
        const den = view.getUint32(pos + 4, littleEndian);
        out.push(den === 0 ? 0 : num / den);
        break;
      }
      case 6:
        out.push(view.getInt8(pos));
        break;
      case 8:
        out.push(view.getInt16(pos, littleEndian));
        break;
      case 9:
        out.push(view.getInt32(pos, littleEndian));
        break;
      case 10: {
        const num = view.getInt32(pos, littleEndian);
        const den = view.getInt32(pos + 4, littleEndian);
        out.push(den === 0 ? 0 : num / den);
        break;
      }
      case 11:
        out.push(view.getFloat32(pos, littleEndian));
        break;
      case 12:
        out.push(view.getFloat64(pos, littleEndian));
        break;
      default:
        out.push(0);
    }
  }
  return out;
}

function decompressPackBits(src: Uint8Array, expectedBytes: number): Uint8Array {
  const out = new Uint8Array(expectedBytes);
  let sp = 0;
  let dp = 0;
  while (dp < expectedBytes) {
    if (sp >= src.length) {
      throw new Error('Invalid TIFF: truncated PackBits stream');
    }
    let n = src[sp++];
    if (n > 127) n -= 256;
    if (n >= 0) {
      const count = n + 1;
      if (sp + count > src.length) {
        throw new Error('Invalid TIFF: truncated PackBits stream');
      }
      for (let i = 0; i < count && dp < expectedBytes; i++) {
        out[dp++] = src[sp++];
      }
    } else if (n !== -128) {
      const count = 1 - n;
      if (sp >= src.length) {
        throw new Error('Invalid TIFF: truncated PackBits stream');
      }
      const val = src[sp++];
      for (let i = 0; i < count && dp < expectedBytes; i++) {
        out[dp++] = val;
      }
    }
  }
  if (dp !== expectedBytes) {
    throw new Error('Invalid TIFF: truncated PackBits stream');
  }
  return out;
}

function decompressLzw(src: Uint8Array): Uint8Array {
  // TIFF LZW is MSB-first with early change
  let bitPos = 0;
  let codeSize = 9;
  const CLEAR_CODE = 256;
  const EOI_CODE = 257;

  const readCode = (): number => {
    let code = 0;
    let bitsNeeded = codeSize;
    while (bitsNeeded > 0) {
      const bytePos = bitPos >> 3;
      if (bytePos >= src.length) return EOI_CODE;
      const bitOffset = bitPos & 7;
      const available = 8 - bitOffset;
      const take = Math.min(bitsNeeded, available);
      const mask = ((1 << take) - 1) << (available - take);
      code = (code << take) | ((src[bytePos] & mask) >> (available - take));
      bitPos += take;
      bitsNeeded -= take;
    }
    return code;
  };

  let table: Uint8Array[] = [];
  const initTable = () => {
    table = new Array(258);
    for (let i = 0; i < 256; i++) table[i] = Uint8Array.of(i);
    table[256] = new Uint8Array(0);
    table[257] = new Uint8Array(0);
    codeSize = 9;
  };

  initTable();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let prevEntry: Uint8Array | null = null;

  while (true) {
    const code = readCode();
    if (code === EOI_CODE) break;
    if (code === CLEAR_CODE) {
      initTable();
      prevEntry = null;
      continue;
    }

    let entry: Uint8Array;
    if (code < table.length) {
      entry = table[code];
    } else if (prevEntry && code === table.length) {
      entry = new Uint8Array(prevEntry.length + 1);
      entry.set(prevEntry);
      entry[prevEntry.length] = prevEntry[0];
    } else {
      throw new Error('Invalid TIFF: corrupt or truncated LZW stream');
    }

    chunks.push(entry);
    total += entry.length;

    if (prevEntry) {
      const next = new Uint8Array(prevEntry.length + 1);
      next.set(prevEntry);
      next[prevEntry.length] = entry[0];
      table.push(next);
      // TIFF LZW early change
      if (table.length === 511) codeSize = 10;
      else if (table.length === 1023) codeSize = 11;
      else if (table.length === 2047) codeSize = 12;
    }
    prevEntry = entry;
  }

  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

function decompressChunk(
  src: Uint8Array,
  compression: number,
  expectedBytes: number
): Uint8Array {
  switch (compression) {
    case 1:
      return src;
    case 5:
      return decompressLzw(src);
    case 8:
    case 32946:
      try {
        return unzlibSync(src);
      } catch {
        return inflateSync(src);
      }
    case 32773:
      return decompressPackBits(src, expectedBytes);
    default:
      throw new Error(`Unsupported TIFF compression scheme: ${compression}`);
  }
}

function undoHorizontalPredictor(
  bytes: Uint8Array,
  width: number,
  height: number,
  samplesPerPixel: number,
  bitDepth: number,
  littleEndian: boolean
): void {
  if (bitDepth === 8) {
    const stride = width * samplesPerPixel;
    for (let y = 0; y < height; y++) {
      const row = y * stride;
      for (let i = samplesPerPixel; i < stride; i++) {
        bytes[row + i] = (bytes[row + i] + bytes[row + i - samplesPerPixel]) & 0xff;
      }
    }
  } else if (bitDepth === 16) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const stride = width * samplesPerPixel;
    for (let y = 0; y < height; y++) {
      const row = y * stride;
      for (let i = samplesPerPixel; i < stride; i++) {
        const cur = view.getUint16((row + i) * 2, littleEndian);
        const prev = view.getUint16((row + i - samplesPerPixel) * 2, littleEndian);
        view.setUint16((row + i) * 2, (cur + prev) & 0xffff, littleEndian);
      }
    }
  } else if (bitDepth === 32) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const stride = width * samplesPerPixel;
    for (let y = 0; y < height; y++) {
      const row = y * stride;
      for (let i = samplesPerPixel; i < stride; i++) {
        const cur = view.getUint32((row + i) * 4, littleEndian);
        const prev = view.getUint32((row + i - samplesPerPixel) * 4, littleEndian);
        view.setUint32((row + i) * 4, (cur + prev) >>> 0, littleEndian);
      }
    }
  } else {
    throw new Error(`Unsupported TIFF bit depth for horizontal predictor: ${bitDepth}`);
  }
}

function decodeSampleRowToFloat32(
  bytes: Uint8Array,
  bitDepth: number,
  sampleFormat: number,
  samplesPerPixel: number,
  littleEndian: boolean,
  outBuffer: Float32Array,
  dstX: number,
  dstY: number,
  dstWidth: number,
  chunkWidth: number,
  chunkHeight: number,
  dstHeight: number
): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const bytesPerSample = bitDepth >> 3;
  const pixelStride = bytesPerSample * samplesPerPixel;

  const readSingleSample = (bytePos: number): number => {
    if (bytePos + bytesPerSample > view.byteLength) {
      throw new Error('Invalid TIFF: truncated pixel sample data');
    }
    if (bitDepth === 16 && sampleFormat === 3) {
      return float16ToFloat32(view.getUint16(bytePos, littleEndian));
    }
    if (bitDepth === 32 && sampleFormat === 3) {
      return view.getFloat32(bytePos, littleEndian);
    }
    if (bitDepth === 16 && sampleFormat === 1) {
      return view.getUint16(bytePos, littleEndian);
    }
    if (bitDepth === 16 && sampleFormat === 2) {
      return view.getInt16(bytePos, littleEndian);
    }
    if (bitDepth === 8 && sampleFormat === 1) {
      return view.getUint8(bytePos);
    }
    if (bitDepth === 32 && sampleFormat === 1) {
      return view.getUint32(bytePos, littleEndian);
    }
    throw new Error(`Unsupported TIFF sample encoding: ${bitDepth}-bit, format=${sampleFormat}`);
  };

  for (let sy = 0; sy < chunkHeight; sy++) {
    const py = dstY + sy;
    if (py >= dstHeight) break;
    const srcRowOffset = sy * chunkWidth * pixelStride;
    const dstRowOffset = py * dstWidth + dstX;
    const copyW = Math.min(chunkWidth, dstWidth - dstX);

    for (let sx = 0; sx < copyW; sx++) {
      const pOff = srcRowOffset + sx * pixelStride;
      let val: number;
      if (samplesPerPixel >= 3) {
        const r = readSingleSample(pOff);
        const g = readSingleSample(pOff + bytesPerSample);
        const b = readSingleSample(pOff + bytesPerSample * 2);
        val = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      } else {
        val = readSingleSample(pOff);
      }
      if (!Number.isFinite(val)) {
        throw new Error(`Invalid TIFF: non-finite sample value (${val})`);
      }
      outBuffer[dstRowOffset + sx] = val;
    }
  }
}

export function computeChannelStats(data: Float32Array): {
  min: number;
  max: number;
  p01: number;
  p15: number;
  p50: number;
  p99: number;
  p996: number;
  p999: number;
} {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < data.length; i++) {
    const v = data[i];
    if (!Number.isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (!Number.isFinite(min)) {
    return { min: 0, max: 1, p01: 0, p15: 0.15, p50: 0.5, p99: 0.99, p996: 0.996, p999: 0.999 };
  }

  // Subsample up to 60k pixels for fast deterministic percentiles
  const maxSamples = 60000;
  const step = Math.max(1, Math.floor(data.length / maxSamples));
  const sampled: number[] = [];
  for (let i = 0; i < data.length; i += step) {
    const v = data[i];
    if (Number.isFinite(v)) sampled.push(v);
  }
  sampled.sort((a, b) => a - b);
  const at = (q: number) => sampled[Math.min(sampled.length - 1, Math.max(0, Math.floor(q * (sampled.length - 1))))];

  return {
    min,
    max,
    p01: at(0.01),
    p15: at(0.15),
    p50: at(0.5),
    p99: at(0.99),
    p996: at(0.996),
    p999: at(0.999),
  };
}

function readAsciiTag(
  bytes: Uint8Array,
  view: DataView,
  type: number,
  count: number,
  valueOffsetBytes: number,
  littleEndian: boolean
): string | undefined {
  if (type !== 2 || count === 0) return undefined;
  const totalBytes = count;
  if (totalBytes > 4) {
    if (valueOffsetBytes + 4 > view.byteLength) return undefined;
  } else if (valueOffsetBytes + totalBytes > view.byteLength) {
    return undefined;
  }
  const start = totalBytes <= 4 ? valueOffsetBytes : view.getUint32(valueOffsetBytes, littleEndian);
  if (start + totalBytes > bytes.byteLength) return undefined;
  let end = start + totalBytes;
  while (end > start && bytes[end - 1] === 0) end--;
  if (end <= start) return undefined;
  let s = '';
  for (let i = start; i < end; i++) {
    s += bytes[i] === 0 ? ' ' : String.fromCharCode(bytes[i]);
  }
  const trimmed = s.trim();
  return trimmed || undefined;
}

const MAX_TIFF_PAGES = 64;

function readTiffHeader(bytes: Uint8Array): {
  view: DataView;
  littleEndian: boolean;
  firstIfdOffset: number;
} {
  if (bytes.byteLength < 8) {
    throw new Error('Invalid TIFF: file too short');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const bom0 = bytes[0];
  const bom1 = bytes[1];
  let littleEndian: boolean;
  if (bom0 === 0x49 && bom1 === 0x49) {
    littleEndian = true;
  } else if (bom0 === 0x4d && bom1 === 0x4d) {
    littleEndian = false;
  } else {
    throw new Error('Invalid TIFF: unrecognized byte-order marker');
  }

  const magic = view.getUint16(2, littleEndian);
  if (magic !== 42) {
    throw new Error(`Unsupported TIFF magic number: ${magic}`);
  }

  const firstIfdOffset = view.getUint32(4, littleEndian);
  return { view, littleEndian, firstIfdOffset };
}

function decodeIfdAtOffset(
  bytes: Uint8Array,
  view: DataView,
  ifdOffset: number,
  littleEndian: boolean,
  pageIndex: number
): { decoded: DecodedTiff; nextIfdOffset: number } {
  if (ifdOffset <= 0 || ifdOffset + 2 > bytes.byteLength) {
    throw new Error('Invalid TIFF: IFD offset out of bounds');
  }

  const numEntries = view.getUint16(ifdOffset, littleEndian);
  const ifdEnd = ifdOffset + 2 + numEntries * 12;
  if (ifdEnd > bytes.byteLength) {
    throw new Error('Invalid TIFF: truncated IFD');
  }
  const tags = new Map<number, TiffTag>();
  const asciiTags = new Map<number, string>();
  for (let i = 0; i < numEntries; i++) {
    const entryOffset = ifdOffset + 2 + i * 12;
    const tagId = view.getUint16(entryOffset, littleEndian);
    const type = view.getUint16(entryOffset + 2, littleEndian);
    const count = view.getUint32(entryOffset + 4, littleEndian);
    if (type === 2 && (tagId === 270 || tagId === 285 || tagId === 305 || tagId === 306)) {
      const str = readAsciiTag(bytes, view, type, count, entryOffset + 8, littleEndian);
      if (str) asciiTags.set(tagId, str);
    }
    const values = readTagValues(view, type, count, entryOffset + 8, littleEndian);
    tags.set(tagId, { type, count, values });
  }
  const nextIfdOffset = ifdEnd + 4 <= bytes.byteLength ? view.getUint32(ifdEnd, littleEndian) : 0;

  const getOne = (id: number, fallback: number): number => tags.get(id)?.values[0] ?? fallback;

  const width = getOne(256, 0);
  const height = getOne(257, 0);
  if (width <= 0 || height <= 0) {
    throw new Error('Invalid TIFF dimensions');
  }

  const bitsPerSampleArr = tags.get(258)?.values ?? [8];
  const bitDepth = bitsPerSampleArr[0] ?? 8;
  const compression = getOne(259, 1);
  const photometric = getOne(262, 1);
  const samplesPerPixel = getOne(277, bitsPerSampleArr.length || 1);
  const orientation = getOne(274, 1);
  const planarConfig = getOne(284, 1);
  const sampleFormat = getOne(339, 1);
  const predictor = getOne(317, 1);
  const xResolution = tags.get(282)?.values[0];
  const yResolution = tags.get(283)?.values[0];
  const resolutionUnit = tags.get(296)?.values[0];
  const imageDescription = asciiTags.get(270);
  const pageName = asciiTags.get(285);
  const software = asciiTags.get(305);
  const dateTime = asciiTags.get(306);

  if (orientation !== 1) {
    throw new Error(
      `Unsupported TIFF orientation: ${orientation} (only orientation 1 is supported)`
    );
  }
  if (predictor !== 1 && predictor !== 2) {
    throw new Error(`Unsupported TIFF predictor: ${predictor}`);
  }
  if (predictor === 2 && sampleFormat === 3) {
    throw new Error('Unsupported TIFF predictor 2 for floating-point samples');
  }

  if (bitDepth < 8 || bitDepth % 8 !== 0) {
    throw new Error(`Unsupported TIFF bit depth: ${bitDepth}`);
  }
  if (samplesPerPixel < 1) {
    throw new Error(`Invalid TIFF samplesPerPixel: ${samplesPerPixel}`);
  }
  if (planarConfig !== 1 && samplesPerPixel > 1) {
    throw new Error(`Unsupported TIFF planar configuration: ${planarConfig}`);
  }

  const out = new Float32Array(width * height);
  const bytesPerPixel = (bitDepth >> 3) * samplesPerPixel;

  const isTiled = tags.has(322) && tags.has(323) && tags.has(324) && tags.has(325);
  if (isTiled) {
    const tileW = getOne(322, width);
    const tileH = getOne(323, height);
    if (tileW <= 0 || tileH <= 0) {
      throw new Error(`Invalid TIFF tile dimensions: ${tileW}x${tileH}`);
    }
    const tileOffsets = tags.get(324)!.values;
    const tileCounts = tags.get(325)!.values;
    const tilesAcross = Math.ceil(width / tileW);
    const tilesDown = Math.ceil(height / tileH);
    const expectedTiles = tilesAcross * tilesDown;
    if (tileOffsets.length !== expectedTiles || tileCounts.length !== expectedTiles) {
      throw new Error(
        `Invalid TIFF: expected ${expectedTiles} tile offsets/counts, got ${tileOffsets.length}/${tileCounts.length}`
      );
    }
    const expectedTileBytes = tileW * tileH * bytesPerPixel;

    for (let idx = 0; idx < expectedTiles; idx++) {
      const off = tileOffsets[idx];
      const len = tileCounts[idx];
      if (!Number.isFinite(off) || !Number.isFinite(len) || off < 0 || len < 0 || off + len > bytes.byteLength) {
        throw new Error(
          `Invalid TIFF: tile ${idx} out of bounds (offset=${off}, length=${len}, fileSize=${bytes.byteLength})`
        );
      }
      const rawSlice = bytes.subarray(off, off + len);
      const decompressed = decompressChunk(rawSlice, compression, expectedTileBytes);
      if (decompressed.byteLength < expectedTileBytes) {
        throw new Error(
          `Invalid TIFF: tile ${idx} decompressed to ${decompressed.byteLength} bytes, expected ${expectedTileBytes}`
        );
      }
      const mutable = predictor === 2 ? new Uint8Array(decompressed) : decompressed;
      if (predictor === 2) {
        undoHorizontalPredictor(mutable, tileW, tileH, samplesPerPixel, bitDepth, littleEndian);
      }
      const ty = Math.floor(idx / tilesAcross);
      const tx = idx % tilesAcross;
      decodeSampleRowToFloat32(
        mutable,
        bitDepth,
        sampleFormat,
        samplesPerPixel,
        littleEndian,
        out,
        tx * tileW,
        ty * tileH,
        width,
        tileW,
        tileH,
        height
      );
    }
  } else {
    const stripOffsets = tags.get(273)?.values;
    const stripCounts = tags.get(279)?.values;
    const rowsPerStrip = getOne(278, height);
    if (!stripOffsets || !stripCounts) {
      throw new Error('Invalid TIFF: missing strip/tile offsets');
    }
    if (rowsPerStrip <= 0) {
      throw new Error(`Invalid TIFF rowsPerStrip: ${rowsPerStrip}`);
    }
    const expectedStrips = Math.ceil(height / rowsPerStrip);
    if (stripOffsets.length !== expectedStrips || stripCounts.length !== expectedStrips) {
      throw new Error(
        `Invalid TIFF: expected ${expectedStrips} strip offsets/counts, got ${stripOffsets.length}/${stripCounts.length}`
      );
    }

    for (let idx = 0; idx < expectedStrips; idx++) {
      const off = stripOffsets[idx];
      const len = stripCounts[idx];
      if (!Number.isFinite(off) || !Number.isFinite(len) || off < 0 || len < 0 || off + len > bytes.byteLength) {
        throw new Error(
          `Invalid TIFF: strip ${idx} out of bounds (offset=${off}, length=${len}, fileSize=${bytes.byteLength})`
        );
      }
      const dstY = idx * rowsPerStrip;
      const stripH = Math.min(rowsPerStrip, height - dstY);
      const expectedStripBytes = width * stripH * bytesPerPixel;
      const rawSlice = bytes.subarray(off, off + len);
      const decompressed = decompressChunk(rawSlice, compression, expectedStripBytes);
      if (decompressed.byteLength < expectedStripBytes) {
        throw new Error(
          `Invalid TIFF: strip ${idx} decompressed to ${decompressed.byteLength} bytes, expected ${expectedStripBytes}`
        );
      }
      const mutable = predictor === 2 ? new Uint8Array(decompressed) : decompressed;
      if (predictor === 2) {
        undoHorizontalPredictor(mutable, width, stripH, samplesPerPixel, bitDepth, littleEndian);
      }
      decodeSampleRowToFloat32(
        mutable,
        bitDepth,
        sampleFormat,
        samplesPerPixel,
        littleEndian,
        out,
        0,
        dstY,
        width,
        width,
        stripH,
        height
      );
    }
  }

  const stats = computeChannelStats(out);
  return {
    decoded: {
      width,
      height,
      data: out,
      bitDepth,
      sampleFormat,
      samplesPerPixel,
      photometric,
      xResolution,
      yResolution,
      resolutionUnit,
      ...(imageDescription ? { imageDescription } : {}),
      ...(pageName ? { pageName } : {}),
      ...(software ? { software } : {}),
      ...(dateTime ? { dateTime } : {}),
      pageIndex,
      ...stats,
    },
    nextIfdOffset,
  };
}

/**
 * Decode a single IFD page (defaults to page 0) from a TIFF byte buffer.
 */
export function decodeTiff(bytes: Uint8Array, pageIndex = 0): DecodedTiff {
  if (!Number.isInteger(pageIndex) || pageIndex < 0) {
    throw new Error(`Invalid TIFF page index: ${pageIndex}`);
  }
  const { view, littleEndian, firstIfdOffset } = readTiffHeader(bytes);
  let currentOffset = firstIfdOffset;
  const visited = new Set<number>();

  for (let idx = 0; idx <= pageIndex; idx++) {
    if (currentOffset === 0 || currentOffset + 2 > bytes.byteLength) {
      if (idx === 0) {
        throw new Error('Invalid TIFF: IFD offset out of bounds');
      }
      throw new Error(`Invalid TIFF: page index ${pageIndex} out of range (found ${idx} page(s))`);
    }
    if (visited.has(currentOffset)) {
      throw new Error('Invalid TIFF: cyclic IFD pointer detected');
    }
    visited.add(currentOffset);

    if (idx === pageIndex) {
      return decodeIfdAtOffset(bytes, view, currentOffset, littleEndian, idx).decoded;
    }

    const numEntries = view.getUint16(currentOffset, littleEndian);
    const ifdEnd = currentOffset + 2 + numEntries * 12;
    if (ifdEnd + 4 > bytes.byteLength) {
      throw new Error('Invalid TIFF: truncated IFD');
    }
    currentOffset = view.getUint32(ifdEnd, littleEndian);
  }

  throw new Error(`Invalid TIFF: page index ${pageIndex} out of range`);
}

/**
 * Decode all IFD pages from a single- or multi-page TIFF byte buffer.
 */
export function decodeTiffAllPages(bytes: Uint8Array): DecodedTiff[] {
  const { view, littleEndian, firstIfdOffset } = readTiffHeader(bytes);
  const pages: DecodedTiff[] = [];
  const visited = new Set<number>();
  let currentOffset = firstIfdOffset;

  while (currentOffset !== 0) {
    if (pages.length >= MAX_TIFF_PAGES) {
      throw new Error(`Invalid TIFF: exceeded maximum supported page count (${MAX_TIFF_PAGES})`);
    }
    if (visited.has(currentOffset)) {
      throw new Error('Invalid TIFF: cyclic IFD pointer detected');
    }
    visited.add(currentOffset);
    const { decoded, nextIfdOffset } = decodeIfdAtOffset(
      bytes,
      view,
      currentOffset,
      littleEndian,
      pages.length
    );
    pages.push(decoded);
    currentOffset = nextIfdOffset;
  }

  if (pages.length === 0) {
    throw new Error('Invalid TIFF: no IFD pages found');
  }
  return pages;
}

/**
 * Derive physical dimensions in millimeters from TIFF XResolution/YResolution/ResolutionUnit tags.
 * Returns undefined when no absolute physical unit is present or when tags look like an uncalibrated
 * screen DPI default (e.g. 72/96 dpi producing an implausibly large blot > 260 mm).
 */
export function computeTiffPhysicalSizeMm(
  decoded: Pick<DecodedTiff, 'width' | 'height' | 'xResolution' | 'yResolution' | 'resolutionUnit'>
): { widthMm: number; heightMm: number } | undefined {
  const xRes = decoded.xResolution;
  const yRes = decoded.yResolution ?? xRes;
  if (!xRes || !Number.isFinite(xRes) || xRes <= 0 || !yRes || !Number.isFinite(yRes) || yRes <= 0) {
    return undefined;
  }
  // TIFF 6.0 ResolutionUnit: 1 = none, 2 = inch (default), 3 = centimeter
  const unit = decoded.resolutionUnit ?? 2;
  if (unit !== 2 && unit !== 3) return undefined;

  const mmPerUnit = unit === 3 ? 10 : 25.4;
  const widthMm = (decoded.width / xRes) * mmPerUnit;
  const heightMm = (decoded.height / yRes) * mmPerUnit;
  if (!Number.isFinite(widthMm) || !Number.isFinite(heightMm)) return undefined;

  // Guard against uncalibrated default screen DPI (72 / 96 dpi) written by generic exporters
  const isLikelyScreenDpi =
    unit === 2 && (Math.abs(xRes - 72) < 0.5 || Math.abs(xRes - 96) < 0.5);
  if (isLikelyScreenDpi && Math.max(widthMm, heightMm) > 260) {
    return undefined;
  }

  // Reject clearly non-physical dimensions (< 2 mm or > 400 mm)
  if (Math.min(widthMm, heightMm) < 2 || Math.max(widthMm, heightMm) > 400) {
    return undefined;
  }

  return {
    widthMm: Math.round(widthMm * 10) / 10,
    heightMm: Math.round(heightMm * 10) / 10,
  };
}

