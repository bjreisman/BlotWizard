import JSZip from 'jszip';

/**
 * Convert a finite non-negative JavaScript number to IEEE-754 binary16 (uint16).
 * Good enough for generating exact synthetic LI-COR Odyssey float16 TIFF test fixtures.
 */
export function float32ToFloat16(val: number): number {
  const f32 = new Float32Array(1);
  const u32 = new Uint32Array(f32.buffer);
  f32[0] = val;
  const x = u32[0];

  const sign = (x >>> 16) & 0x8000;
  let exp = ((x >>> 23) & 0xff) - 127 + 15;
  let mant = x & 0x007fffff;

  if (exp <= 0) {
    if (exp < -10) return sign;
    mant = (mant | 0x00800000) >>> (1 - exp);
    return sign | ((mant + 0x00001000) >>> 13);
  }
  if (exp >= 31) {
    return sign | 0x7c00;
  }
  return sign | (exp << 10) | ((mant + 0x00001000) >>> 13);
}

/**
 * Encode a grayscale Float32 array as an uncompressed tiled IEEE float16 TIFF
 * matching the LI-COR Odyssey CLx format (TileWidth=128, TileLength=128, SampleFormat=3).
 */
export function encodeTiledFloat16Tiff(
  data: Float32Array,
  width: number,
  height: number,
  tileW = 128,
  tileH = 128
): Uint8Array {
  const tilesX = Math.ceil(width / tileW);
  const tilesY = Math.ceil(height / tileH);
  const numTiles = tilesX * tilesY;
  const tileBytes = tileW * tileH * 2;

  const numTags = 13;
  const headerSize = 8;
  const ifdSize = 2 + numTags * 12 + 4;
  const extraStart = headerSize + ifdSize;
  const offsetsArraySize = numTiles > 1 ? numTiles * 4 : 0;
  const countsArraySize = numTiles > 1 ? numTiles * 4 : 0;
  const dataStart = extraStart + offsetsArraySize + countsArraySize;

  const totalSize = dataStart + numTiles * tileBytes;
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);

  // Header: little-endian 'II', magic 42, IFD offset 8
  out[0] = 0x49;
  out[1] = 0x49;
  view.setUint16(2, 42, true);
  view.setUint32(4, headerSize, true);

  const tileOffsets: number[] = [];
  const tileCounts: number[] = [];

  for (let ty = 0; ty < tilesY; ty++) {
    for (let tx = 0; tx < tilesX; tx++) {
      const idx = ty * tilesX + tx;
      const off = dataStart + idx * tileBytes;
      tileOffsets.push(off);
      tileCounts.push(tileBytes);

      for (let sy = 0; sy < tileH; sy++) {
        const py = ty * tileH + sy;
        if (py >= height) break;
        for (let sx = 0; sx < tileW; sx++) {
          const px = tx * tileW + sx;
          if (px >= width) break;
          const v = data[py * width + px];
          view.setUint16(off + (sy * tileW + sx) * 2, float32ToFloat16(v), true);
        }
      }
    }
  }

  const offsetsFieldOff = extraStart;
  const countsFieldOff = extraStart + offsetsArraySize;
  if (numTiles > 1) {
    for (let i = 0; i < numTiles; i++) {
      view.setUint32(offsetsFieldOff + i * 4, tileOffsets[i], true);
      view.setUint32(countsFieldOff + i * 4, tileCounts[i], true);
    }
  }

  let p = headerSize;
  view.setUint16(p, numTags, true);
  p += 2;

  const writeTag = (tag: number, type: number, count: number, value: number) => {
    view.setUint16(p, tag, true);
    view.setUint16(p + 2, type, true);
    view.setUint32(p + 4, count, true);
    if (type === 3 && count === 1) {
      view.setUint16(p + 8, value, true);
      view.setUint16(p + 10, 0, true);
    } else {
      view.setUint32(p + 8, value, true);
    }
    p += 12;
  };

  writeTag(254, 4, 1, 0); // NewSubfileType
  writeTag(256, 4, 1, width); // ImageWidth
  writeTag(257, 4, 1, height); // ImageLength
  writeTag(258, 3, 1, 16); // BitsPerSample
  writeTag(259, 3, 1, 1); // Compression = none
  writeTag(262, 3, 1, 1); // PhotometricInterpretation = MinIsBlack
  writeTag(277, 3, 1, 1); // SamplesPerPixel
  writeTag(322, 3, 1, tileW); // TileWidth
  writeTag(323, 3, 1, tileH); // TileLength
  writeTag(324, 4, numTiles, numTiles > 1 ? offsetsFieldOff : tileOffsets[0]); // TileOffsets
  writeTag(325, 4, numTiles, numTiles > 1 ? countsFieldOff : tileCounts[0]); // TileByteCounts
  writeTag(339, 3, 1, 3); // SampleFormat = IEEE float
  writeTag(274, 3, 1, 1); // Orientation (note: not strictly sorted; decoder uses Map)
  view.setUint32(p, 0, true);

  return out;
}

function makeSyntheticBandImage(width: number, height: number, bandY: number, bgLevel: number, peak: number): Float32Array {
  const arr = new Float32Array(width * height);
  arr.fill(bgLevel);
  for (let y = 0; y < height; y++) {
    const dy = (y - bandY) / 3.0;
    const bandProfile = Math.exp(-dy * dy);
    for (let x = 0; x < width; x++) {
      // Three vertical lanes + faint ladder on left edge
      const inLane =
        (x >= width * 0.2 && x <= width * 0.35) ||
        (x >= width * 0.43 && x <= width * 0.58) ||
        (x >= width * 0.66 && x <= width * 0.81);
      const isLadder = x >= width * 0.05 && x <= width * 0.12 && y % 20 < 4;
      if (inLane) {
        const laneWeight = x > width * 0.65 ? 1.0 : x > width * 0.42 ? 0.6 : 0.3;
        arr[y * width + x] = bgLevel + peak * laneWeight * bandProfile;
      } else if (isLadder) {
        arr[y * width + x] = bgLevel + peak * 0.8;
      }
    }
  }
  return arr;
}

/**
 * Builds an in-memory synthetic LI-COR Image Studio .zip archive containing:
 * - `0001001_01`: low-resolution preview scan (`isPreview = true`)
 * - `0001002_01`: multi-tile 160x96 169um full scan (`isPreview = false`, 700 nm + 800 nm)
 */
export async function buildSyntheticLicorZip(): Promise<Uint8Array> {
  const zip = new JSZip();

  // Preview scan (small single-tile)
  const p700 = makeSyntheticBandImage(48, 32, 16, 8.0, 20.0);
  const p800 = makeSyntheticBandImage(48, 32, 16, 1.0, 5.0);
  zip.file('0001001_01/0001001_01_700.TIF', encodeTiledFloat16Tiff(p700, 48, 32, 128, 128));
  zip.file('0001001_01/0001001_01_800.TIF', encodeTiledFloat16Tiff(p800, 48, 32, 128, 128));
  zip.file(
    '0001001_01/0001001_01_acq.txt',
    [
      'InstrumentModel=Odyssey CLx',
      'InstrumentName=CLX-TEST',
      'AcqResolution=preview',
      'Quality=lowest',
      'TimeStamp=2026, 9, 20, 9, 0, 0, 0',
      'ChannelNames=700, 800',
      '700_ChannelSettings=504, 18481, 20443, 0, 255, 0, 0',
      '800_ChannelSettings=504, 15485, 16228, 0, 0, 255, 0',
      'Remarks=PreviewScan',
    ].join('\n')
  );

  // Full scan (multi-tile 160x96 so tiled reassembly is exercised)
  const f700 = makeSyntheticBandImage(160, 96, 56, 8.0, 80.0);
  const f800 = makeSyntheticBandImage(160, 96, 34, 1.1, 12.0);
  zip.file('0001002_01/0001002_01_700.TIF', encodeTiledFloat16Tiff(f700, 160, 96, 128, 128));
  zip.file('0001002_01/0001002_01_800.TIF', encodeTiledFloat16Tiff(f800, 160, 96, 128, 128));
  zip.file(
    '0001002_01/0001002_01_acq.txt',
    [
      'InstrumentModel=Odyssey CLx',
      'InstrumentName=CLX-TEST',
      'AcqResolution=169um',
      'Quality=low',
      'TimeStamp=2026, 9, 20, 9, 59, 34, 327',
      'ChannelNames=700, 800',
      '700_ChannelSettings=504, 19962, 23641, 0, 255, 0, 0',
      '800_ChannelSettings=504, 15534, 16533, 0, 0, 255, 0',
      'Remarks=SYNTH-001-DemoBlot',
    ].join('\n')
  );

  return zip.generateAsync({ type: 'uint8array' });
}
