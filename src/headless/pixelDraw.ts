export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export type RgbaColor = [number, number, number, number];

export function createRgbaImage(
  width: number,
  height: number,
  fill: RgbaColor = [255, 255, 255, 255]
): RgbaImage {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const data = new Uint8ClampedArray(w * h * 4);
  const [r, g, b, a] = fill;
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = a;
  }
  return { width: w, height: h, data };
}

export function blendPixel(img: RgbaImage, x: number, y: number, color: RgbaColor): void {
  const ix = Math.round(x);
  const iy = Math.round(y);
  if (ix < 0 || ix >= img.width || iy < 0 || iy >= img.height) return;
  const o = (iy * img.width + ix) * 4;
  const sa = color[3] / 255;
  if (sa <= 0) return;
  if (sa >= 1) {
    img.data[o] = color[0];
    img.data[o + 1] = color[1];
    img.data[o + 2] = color[2];
    img.data[o + 3] = 255;
    return;
  }
  const da = img.data[o + 3] / 255;
  const outA = sa + da * (1 - sa);
  if (outA <= 0) return;
  img.data[o] = Math.round((color[0] * sa + img.data[o] * da * (1 - sa)) / outA);
  img.data[o + 1] = Math.round((color[1] * sa + img.data[o + 1] * da * (1 - sa)) / outA);
  img.data[o + 2] = Math.round((color[2] * sa + img.data[o + 2] * da * (1 - sa)) / outA);
  img.data[o + 3] = Math.round(outA * 255);
}

export function fillRect(
  img: RgbaImage,
  x: number,
  y: number,
  w: number,
  h: number,
  color: RgbaColor
): void {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(img.width, Math.ceil(x + w));
  const y1 = Math.min(img.height, Math.ceil(y + h));
  if (x1 <= x0 || y1 <= y0) return;
  if (color[3] === 255) {
    for (let py = y0; py < y1; py++) {
      let o = (py * img.width + x0) * 4;
      for (let px = x0; px < x1; px++) {
        img.data[o] = color[0];
        img.data[o + 1] = color[1];
        img.data[o + 2] = color[2];
        img.data[o + 3] = 255;
        o += 4;
      }
    }
    return;
  }
  for (let py = y0; py < y1; py++) {
    for (let px = x0; px < x1; px++) {
      blendPixel(img, px, py, color);
    }
  }
}

export function drawLine(
  img: RgbaImage,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: RgbaColor,
  thickness = 1
): void {
  let ix0 = Math.round(x0);
  let iy0 = Math.round(y0);
  const ix1 = Math.round(x1);
  const iy1 = Math.round(y1);
  const dx = Math.abs(ix1 - ix0);
  const dy = -Math.abs(iy1 - iy0);
  const sx = ix0 < ix1 ? 1 : -1;
  const sy = iy0 < iy1 ? 1 : -1;
  let err = dx + dy;
  const t = Math.max(1, Math.round(thickness));
  const half = Math.floor((t - 1) / 2);

  while (true) {
    if (t === 1) {
      blendPixel(img, ix0, iy0, color);
    } else {
      for (let oy = -half; oy < t - half; oy++) {
        for (let ox = -half; ox < t - half; ox++) {
          blendPixel(img, ix0 + ox, iy0 + oy, color);
        }
      }
    }
    if (ix0 === ix1 && iy0 === iy1) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      ix0 += sx;
    }
    if (e2 <= dx) {
      err += dx;
      iy0 += sy;
    }
  }
}

export function drawRectOutline(
  img: RgbaImage,
  x: number,
  y: number,
  w: number,
  h: number,
  color: RgbaColor,
  thickness = 1
): void {
  const t = Math.max(1, Math.round(thickness));
  const rx = Math.round(x);
  const ry = Math.round(y);
  const rw = Math.max(1, Math.round(w));
  const rh = Math.max(1, Math.round(h));
  fillRect(img, rx, ry, rw, t, color);
  fillRect(img, rx, ry + rh - t, rw, t, color);
  fillRect(img, rx, ry, t, rh, color);
  fillRect(img, rx + rw - t, ry, t, rh, color);
}

export function drawDashedRect(
  img: RgbaImage,
  x: number,
  y: number,
  w: number,
  h: number,
  color: RgbaColor,
  dash = 6,
  gap = 4,
  thickness = 1
): void {
  const t = Math.max(1, Math.round(thickness));
  const period = Math.max(2, dash + gap);
  const rx = Math.round(x);
  const ry = Math.round(y);
  const rw = Math.max(1, Math.round(w));
  const rh = Math.max(1, Math.round(h));

  for (let i = 0; i < rw; i++) {
    if (i % period < dash) {
      fillRect(img, rx + i, ry, 1, t, color);
      fillRect(img, rx + i, ry + rh - t, 1, t, color);
    }
  }
  for (let j = 0; j < rh; j++) {
    if (j % period < dash) {
      fillRect(img, rx, ry + j, t, 1, color);
      fillRect(img, rx + rw - t, ry + j, t, 1, color);
    }
  }
}

export function drawDashedLine(
  img: RgbaImage,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: RgbaColor,
  dash = 6,
  gap = 4,
  thickness = 1
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  if (len < 1e-4) return;
  const step = Math.max(2, dash + gap);
  const ux = dx / len;
  const uy = dy / len;
  for (let d = 0; d < len; d += step) {
    const end = Math.min(len, d + dash);
    drawLine(img, x0 + ux * d, y0 + uy * d, x0 + ux * end, y0 + uy * end, color, thickness);
  }
}

export function drawDashedPolygon(
  img: RgbaImage,
  points: { x: number; y: number }[],
  color: RgbaColor,
  dash = 6,
  gap = 4,
  thickness = 1
): void {
  if (points.length < 2) return;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    drawDashedLine(img, a.x, a.y, b.x, b.y, color, dash, gap, thickness);
  }
}

export function blitImage(
  dst: RgbaImage,
  src: RgbaImage,
  dx: number,
  dy: number,
  srcClip?: { x: number; y: number; width: number; height: number }
): void {
  const sx0 = srcClip ? Math.max(0, Math.floor(srcClip.x)) : 0;
  const sy0 = srcClip ? Math.max(0, Math.floor(srcClip.y)) : 0;
  const sx1 = srcClip
    ? Math.min(src.width, Math.ceil(srcClip.x + srcClip.width))
    : src.width;
  const sy1 = srcClip
    ? Math.min(src.height, Math.ceil(srcClip.y + srcClip.height))
    : src.height;

  const baseDx = Math.round(dx);
  const baseDy = Math.round(dy);

  for (let sy = sy0; sy < sy1; sy++) {
    const ty = baseDy + (sy - sy0);
    if (ty < 0 || ty >= dst.height) continue;
    for (let sx = sx0; sx < sx1; sx++) {
      const tx = baseDx + (sx - sx0);
      if (tx < 0 || tx >= dst.width) continue;
      const so = (sy * src.width + sx) * 4;
      const a = src.data[so + 3];
      if (a === 0) continue;
      const doff = (ty * dst.width + tx) * 4;
      if (a === 255) {
        dst.data[doff] = src.data[so];
        dst.data[doff + 1] = src.data[so + 1];
        dst.data[doff + 2] = src.data[so + 2];
        dst.data[doff + 3] = 255;
      } else {
        blendPixel(dst, tx, ty, [
          src.data[so],
          src.data[so + 1],
          src.data[so + 2],
          a,
        ]);
      }
    }
  }
}

/**
 * Progressive 0.5x box-halving + bilinear resize for clean, alias-free resampling.
 */
export function downsampleRgba(src: RgbaImage, targetW: number, targetH: number): RgbaImage {
  const tw = Math.max(1, Math.round(targetW));
  const th = Math.max(1, Math.round(targetH));
  if (tw === src.width && th === src.height) {
    return src;
  }

  let cur = src;
  while (cur.width > tw * 2 || cur.height > th * 2) {
    const nw = cur.width > tw * 2 ? Math.max(tw, Math.floor(cur.width / 2)) : cur.width;
    const nh = cur.height > th * 2 ? Math.max(th, Math.floor(cur.height / 2)) : cur.height;
    const next = new Uint8ClampedArray(nw * nh * 4);
    const sxRatio = cur.width / nw;
    const syRatio = cur.height / nh;

    for (let y = 0; y < nh; y++) {
      const y0 = Math.floor(y * syRatio);
      const y1 = Math.min(cur.height, Math.max(y0 + 1, Math.floor((y + 1) * syRatio)));
      for (let x = 0; x < nw; x++) {
        const x0 = Math.floor(x * sxRatio);
        const x1 = Math.min(cur.width, Math.max(x0 + 1, Math.floor((x + 1) * sxRatio)));
        let r = 0;
        let g = 0;
        let b = 0;
        let a = 0;
        let cnt = 0;
        for (let py = y0; py < y1; py++) {
          for (let px = x0; px < x1; px++) {
            const o = (py * cur.width + px) * 4;
            r += cur.data[o];
            g += cur.data[o + 1];
            b += cur.data[o + 2];
            a += cur.data[o + 3];
            cnt++;
          }
        }
        const doff = (y * nw + x) * 4;
        next[doff] = Math.round(r / cnt);
        next[doff + 1] = Math.round(g / cnt);
        next[doff + 2] = Math.round(b / cnt);
        next[doff + 3] = Math.round(a / cnt);
      }
    }
    cur = { width: nw, height: nh, data: next };
  }

  // Final bilinear resize
  const out = new Uint8ClampedArray(tw * th * 4);
  const xScale = cur.width / tw;
  const yScale = cur.height / th;
  for (let y = 0; y < th; y++) {
    const sy = Math.max(0, Math.min(cur.height - 1, (y + 0.5) * yScale - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(cur.height - 1, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < tw; x++) {
      const sx = Math.max(0, Math.min(cur.width - 1, (x + 0.5) * xScale - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(cur.width - 1, x0 + 1);
      const fx = sx - x0;

      const o00 = (y0 * cur.width + x0) * 4;
      const o10 = (y0 * cur.width + x1) * 4;
      const o01 = (y1 * cur.width + x0) * 4;
      const o11 = (y1 * cur.width + x1) * 4;
      const doff = (y * tw + x) * 4;

      for (let c = 0; c < 4; c++) {
        const top = cur.data[o00 + c] + (cur.data[o10 + c] - cur.data[o00 + c]) * fx;
        const bot = cur.data[o01 + c] + (cur.data[o11 + c] - cur.data[o01 + c]) * fx;
        out[doff + c] = Math.round(top + (bot - top) * fy);
      }
    }
  }
  return { width: tw, height: th, data: out };
}

// Compact 5x7 uppercase/symbol bitmap font (each row is a 5-bit mask).
const FONT_5X7: Record<string, number[]> = {
  ' ': [0, 0, 0, 0, 0, 0, 0],
  '0': [14, 17, 19, 21, 25, 17, 14],
  '1': [4, 12, 4, 4, 4, 4, 14],
  '2': [14, 17, 1, 6, 8, 16, 31],
  '3': [30, 1, 1, 14, 1, 1, 30],
  '4': [2, 6, 10, 18, 31, 2, 2],
  '5': [31, 16, 30, 1, 1, 17, 14],
  '6': [6, 8, 16, 30, 17, 17, 14],
  '7': [31, 1, 2, 4, 8, 8, 8],
  '8': [14, 17, 17, 14, 17, 17, 14],
  '9': [14, 17, 17, 15, 1, 2, 12],
  'A': [14, 17, 17, 31, 17, 17, 17],
  'B': [30, 17, 17, 30, 17, 17, 30],
  'C': [14, 17, 16, 16, 16, 17, 14],
  'D': [28, 18, 17, 17, 17, 18, 28],
  'E': [31, 16, 16, 30, 16, 16, 31],
  'F': [31, 16, 16, 30, 16, 16, 16],
  'G': [14, 17, 16, 23, 17, 17, 15],
  'H': [17, 17, 17, 31, 17, 17, 17],
  'I': [14, 4, 4, 4, 4, 4, 14],
  'J': [7, 2, 2, 2, 2, 18, 12],
  'K': [17, 18, 20, 24, 20, 18, 17],
  'L': [16, 16, 16, 16, 16, 16, 31],
  'M': [17, 27, 21, 21, 17, 17, 17],
  'N': [17, 25, 21, 19, 17, 17, 17],
  'O': [14, 17, 17, 17, 17, 17, 14],
  'P': [30, 17, 17, 30, 16, 16, 16],
  'Q': [14, 17, 17, 17, 21, 18, 13],
  'R': [30, 17, 17, 30, 20, 18, 17],
  'S': [15, 16, 16, 14, 1, 1, 30],
  'T': [31, 4, 4, 4, 4, 4, 4],
  'U': [17, 17, 17, 17, 17, 17, 14],
  'V': [17, 17, 17, 17, 17, 10, 4],
  'W': [17, 17, 17, 21, 21, 27, 17],
  'X': [17, 17, 10, 4, 10, 17, 17],
  'Y': [17, 17, 10, 4, 4, 4, 4],
  'Z': [31, 1, 2, 4, 8, 16, 31],
  '-': [0, 0, 0, 31, 0, 0, 0],
  '_': [0, 0, 0, 0, 0, 0, 31],
  '.': [0, 0, 0, 0, 0, 12, 12],
  ',': [0, 0, 0, 0, 4, 4, 8],
  ':': [0, 12, 12, 0, 12, 12, 0],
  '/': [1, 2, 2, 4, 8, 8, 16],
  '(': [2, 4, 8, 8, 8, 4, 2],
  ')': [8, 4, 2, 2, 2, 4, 8],
  '+': [0, 4, 4, 31, 4, 4, 0],
  '%': [24, 25, 2, 4, 8, 19, 3],
  '°': [12, 18, 18, 12, 0, 0, 0],
  '=': [0, 0, 31, 0, 31, 0, 0],
  '#': [10, 10, 31, 10, 31, 10, 10],
  '?': [14, 17, 1, 2, 4, 0, 4],
  '!': [4, 4, 4, 4, 4, 0, 4],
  '[': [14, 8, 8, 8, 8, 8, 14],
  ']': [14, 2, 2, 2, 2, 2, 14],
  'a': [0, 0, 14, 1, 15, 17, 15],
  'b': [16, 16, 30, 17, 17, 17, 30],
  'c': [0, 0, 14, 16, 16, 17, 14],
  'd': [1, 1, 15, 17, 17, 17, 15],
  'e': [0, 0, 14, 17, 31, 16, 14],
  'f': [6, 9, 8, 28, 8, 8, 8],
  'g': [0, 15, 17, 17, 15, 1, 14],
  'h': [16, 16, 30, 17, 17, 17, 17],
  'i': [4, 0, 12, 4, 4, 4, 14],
  'j': [2, 0, 6, 2, 2, 18, 12],
  'k': [16, 16, 18, 20, 24, 20, 18],
  'l': [12, 4, 4, 4, 4, 4, 14],
  'm': [0, 0, 26, 21, 21, 17, 17],
  'n': [0, 0, 30, 17, 17, 17, 17],
  'o': [0, 0, 14, 17, 17, 17, 14],
  'p': [0, 0, 30, 17, 30, 16, 16],
  'q': [0, 0, 15, 17, 15, 1, 1],
  'r': [0, 0, 22, 25, 16, 16, 16],
  's': [0, 0, 15, 16, 14, 1, 30],
  't': [8, 8, 28, 8, 8, 9, 6],
  'u': [0, 0, 17, 17, 17, 19, 13],
  'v': [0, 0, 17, 17, 17, 10, 4],
  'w': [0, 0, 17, 17, 21, 21, 10],
  'x': [0, 0, 17, 10, 4, 10, 17],
  'y': [0, 0, 17, 17, 15, 1, 14],
  'z': [0, 0, 31, 2, 4, 8, 31],
};

function mapChar(ch: string): number[] {
  if (FONT_5X7[ch]) return FONT_5X7[ch];
  if (ch === 'μ' || ch === 'µ') return FONT_5X7['u'];
  if (ch === 'β') return FONT_5X7['B'];
  if (ch === 'α') return FONT_5X7['a'];
  if (ch === '–' || ch === '—') return FONT_5X7['-'];
  const upper = ch.toUpperCase();
  if (FONT_5X7[upper]) return FONT_5X7[upper];
  return FONT_5X7['?'];
}

export function measureBitmapText(text: string, scale = 1): { width: number; height: number } {
  const s = Math.max(1, Math.round(scale));
  if (!text.length) return { width: 0, height: 7 * s };
  return {
    width: (text.length * 6 - 1) * s,
    height: 7 * s,
  };
}

export function drawBitmapText(
  img: RgbaImage,
  text: string,
  x: number,
  y: number,
  color: RgbaColor,
  scale = 1,
  bgColor?: RgbaColor
): void {
  const s = Math.max(1, Math.round(scale));
  const rx = Math.round(x);
  const ry = Math.round(y);
  if (bgColor && text.length > 0) {
    const dim = measureBitmapText(text, s);
    fillRect(img, rx - s, ry - s, dim.width + 2 * s, dim.height + 2 * s, bgColor);
  }
  let cx = rx;
  for (const ch of text) {
    const glyph = mapChar(ch);
    for (let row = 0; row < 7; row++) {
      const bits = glyph[row];
      for (let col = 0; col < 5; col++) {
        if ((bits >> (4 - col)) & 1) {
          fillRect(img, cx + col * s, ry + row * s, s, s, color);
        }
      }
    }
    cx += 6 * s;
  }
}
