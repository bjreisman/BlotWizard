import zlib from 'node:zlib';
import { injectPngDpi } from '../lib/rasterExporter';

const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

function crc32(buf: Uint8Array, start = 0, end = buf.length): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) {
    c ^= buf[i];
    for (let j = 0; j < 8; j++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) {
    out[4 + i] = type.charCodeAt(i);
  }
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out, 4, 8 + data.length), false);
  return out;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Encode an 8-bit RGBA buffer into a valid PNG byte array (pure TS + node:zlib).
 * Optionally injects a `pHYs` DPI chunk when `dpi` is provided.
 */
export function encodeRgbaToPng(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  dpi?: number
): Uint8Array {
  if (width <= 0 || height <= 0) {
    throw new Error(`Invalid PNG dimensions: ${width}x${height}`);
  }
  const stride = width * 4;
  if (rgba.length < stride * height) {
    throw new Error(`RGBA buffer too small for ${width}x${height}: got ${rgba.length} bytes`);
  }

  const raw = Buffer.allocUnsafe((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * (stride + 1);
    raw[rowOff] = 0; // Filter type 0 (None)
    const srcOff = y * stride;
    raw.set(rgba.subarray(srcOff, srcOff + stride), rowOff + 1);
  }

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const deflated = zlib.deflateSync(raw, { level: 6 });
  const idatData = new Uint8Array(deflated.buffer, deflated.byteOffset, deflated.byteLength);

  const chunks = [
    PNG_SIGNATURE,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idatData),
    makeChunk('IEND', new Uint8Array(0)),
  ];
  const totalLen = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }

  if (dpi && Number.isFinite(dpi) && dpi > 0) {
    return injectPngDpi(out, dpi);
  }
  return out;
}

/**
 * Decode a non-interlaced PNG image (color types 0, 2, 3, 4, 6; bit depths 8 or 16)
 * into an 8-bit RGBA `Uint8ClampedArray`.
 */
export function decodePngToRgba(bytes: Uint8Array): {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
} {
  if (bytes.length < 33) {
    throw new Error('Invalid PNG: file too short');
  }
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) {
      throw new Error('Invalid PNG signature');
    }
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0;
  let height = 0;
  let bitDepth = 8;
  let colorType = 6;
  let interlace = 0;
  let palette: Uint8Array | null = null;
  let trns: Uint8Array | null = null;
  const idatChunks: Uint8Array[] = [];

  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset, false);
    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7]
    );
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.length) {
      throw new Error(`Truncated PNG chunk: ${type}`);
    }
    const data = bytes.subarray(dataStart, dataEnd);

    if (type === 'IHDR') {
      const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
      width = dv.getUint32(0, false);
      height = dv.getUint32(4, false);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
      if (interlace !== 0) {
        throw new Error('Unsupported PNG: interlaced (Adam7) PNGs are not supported headlessly');
      }
      if (bitDepth !== 8 && bitDepth !== 16) {
        throw new Error(`Unsupported PNG bit depth: ${bitDepth} (supported: 8, 16)`);
      }
      if (colorType === 3 && bitDepth !== 8) {
        throw new Error(`Unsupported indexed PNG bit depth: ${bitDepth}`);
      }
    } else if (type === 'PLTE') {
      palette = data;
    } else if (type === 'tRNS') {
      trns = data;
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }

    offset = dataEnd + 4;
  }

  if (width <= 0 || height <= 0 || idatChunks.length === 0) {
    throw new Error('Invalid PNG: missing IHDR or IDAT');
  }

  let channels = 0;
  switch (colorType) {
    case 0:
      channels = 1;
      break;
    case 2:
      channels = 3;
      break;
    case 3:
      channels = 1;
      break;
    case 4:
      channels = 2;
      break;
    case 6:
      channels = 4;
      break;
    default:
      throw new Error(`Unsupported PNG color type: ${colorType}`);
  }

  const totalIdat = idatChunks.reduce((s, c) => s + c.length, 0);
  const compressed = Buffer.allocUnsafe(totalIdat);
  let pos = 0;
  for (const c of idatChunks) {
    compressed.set(c, pos);
    pos += c.length;
  }

  const inflated = zlib.inflateSync(compressed);
  const bpp = Math.max(1, (channels * bitDepth) / 8);
  const rowBytes = width * bpp;
  const expected = (rowBytes + 1) * height;
  if (inflated.length < expected) {
    throw new Error(`Corrupt PNG: inflated data too short (${inflated.length} < ${expected})`);
  }

  // Unfilter scanlines
  const raw = new Uint8Array(rowBytes * height);
  for (let y = 0; y < height; y++) {
    const srcRow = y * (rowBytes + 1);
    const filter = inflated[srcRow];
    const dstRow = y * rowBytes;
    const prevRow = (y - 1) * rowBytes;

    for (let x = 0; x < rowBytes; x++) {
      const filt = inflated[srcRow + 1 + x];
      const a = x >= bpp ? raw[dstRow + x - bpp] : 0;
      const b = y > 0 ? raw[prevRow + x] : 0;
      const c = y > 0 && x >= bpp ? raw[prevRow + x - bpp] : 0;
      let val = 0;
      switch (filter) {
        case 0:
          val = filt;
          break;
        case 1:
          val = (filt + a) & 0xff;
          break;
        case 2:
          val = (filt + b) & 0xff;
          break;
        case 3:
          val = (filt + ((a + b) >> 1)) & 0xff;
          break;
        case 4:
          val = (filt + paethPredictor(a, b, c)) & 0xff;
          break;
        default:
          throw new Error(`Unsupported PNG filter type: ${filter}`);
      }
      raw[dstRow + x] = val;
    }
  }

  const rgba = new Uint8ClampedArray(width * height * 4);
  const bytesPerSample = bitDepth === 16 ? 2 : 1;

  for (let i = 0; i < width * height; i++) {
    const p = i * 4;
    const s = i * bpp;

    if (colorType === 0) {
      const g = raw[s]; // MSB for 16-bit, byte for 8-bit
      rgba[p] = g;
      rgba[p + 1] = g;
      rgba[p + 2] = g;
      rgba[p + 3] = 255;
    } else if (colorType === 2) {
      rgba[p] = raw[s];
      rgba[p + 1] = raw[s + bytesPerSample];
      rgba[p + 2] = raw[s + bytesPerSample * 2];
      rgba[p + 3] = 255;
    } else if (colorType === 3) {
      const idx = raw[s];
      if (!palette || idx * 3 + 2 >= palette.length) {
        rgba[p] = 0;
        rgba[p + 1] = 0;
        rgba[p + 2] = 0;
        rgba[p + 3] = 255;
      } else {
        rgba[p] = palette[idx * 3];
        rgba[p + 1] = palette[idx * 3 + 1];
        rgba[p + 2] = palette[idx * 3 + 2];
        rgba[p + 3] = trns && idx < trns.length ? trns[idx] : 255;
      }
    } else if (colorType === 4) {
      const g = raw[s];
      rgba[p] = g;
      rgba[p + 1] = g;
      rgba[p + 2] = g;
      rgba[p + 3] = raw[s + bytesPerSample];
    } else {
      // RGBA
      rgba[p] = raw[s];
      rgba[p + 1] = raw[s + bytesPerSample];
      rgba[p + 2] = raw[s + bytesPerSample * 2];
      rgba[p + 3] = raw[s + bytesPerSample * 3];
    }
  }

  return { width, height, rgba };
}
