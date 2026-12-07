import * as THREE from 'three';

function pseudoNoise(x: number, y: number, seed: number): number {
  const n = Math.sin(x * 12.9898 + y * 78.233 + seed * 37.719) * 43758.5453;
  return n - Math.floor(n);
}

function smoothNoise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = pseudoNoise(ix, iy, seed);
  const b = pseudoNoise(ix + 1, iy, seed);
  const c = pseudoNoise(ix, iy + 1, seed);
  const d = pseudoNoise(ix + 1, iy + 1, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

export function createGlowSpriteTexture(): THREE.DataTexture {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  const half = size * 0.5;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = (x - half) / half;
      const dy = (y - half) / half;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const falloff = Math.max(0, 1 - dist);
      const intensity = Math.pow(falloff, 2.5);
      const idx = (y * size + x) * 4;

      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = Math.round(intensity * 255);
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

export function createSmokeWispTexture(): THREE.DataTexture {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  const half = size * 0.5;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = (x - half) / half;
      const dy = (y - half) / half;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const radial = Math.max(0, 1 - dist);
      const wisp =
        0.65 +
        0.22 * Math.sin(dx * 5.2 + dy * 3.8) +
        0.13 * Math.cos(dx * 8.4 - dy * 6.1);
      const alpha = Math.pow(radial, 2.1) * Math.max(0, Math.min(1, wisp));
      const idx = (y * size + x) * 4;

      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = Math.round(alpha * 255);
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

export function createSteelMaskArmorTexture(): THREE.DataTexture {
  const size = 512;
  const data = new Uint8Array(size * size * 4);

  const rowStreaks = new Float32Array(size);
  for (let y = 0; y < size; y += 1) {
    rowStreaks[y] =
      pseudoNoise(0, y, 3) * 0.55 +
      pseudoNoise(0, Math.floor(y * 0.45), 7) * 0.3 +
      pseudoNoise(0, Math.floor(y * 0.12), 13) * 0.15;
  }

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const idx = (y * size + x) * 4;
      const streak = rowStreaks[y];
      const fineBrush = smoothNoise(x * 0.08, y * 1.4, 11);
      const patina =
        smoothNoise(x * 0.025, y * 0.025, 23) * 0.65 +
        smoothNoise(x * 0.06, y * 0.06, 37) * 0.35;

      // Fine hairline diagonal micro-scratches without blocky quantization
      const sLineA =
        Math.abs(((x * 0.42 + y * 0.72) % 97) - 48) < 0.75 &&
        smoothNoise(x * 0.04, y * 0.04, 19) > 0.72;
      const sLineB =
        Math.abs(((x * 0.31 - y * 0.65 + 300) % 131) - 65) < 0.65 &&
        smoothNoise(x * 0.05, y * 0.05, 31) > 0.76;
      const scratchMask = sLineA || sLineB ? 1.0 : 0.0;
      const scratchDelta = sLineA ? 0.14 : sLineB ? -0.1 : 0;

      // R: Smooth brushed gunmetal / aged silver albedo
      const baseAlbedo = Math.max(
        0.14,
        Math.min(
          0.8,
          0.36 + (streak - 0.5) * 0.14 + (fineBrush - 0.5) * 0.08 + (patina - 0.5) * 0.12 + scratchDelta
        )
      );

      // G: Subtle micro-detail & scratch normal channel
      const detail = Math.max(0, Math.min(1, 0.5 + (streak - 0.5) * 0.3 + scratchMask * 0.35));

      // B: Smooth continuous roughness (no square artifacts)
      const roughness = Math.max(
        0.2,
        Math.min(0.68, 0.36 + (patina - 0.5) * 0.18 - scratchMask * 0.12 + (fineBrush - 0.5) * 0.05)
      );

      data[idx] = Math.round(baseAlbedo * 255);
      data[idx + 1] = Math.round(detail * 255);
      data[idx + 2] = Math.round(roughness * 255);
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}
