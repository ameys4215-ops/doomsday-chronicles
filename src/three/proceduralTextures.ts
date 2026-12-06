import * as THREE from 'three';

function pseudoNoise(x: number, y: number, seed: number): number {
  const n = Math.sin(x * 12.9898 + y * 78.233 + seed * 37.719) * 43758.5453;
  return n - Math.floor(n);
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
  const size = 256;
  const data = new Uint8Array(size * size * 4);

  const rowStreaks = new Float32Array(size);
  for (let y = 0; y < size; y += 1) {
    rowStreaks[y] = pseudoNoise(0, y, 3) * 0.65 + pseudoNoise(0, Math.floor(y * 0.5), 7) * 0.35;
  }

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const idx = (y * size + x) * 4;
      const streak = rowStreaks[y];
      const grain = pseudoNoise(x * 0.45, y * 1.8, 11);
      const scratch = pseudoNoise(x * 0.14 + y * 0.22, y * 0.05, 19) > 0.992 ? -0.35 : 0;

      // Forged gunmetal steel patina
      const base = Math.max(0.2, Math.min(0.88, 0.46 + (streak - 0.5) * 0.26 + (grain - 0.5) * 0.12 + scratch));
      data[idx] = Math.round(base * 188);
      data[idx + 1] = Math.round(base * 198);
      data[idx + 2] = Math.round(base * 210);
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}
