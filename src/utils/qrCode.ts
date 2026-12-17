/**
 * Lightweight, 100% client-side QR Code matrix generator (Byte mode, ECC Level L, Versions 1-6).
 * Produces a boolean[][] matrix ready to render into SVG or Canvas.
 */

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    EXP[i] = EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return EXP[LOG[a] + LOG[b]];
}

function rsGeneratorPoly(ecCount: number): Uint8Array {
  let poly: number[] = [1];
  for (let i = 0; i < ecCount; i++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], EXP[i]);
    }
    poly = next;
  }
  return new Uint8Array(poly);
}

function rsRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount);
  const res = new Uint8Array(data.length + ecCount);
  res.set(data);
  for (let i = 0; i < data.length; i++) {
    const factor = res[i];
    if (factor === 0) continue;
    for (let j = 0; j < gen.length; j++) {
      res[i + j] ^= gfMul(gen[j], factor);
    }
  }
  return res.slice(data.length);
}

// Version 1..6 (ECC-L): [version, dataCodewords, ecCodewordsPerBlock, alignmentCenter]
const VERSION_SPECS: Array<[number, number, number, number | null]> = [
  [1, 19, 7, null],
  [2, 34, 10, 18],
  [3, 55, 15, 22],
  [4, 80, 20, 26],
  [5, 108, 26, 30],
  [6, 136, 18, 34], // Version 6 uses 2 blocks of 68 data + 18 EC each
];

export function generateQrMatrix(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text.slice(0, 130));
  let spec = VERSION_SPECS[VERSION_SPECS.length - 1];
  for (const s of VERSION_SPECS) {
    if (bytes.length + 3 <= s[1]) {
      spec = s;
      break;
    }
  }

  const [version, totalDataBytes, ecPerBlock, alignPos] = spec;
  const size = 17 + version * 4;

  // Encode Byte mode bitstream
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >> i) & 1);
    }
  };

  pushBits(0b0100, 4); // Byte mode indicator
  pushBits(Math.min(bytes.length, totalDataBytes - 2), 8);
  for (let i = 0; i < Math.min(bytes.length, totalDataBytes - 2); i++) {
    pushBits(bytes[i], 8);
  }
  pushBits(0, 4); // Terminator
  while (bits.length % 8 !== 0) bits.push(0);

  const dataBytes = new Uint8Array(totalDataBytes);
  for (let i = 0; i < bits.length / 8 && i < totalDataBytes; i++) {
    let b = 0;
    for (let k = 0; k < 8; k++) b = (b << 1) | bits[i * 8 + k];
    dataBytes[i] = b;
  }
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  for (let i = Math.floor(bits.length / 8); i < totalDataBytes; i++) {
    dataBytes[i] = padBytes[padIdx % 2];
    padIdx++;
  }

  // Interleave blocks (V1-5: 1 block, V6: 2 blocks)
  const blocks = version === 6 ? 2 : 1;
  const blockSize = totalDataBytes / blocks;
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  for (let b = 0; b < blocks; b++) {
    const slice = dataBytes.slice(b * blockSize, (b + 1) * blockSize);
    dataBlocks.push(slice);
    ecBlocks.push(rsRemainder(slice, ecPerBlock));
  }

  const finalCodewords: number[] = [];
  for (let i = 0; i < blockSize; i++) {
    for (let b = 0; b < blocks; b++) finalCodewords.push(dataBlocks[b][i]);
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (let b = 0; b < blocks; b++) finalCodewords.push(ecBlocks[b][i]);
  }

  // Build QR module grid
  const modules: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));
  const reserved: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));

  const setModule = (r: number, c: number, val: boolean, lock = true) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    modules[r][c] = val;
    if (lock) reserved[r][c] = true;
  };

  const drawFinder = (r0: number, c0: number) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = r0 + r;
        const cc = c0 + c;
        if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
        const inBorder = r === 0 || r === 6 || c === 0 || c === 6;
        const inCenter = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        const isSep = r === -1 || r === 7 || c === -1 || c === 7;
        setModule(rr, cc, !isSep && (inBorder || inCenter));
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setModule(6, i, i % 2 === 0);
    setModule(i, 6, i % 2 === 0);
  }

  // Alignment pattern (V2..6)
  if (alignPos !== null) {
    for (let r = -2; r <= 2; r++) {
      for (let c = -2; c <= 2; c++) {
        const on = Math.abs(r) === 2 || Math.abs(c) === 2 || (r === 0 && c === 0);
        setModule(alignPos + r, alignPos + c, on);
      }
    }
  }

  // Dark module & reserve format info strips
  setModule(size - 8, 8, true);
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      reserved[8][i] = true;
      reserved[i][8] = true;
    }
  }
  for (let i = 0; i < 8; i++) {
    reserved[8][size - 1 - i] = true;
    reserved[size - 1 - i][8] = true;
  }

  // Place data bits in zig-zag with Mask 0 ((r + c) % 2 === 0)
  const bitStream: number[] = [];
  for (const cw of finalCodewords) {
    for (let b = 7; b >= 0; b--) bitStream.push((cw >> b) & 1);
  }

  let bitIdx = 0;
  let up = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let i = 0; i < size; i++) {
      const r = up ? size - 1 - i : i;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (reserved[r][c]) continue;
        const bit = bitIdx < bitStream.length ? bitStream[bitIdx++] : 0;
        const masked = (r + c) % 2 === 0 ? bit ^ 1 : bit;
        modules[r][c] = masked === 1;
      }
    }
    up = !up;
  }

  // Format info for ECC-L (01) + Mask 0 (000) -> 15-bit BCH: 0b111011111000100
  const fmtBits = 0b111011111000100;
  for (let i = 0; i < 15; i++) {
    const bit = ((fmtBits >> (14 - i)) & 1) === 1;
    if (i < 6) modules[i][8] = bit;
    else if (i < 8) modules[i + 1][8] = bit;
    else modules[size - 15 + i][8] = bit;

    if (i < 8) modules[8][size - 1 - i] = bit;
    else if (i < 9) modules[8][7] = bit;
    else modules[8][14 - i] = bit;
  }

  return modules;
}
