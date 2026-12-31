import { inflateSync } from 'fflate';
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
  const start = totalBytes <= 4 ? valueOffsetBytes : view.getUint32(valueOffsetBytes, littleEndian);
  const out: number[] = [];

  if (type === 2) {
    // ASCII — skip numeric decoding
    return out;
  }

  for (let i = 0; i < count; i++) {
    const pos = start + i * unitSize;
    if (pos + unitSize > view.byteLength) break;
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
  while (sp < src.length && dp < expectedBytes) {
    let n = src[sp++];
    if (n > 127) n -= 256;
    if (n >= 0) {
      const count = n + 1;
      for (let i = 0; i < count && sp < src.length && dp < expectedBytes; i++) {
        out[dp++] = src[sp++];
      }
    } else if (n !== -128) {
      const count = 1 - n;
      const val = src[sp++];
      for (let i = 0; i < count && dp < expectedBytes; i++) {
        out[dp++] = val;
      }
    }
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
      break;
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
      return inflateSync(src);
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
    if (bytePos + bytesPerSample > view.byteLength) return 0;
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
      outBuffer[dstRowOffset + sx] = Number.isFinite(val) ? val : 0;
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

export function decodeTiff(bytes: Uint8Array): DecodedTiff {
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

  const ifdOffset = view.getUint32(4, littleEndian);
  if (ifdOffset + 2 > bytes.byteLength) {
    throw new Error('Invalid TIFF: IFD offset out of bounds');
  }

  const numEntries = view.getUint16(ifdOffset, littleEndian);
  const tags = new Map<number, TiffTag>();
  for (let i = 0; i < numEntries; i++) {
    const entryOffset = ifdOffset + 2 + i * 12;
    if (entryOffset + 12 > bytes.byteLength) break;
    const tagId = view.getUint16(entryOffset, littleEndian);
    const type = view.getUint16(entryOffset + 2, littleEndian);
    const count = view.getUint32(entryOffset + 4, littleEndian);
    const values = readTagValues(view, type, count, entryOffset + 8, littleEndian);
    tags.set(tagId, { type, count, values });
  }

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
  const sampleFormat = getOne(339, 1);
  const predictor = getOne(317, 1);
  const xResolution = tags.get(282)?.values[0];
  const yResolution = tags.get(283)?.values[0];
  const resolutionUnit = tags.get(296)?.values[0];

  const out = new Float32Array(width * height);
  const bytesPerPixel = (bitDepth >> 3) * samplesPerPixel;

  const isTiled = tags.has(322) && tags.has(323) && tags.has(324) && tags.has(325);
  if (isTiled) {
    const tileW = getOne(322, width);
    const tileH = getOne(323, height);
    const tileOffsets = tags.get(324)!.values;
    const tileCounts = tags.get(325)!.values;
    const tilesAcross = Math.ceil(width / tileW);
    const expectedTileBytes = tileW * tileH * bytesPerPixel;

    for (let idx = 0; idx < tileOffsets.length; idx++) {
      const off = tileOffsets[idx];
      const len = tileCounts[idx];
      const rawSlice = bytes.subarray(off, off + len);
      const decompressed = decompressChunk(rawSlice, compression, expectedTileBytes);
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

    for (let idx = 0; idx < stripOffsets.length; idx++) {
      const off = stripOffsets[idx];
      const len = stripCounts[idx];
      const dstY = idx * rowsPerStrip;
      const stripH = Math.min(rowsPerStrip, height - dstY);
      const expectedStripBytes = width * stripH * bytesPerPixel;
      const rawSlice = bytes.subarray(off, off + len);
      const decompressed = decompressChunk(rawSlice, compression, expectedStripBytes);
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
    ...stats,
  };
}
