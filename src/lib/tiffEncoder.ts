/**
 * Pure-TypeScript uncompressed 8-bit RGB TIFF encoder with DPI resolution metadata.
 * Produces clean baseline TIFF files compatible with Affinity, Photoshop, Illustrator, and ImageJ.
 */
export function encodeTiffFromRgba(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  dpi = 300
): Uint8Array {
  const rgbSize = width * height * 3;
  const numTags = 12;
  const headerSize = 8;
  const ifdSize = 2 + numTags * 12 + 4;
  // Extra data block: BitsPerSample (3*2=6 bytes) + XRes rational (8 bytes) + YRes rational (8 bytes)
  const extraOffset = headerSize + ifdSize;
  const bpsOffset = extraOffset;
  const xResOffset = extraOffset + 8; // 2-byte align padding
  const yResOffset = xResOffset + 8;
  const pixelOffset = yResOffset + 8;

  const totalSize = pixelOffset + rgbSize;
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);

  // Header: Little-endian 'II', magic 42, IFD offset = 8
  out[0] = 0x49;
  out[1] = 0x49;
  view.setUint16(2, 42, true);
  view.setUint32(4, headerSize, true);

  let pos = headerSize;
  view.setUint16(pos, numTags, true);
  pos += 2;

  const writeTag = (tag: number, type: number, count: number, value: number) => {
    view.setUint16(pos, tag, true);
    view.setUint16(pos + 2, type, true);
    view.setUint32(pos + 4, count, true);
    if (type === 3 && count === 1) {
      view.setUint16(pos + 8, value, true);
      view.setUint16(pos + 10, 0, true);
    } else {
      view.setUint32(pos + 8, value, true);
    }
    pos += 12;
  };

  // Tags MUST be sorted by ascending tag ID
  writeTag(254, 4, 1, 0); // NewSubfileType
  writeTag(256, 4, 1, width); // ImageWidth
  writeTag(257, 4, 1, height); // ImageLength
  writeTag(258, 3, 3, bpsOffset); // BitsPerSample = (8, 8, 8)
  writeTag(259, 3, 1, 1); // Compression = Uncompressed
  writeTag(262, 3, 1, 2); // PhotometricInterpretation = RGB
  writeTag(273, 4, 1, pixelOffset); // StripOffsets
  writeTag(277, 3, 1, 3); // SamplesPerPixel = 3
  writeTag(278, 4, 1, height); // RowsPerStrip
  writeTag(279, 4, 1, rgbSize); // StripByteCounts
  writeTag(282, 5, 1, xResOffset); // XResolution
  writeTag(283, 5, 1, yResOffset); // YResolution

  // Wait: let's also include ResolutionUnit=2 (inches). Update numTags to 13!
  const out2 = new Uint8Array(totalSize + 12);
  const v2 = new DataView(out2.buffer);
  const numTags2 = 13;
  const extraOffset2 = headerSize + 2 + numTags2 * 12 + 4;
  const bpsOff2 = extraOffset2;
  const xResOff2 = extraOffset2 + 8;
  const yResOff2 = xResOff2 + 8;
  const pixelOff2 = yResOff2 + 8;

  out2[0] = 0x49;
  out2[1] = 0x49;
  v2.setUint16(2, 42, true);
  v2.setUint32(4, headerSize, true);

  let p2 = headerSize;
  v2.setUint16(p2, numTags2, true);
  p2 += 2;
  const w2 = (tag: number, type: number, count: number, value: number) => {
    v2.setUint16(p2, tag, true);
    v2.setUint16(p2 + 2, type, true);
    v2.setUint32(p2 + 4, count, true);
    if (type === 3 && count === 1) {
      v2.setUint16(p2 + 8, value, true);
      v2.setUint16(p2 + 10, 0, true);
    } else {
      v2.setUint32(p2 + 8, value, true);
    }
    p2 += 12;
  };

  w2(254, 4, 1, 0);
  w2(256, 4, 1, width);
  w2(257, 4, 1, height);
  w2(258, 3, 3, bpsOff2);
  w2(259, 3, 1, 1);
  w2(262, 3, 1, 2);
  w2(273, 4, 1, pixelOff2);
  w2(277, 3, 1, 3);
  w2(278, 4, 1, height);
  w2(279, 4, 1, rgbSize);
  w2(282, 5, 1, xResOff2);
  w2(283, 5, 1, yResOff2);
  w2(296, 3, 1, 2); // ResolutionUnit = inches
  v2.setUint32(p2, 0, true); // next IFD = 0

  v2.setUint16(bpsOff2, 8, true);
  v2.setUint16(bpsOff2 + 2, 8, true);
  v2.setUint16(bpsOff2 + 4, 8, true);

  v2.setUint32(xResOff2, Math.round(dpi), true);
  v2.setUint32(xResOff2 + 4, 1, true);
  v2.setUint32(yResOff2, Math.round(dpi), true);
  v2.setUint32(yResOff2 + 4, 1, true);

  // Copy RGB pixels composited over white for any transparent pixels
  let dp = pixelOff2;
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3] / 255;
    out2[dp++] = Math.round(rgba[i] * a + 255 * (1 - a));
    out2[dp++] = Math.round(rgba[i + 1] * a + 255 * (1 - a));
    out2[dp++] = Math.round(rgba[i + 2] * a + 255 * (1 - a));
  }

  return out2;
}
