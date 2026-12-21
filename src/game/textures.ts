import * as THREE from 'three';

// Deterministic pseudo-random helper so textures stay sharp and reproducible
function hash2(x: number, y: number, seed = 1337): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function smoothNoise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi, seed);
  const b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed);
  const d = hash2(xi + 1, yi + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbm(x: number, y: number, seed: number, octaves = 4): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    value += amp * smoothNoise(x * freq, y * freq, seed + i * 97);
    norm += amp;
    amp *= 0.5;
    freq *= 2.02;
  }
  return value / norm;
}

function createCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

// Convert a grayscale height buffer into a tangent-space normal map CanvasTexture
function heightToNormalTexture(
  heights: Float32Array,
  size: number,
  strength: number,
  repeatX = 1,
  repeatY = 1,
  maxAnisotropy = 4
): THREE.CanvasTexture {
  const [canvas, ctx] = createCanvas(size);
  const img = ctx.createImageData(size, size);
  const data = img.data;

  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dx = (heights[y * size + xp] - heights[y * size + xm]) * strength;
      const dy = (heights[yp * size + x] - heights[ym * size + x]) * strength;
      const dz = 1.0;
      const len = Math.hypot(dx, dy, dz);
      const i = (y * size + x) * 4;
      data[i] = ((-dx / len) * 0.5 + 0.5) * 255;
      data[i + 1] = ((-dy / len) * 0.5 + 0.5) * 255;
      data[i + 2] = ((dz / len) * 0.5 + 0.5) * 255;
      data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function finalizeColorTex(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1,
  maxAnisotropy = 4
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function finalizeLinearTex(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1,
  maxAnisotropy = 4
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export interface MaterialLibrary {
  wall: THREE.MeshStandardMaterial;
  wallBloody: THREE.MeshStandardMaterial;
  floor: THREE.MeshStandardMaterial;
  morgueFloor: THREE.MeshStandardMaterial;
  ceiling: THREE.MeshStandardMaterial;
  woodDoor: THREE.MeshStandardMaterial;
  rustedMetal: THREE.MeshStandardMaterial;
  darkSteel: THREE.MeshStandardMaterial;
  chrome: THREE.MeshStandardMaterial;
  fabricDirty: THREE.MeshStandardMaterial;
  skinPale: THREE.MeshStandardMaterial;
  apronBloody: THREE.MeshStandardMaterial;
  exitSign: THREE.MeshBasicMaterial;
  bloodDecal: THREE.MeshStandardMaterial;
  dustTex: THREE.CanvasTexture;
  coneTex: THREE.CanvasTexture;
  dispose: () => void;
}

export function createMaterialLibrary(renderer: THREE.WebGLRenderer): MaterialLibrary {
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const texturesToDispose: THREE.Texture[] = [];
  const materialsToDispose: THREE.Material[] = [];

  const trackTex = <T extends THREE.Texture>(t: T): T => {
    texturesToDispose.push(t);
    return t;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materialsToDispose.push(m);
    return m;
  };

  // --- 1. HOSPITAL PEELING PLASTER + DADO WAINSCOTING WALL ---
  const wallSize = 512;
  const [wallColC, wallColCtx] = createCanvas(wallSize);
  const [wallRoughC, wallRoughCtx] = createCanvas(wallSize);
  const wallColImg = wallColCtx.createImageData(wallSize, wallSize);
  const wallRoughImg = wallRoughCtx.createImageData(wallSize, wallSize);
  const wallHeights = new Float32Array(wallSize * wallSize);

  for (let y = 0; y < wallSize; y++) {
    const ny = y / wallSize; // 0 = top (ceiling), 1 = bottom (floor)
    const isDado = ny > 0.56;
    const isTrim = Math.abs(ny - 0.56) < 0.015;
    const isBase = ny > 0.945;

    for (let x = 0; x < wallSize; x++) {
      const nx = x / wallSize;
      const n1 = fbm(nx * 6, ny * 6, 11, 4);
      const n2 = fbm(nx * 24, ny * 24, 37, 3);
      // Vertical water stain streaks from top & dado seam
      const streak = fbm(nx * 18, ny * 2.4, 71, 3);
      const dripFactor = Math.max(0, 1 - Math.abs(ny - 0.14) * 2.6) * Math.pow(streak, 2.2) * 1.6;
      const seamDrip = isDado ? Math.max(0, 1 - (ny - 0.56) * 4.5) * Math.pow(streak, 2.0) * 1.2 : 0;
      const damp = Math.min(1, dripFactor + seamDrip + (ny > 0.78 ? (ny - 0.78) * 3.0 * n1 : 0));

      // Peeling plaster patches revealing dark concrete beneath
      const peelMask = fbm(nx * 9.5, ny * 9.5, 203, 4);
      const isPeeled = peelMask > 0.66 && ny > 0.18 && ny < 0.91 && !isTrim;

      // Cracks
      const crackN = Math.abs(fbm(nx * 14, ny * 14, 509, 3) - 0.5);
      const crack = crackN < 0.012 ? 1 : 0;

      let r = 0, g = 0, b = 0;
      let rough = 0.88;
      let h = 0.5 + (n2 - 0.5) * 0.18;

      if (isBase) {
        r = 28 + n2 * 12;
        g = 26 + n2 * 12;
        b = 24 + n2 * 11;
        rough = 0.55;
        h = 0.88;
      } else if (isTrim) {
        r = 46 + n2 * 16;
        g = 48 + n2 * 15;
        b = 44 + n2 * 14;
        rough = 0.48;
        h = 0.94;
      } else if (isPeeled) {
        // Exposed grimy concrete
        r = 56 + n1 * 28 + n2 * 16;
        g = 55 + n1 * 26 + n2 * 15;
        b = 50 + n1 * 24 + n2 * 14;
        rough = 0.96;
        h = 0.18 + n2 * 0.12;
      } else if (isDado) {
        // Sickly institutional muted slate-teal painted lower wall
        r = 78 + (n1 - 0.5) * 32 + (n2 - 0.5) * 16;
        g = 98 + (n1 - 0.5) * 34 + (n2 - 0.5) * 16;
        b = 92 + (n1 - 0.5) * 30 + (n2 - 0.5) * 16;
        rough = 0.48 + n1 * 0.22;
        h = 0.56 + (n2 - 0.5) * 0.12;
      } else {
        // Dirty aged yellowish-grey plaster upper wall
        r = 148 + (n1 - 0.5) * 42 + (n2 - 0.5) * 18;
        g = 144 + (n1 - 0.5) * 40 + (n2 - 0.5) * 18;
        b = 132 + (n1 - 0.5) * 36 + (n2 - 0.5) * 16;
        rough = 0.8 + n1 * 0.14;
      }

      // Apply mold & damp streaks
      r *= 1 - damp * 0.62;
      g *= 1 - damp * 0.54;
      b *= 1 - damp * 0.64;
      if (damp > 0.22) {
        rough = Math.max(0.28, rough - damp * 0.48); // wet mold glistens slightly
      }

      if (crack) {
        r *= 0.45;
        g *= 0.45;
        b *= 0.45;
        h = 0.05;
        rough = 0.95;
      }

      const i = (y * wallSize + x) * 4;
      wallColImg.data[i] = Math.max(0, Math.min(255, r));
      wallColImg.data[i + 1] = Math.max(0, Math.min(255, g));
      wallColImg.data[i + 2] = Math.max(0, Math.min(255, b));
      wallColImg.data[i + 3] = 255;

      const rv = Math.max(0, Math.min(255, rough * 255));
      wallRoughImg.data[i] = rv;
      wallRoughImg.data[i + 1] = rv;
      wallRoughImg.data[i + 2] = rv;
      wallRoughImg.data[i + 3] = 255;
      wallHeights[y * wallSize + x] = h;
    }
  }
  wallColCtx.putImageData(wallColImg, 0, 0);
  wallRoughCtx.putImageData(wallRoughImg, 0, 0);

  const wallMap = trackTex(finalizeColorTex(wallColC, 1, 1, maxAniso));
  const wallRoughMap = trackTex(finalizeLinearTex(wallRoughC, 1, 1, maxAniso));
  const wallNormalMap = trackTex(heightToNormalTexture(wallHeights, wallSize, 3.8, 1, 1, maxAniso));

  const wallMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: wallMap,
      roughnessMap: wallRoughMap,
      normalMap: wallNormalMap,
      normalScale: new THREE.Vector2(1.25, 1.25),
      roughness: 1.0,
      metalness: 0.04,
    })
  );

  // Bloody variant for climax / surgical wall sections
  const [wallBloodC, wallBloodCtx] = createCanvas(wallSize);
  wallBloodCtx.drawImage(wallColC, 0, 0);
  for (let s = 0; s < 14; s++) {
    const sx = hash2(s, 1, 901) * wallSize;
    const sy = wallSize * (0.28 + hash2(s, 2, 901) * 0.48);
    const rad = 14 + hash2(s, 3, 901) * 34;
    const grad = wallBloodCtx.createRadialGradient(sx, sy, 2, sx, sy, rad);
    grad.addColorStop(0, 'rgba(62, 6, 6, 0.85)');
    grad.addColorStop(0.6, 'rgba(38, 4, 4, 0.55)');
    grad.addColorStop(1, 'rgba(20, 2, 2, 0)');
    wallBloodCtx.fillStyle = grad;
    wallBloodCtx.fillRect(sx - rad, sy - rad, rad * 2, rad * 2);
    // dripping trails
    const dripLen = 40 + hash2(s, 4, 901) * 140;
    wallBloodCtx.fillStyle = 'rgba(48, 5, 5, 0.55)';
    wallBloodCtx.fillRect(sx - 2, sy, 3 + hash2(s, 5, 901) * 4, dripLen);
  }
  const wallBloodMap = trackTex(finalizeColorTex(wallBloodC, 1, 1, maxAniso));
  const wallBloodyMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: wallBloodMap,
      roughnessMap: wallRoughMap,
      normalMap: wallNormalMap,
      normalScale: new THREE.Vector2(1.3, 1.3),
      roughness: 0.86,
      metalness: 0.05,
    })
  );

  // --- 2. DIRTY WET HOSPITAL LINOLEUM / TILE FLOOR ---
  const floorSize = 512;
  const [floorColC, floorColCtx] = createCanvas(floorSize);
  const [floorRoughC, floorRoughCtx] = createCanvas(floorSize);
  const floorColImg = floorColCtx.createImageData(floorSize, floorSize);
  const floorRoughImg = floorRoughCtx.createImageData(floorSize, floorSize);
  const floorHeights = new Float32Array(floorSize * floorSize);

  const tiles = 4;
  const tilePx = floorSize / tiles;

  for (let y = 0; y < floorSize; y++) {
    const ty = Math.floor(y / tilePx);
    const ly = y % tilePx;
    for (let x = 0; x < floorSize; x++) {
      const tx = Math.floor(x / tilePx);
      const lx = x % tilePx;
      const nx = x / floorSize;
      const ny = y / floorSize;

      const isGrout = lx < 3 || ly < 3 || lx > tilePx - 2 || ly > tilePx - 2;
      const tileSeed = hash2(tx, ty, 333);
      const checker = (tx + ty) % 2 === 0;
      const grime = fbm(nx * 10, ny * 10, 444, 4);
      const fine = fbm(nx * 36, ny * 36, 555, 2);
      // Puddle wet spots! Very low roughness makes flashlight beam glint realistically!
      const puddleNoise = fbm(nx * 4.8, ny * 4.8, 777, 3);
      const isPuddle = puddleNoise > 0.63 && !isGrout;

      let r = 0, g = 0, b = 0;
      let rough = 0.56;
      let h = 0.65 + (fine - 0.5) * 0.08;

      if (isGrout) {
        r = 16;
        g = 17;
        b = 15;
        rough = 0.96;
        h = 0.1;
      } else {
        const baseL = checker ? 98 : 74;
        const tint = (tileSeed - 0.5) * 16;
        r = baseL + tint + (fine - 0.5) * 14;
        g = baseL + 2 + tint + (fine - 0.5) * 14;
        b = baseL - 4 + tint + (fine - 0.5) * 12;

        // Dirt accumulation near grout & grime clouds
        const edgeDist = Math.min(lx, ly, tilePx - lx, tilePx - ly) / tilePx;
        const edgeDirt = Math.max(0, 1 - edgeDist * 6) * 0.45;
        const dirt = Math.min(0.82, edgeDirt + Math.max(0, grime - 0.42) * 1.1);
        r *= 1 - dirt * 0.65;
        g *= 1 - dirt * 0.62;
        b *= 1 - dirt * 0.68;

        rough = 0.42 + dirt * 0.46;
        if (isPuddle) {
          r *= 0.68;
          g *= 0.72;
          b *= 0.74;
          rough = 0.06 + (puddleNoise - 0.63) * 0.18;
          h = 0.72;
        }
      }

      const i = (y * floorSize + x) * 4;
      floorColImg.data[i] = Math.max(0, Math.min(255, r));
      floorColImg.data[i + 1] = Math.max(0, Math.min(255, g));
      floorColImg.data[i + 2] = Math.max(0, Math.min(255, b));
      floorColImg.data[i + 3] = 255;

      const rv = Math.max(0, Math.min(255, rough * 255));
      floorRoughImg.data[i] = rv;
      floorRoughImg.data[i + 1] = rv;
      floorRoughImg.data[i + 2] = rv;
      floorRoughImg.data[i + 3] = 255;
      floorHeights[y * floorSize + x] = h;
    }
  }
  floorColCtx.putImageData(floorColImg, 0, 0);
  floorRoughCtx.putImageData(floorRoughImg, 0, 0);

  const floorMap = trackTex(finalizeColorTex(floorColC, 12, 12, maxAniso));
  const floorRoughMap = trackTex(finalizeLinearTex(floorRoughC, 12, 12, maxAniso));
  const floorNormalMap = trackTex(heightToNormalTexture(floorHeights, floorSize, 4.2, 12, 12, maxAniso));

  const floorMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: floorMap,
      roughnessMap: floorRoughMap,
      normalMap: floorNormalMap,
      normalScale: new THREE.Vector2(1.0, 1.0),
      roughness: 1.0,
      metalness: 0.12,
    })
  );

  // Cold ceramic morgue floor
  const morgueFloorMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: floorMap,
      roughnessMap: floorRoughMap,
      normalMap: floorNormalMap,
      color: new THREE.Color('#9ab0b8'),
      normalScale: new THREE.Vector2(1.2, 1.2),
      roughness: 0.72,
      metalness: 0.2,
    })
  );

  // --- 3. ACOUSTIC CEILING TILES ---
  const ceilSize = 256;
  const [ceilColC, ceilColCtx] = createCanvas(ceilSize);
  const ceilHeights = new Float32Array(ceilSize * ceilSize);
  const ceilImg = ceilColCtx.createImageData(ceilSize, ceilSize);
  const cTile = ceilSize / 2;
  for (let y = 0; y < ceilSize; y++) {
    const ly = y % cTile;
    for (let x = 0; x < ceilSize; x++) {
      const lx = x % cTile;
      const isFrame = lx < 4 || ly < 4 || lx > cTile - 3 || ly > cTile - 3;
      const n = fbm(x / 60, y / 60, 811, 3);
      const stain = Math.max(0, fbm(x / 90, y / 90, 919, 3) - 0.45) * 1.6;
      let r = 68 + n * 24;
      let g = 66 + n * 22;
      let b = 60 + n * 20;
      let h = 0.5 + (hash2(x, y, 5) - 0.5) * 0.25;
      if (isFrame) {
        r = 34;
        g = 36;
        b = 34;
        h = 0.9;
      } else {
        r *= 1 - stain * 0.58;
        g *= 1 - stain * 0.62;
        b *= 1 - stain * 0.7;
      }
      const i = (y * ceilSize + x) * 4;
      ceilImg.data[i] = Math.max(0, Math.min(255, r));
      ceilImg.data[i + 1] = Math.max(0, Math.min(255, g));
      ceilImg.data[i + 2] = Math.max(0, Math.min(255, b));
      ceilImg.data[i + 3] = 255;
      ceilHeights[y * ceilSize + x] = h;
    }
  }
  ceilColCtx.putImageData(ceilImg, 0, 0);
  const ceilMap = trackTex(finalizeColorTex(ceilColC, 16, 16, maxAniso));
  const ceilNormalMap = trackTex(heightToNormalTexture(ceilHeights, ceilSize, 2.5, 16, 16, maxAniso));
  const ceilingMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: ceilMap,
      normalMap: ceilNormalMap,
      roughness: 0.92,
      metalness: 0.04,
    })
  );

  // --- 4. AGED CHIPPED WOOD DOOR ---
  const [woodC, woodCtx] = createCanvas(256);
  const woodImg = woodCtx.createImageData(256, 256);
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      const grain = fbm(x * 0.09, y * 0.015, 612, 4);
      const grime = fbm(x * 0.03, y * 0.03, 622, 3);
      const r = 64 + grain * 34 - grime * 22;
      const g = 45 + grain * 24 - grime * 16;
      const b = 33 + grain * 18 - grime * 14;
      const i = (y * 256 + x) * 4;
      woodImg.data[i] = Math.max(0, Math.min(255, r));
      woodImg.data[i + 1] = Math.max(0, Math.min(255, g));
      woodImg.data[i + 2] = Math.max(0, Math.min(255, b));
      woodImg.data[i + 3] = 255;
    }
  }
  woodCtx.putImageData(woodImg, 0, 0);
  const woodMap = trackTex(finalizeColorTex(woodC, 1, 1, maxAniso));
  const woodDoorMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: woodMap,
      roughness: 0.72,
      metalness: 0.08,
    })
  );

  // --- 5. RUSTED METAL ---
  const [rustC, rustCtx] = createCanvas(256);
  const rustImg = rustCtx.createImageData(256, 256);
  const rustHeights = new Float32Array(256 * 256);
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      const n = fbm(x * 0.04, y * 0.04, 707, 4);
      const streak = fbm(x * 0.08, y * 0.012, 717, 3);
      const isRust = n + streak * 0.4 > 0.72;
      let r = 68 + n * 24;
      let g = 72 + n * 22;
      let b = 74 + n * 22;
      if (isRust) {
        r = 86 + n * 34;
        g = 42 + n * 18;
        b = 24 + n * 12;
      }
      const i = (y * 256 + x) * 4;
      rustImg.data[i] = r;
      rustImg.data[i + 1] = g;
      rustImg.data[i + 2] = b;
      rustImg.data[i + 3] = 255;
      rustHeights[y * 256 + x] = isRust ? 0.35 + n * 0.25 : 0.72;
    }
  }
  rustCtx.putImageData(rustImg, 0, 0);
  const rustMap = trackTex(finalizeColorTex(rustC, 1, 1, maxAniso));
  const rustNormal = trackTex(heightToNormalTexture(rustHeights, 256, 3.0, 1, 1, maxAniso));

  const rustedMetalMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: rustMap,
      normalMap: rustNormal,
      roughness: 0.68,
      metalness: 0.62,
    })
  );

  const darkSteelMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: rustMap,
      color: new THREE.Color('#4a5054'),
      normalMap: rustNormal,
      roughness: 0.42,
      metalness: 0.82,
    })
  );

  const chromeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#a4acb0'),
      roughness: 0.24,
      metalness: 0.92,
    })
  );

  // --- 6. STAINED MATTRESS / SHEET FABRIC ---
  const [fabC, fabCtx] = createCanvas(256);
  const fabImg = fabCtx.createImageData(256, 256);
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      const weave = (Math.sin(x * 1.4) + Math.sin(y * 1.4)) * 4;
      const stain = fbm(x * 0.028, y * 0.028, 303, 4);
      const r = 128 - stain * 54 + weave;
      const g = 122 - stain * 58 + weave;
      const b = 108 - stain * 64 + weave;
      const i = (y * 256 + x) * 4;
      fabImg.data[i] = Math.max(0, Math.min(255, r));
      fabImg.data[i + 1] = Math.max(0, Math.min(255, g));
      fabImg.data[i + 2] = Math.max(0, Math.min(255, b));
      fabImg.data[i + 3] = 255;
    }
  }
  fabCtx.putImageData(fabImg, 0, 0);
  const fabMap = trackTex(finalizeColorTex(fabC, 1, 1, maxAniso));
  const fabricDirtyMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: fabMap,
      roughness: 0.96,
      metalness: 0.0,
    })
  );

  // --- 7. MONSTER SKIN & BLOODY SURGICAL APRON ---
  const [skinC, skinCtx] = createCanvas(256);
  const skinImg = skinCtx.createImageData(256, 256);
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      const n = fbm(x * 0.05, y * 0.05, 666, 4);
      const vein = Math.abs(fbm(x * 0.11, y * 0.11, 777, 3) - 0.5) < 0.022 ? 1 : 0;
      let r = 138 + (n - 0.5) * 42;
      let g = 132 + (n - 0.5) * 44;
      let b = 122 + (n - 0.5) * 42;
      if (vein) {
        r -= 38;
        g -= 44;
        b -= 32;
      }
      const i = (y * 256 + x) * 4;
      skinImg.data[i] = Math.max(0, Math.min(255, r));
      skinImg.data[i + 1] = Math.max(0, Math.min(255, g));
      skinImg.data[i + 2] = Math.max(0, Math.min(255, b));
      skinImg.data[i + 3] = 255;
    }
  }
  skinCtx.putImageData(skinImg, 0, 0);
  const skinMap = trackTex(finalizeColorTex(skinC, 1, 1, maxAniso));
  const skinPaleMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: skinMap,
      roughness: 0.58,
      metalness: 0.06,
    })
  );

  const [apronC, apronCtx] = createCanvas(256);
  apronCtx.drawImage(fabC, 0, 0);
  apronCtx.fillStyle = 'rgba(28, 32, 34, 0.52)';
  apronCtx.fillRect(0, 0, 256, 256);
  for (let b = 0; b < 16; b++) {
    const bx = hash2(b, 1, 666) * 256;
    const by = hash2(b, 2, 666) * 256;
    const br = 12 + hash2(b, 3, 666) * 34;
    const g = apronCtx.createRadialGradient(bx, by, 2, bx, by, br);
    g.addColorStop(0, 'rgba(72, 6, 6, 0.92)');
    g.addColorStop(1, 'rgba(30, 2, 2, 0)');
    apronCtx.fillStyle = g;
    apronCtx.fillRect(bx - br, by - br, br * 2, br * 2);
  }
  const apronMap = trackTex(finalizeColorTex(apronC, 1, 1, maxAniso));
  const apronBloodyMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: apronMap,
      roughness: 0.78,
      metalness: 0.04,
      side: THREE.DoubleSide,
    })
  );

  // --- 8. EXIT SIGN ---
  const [exitC, exitCtx] = createCanvas(256);
  exitCtx.fillStyle = '#240505';
  exitCtx.fillRect(0, 0, 256, 256);
  exitCtx.strokeStyle = '#ff3838';
  exitCtx.lineWidth = 10;
  exitCtx.strokeRect(12, 68, 232, 120);
  exitCtx.fillStyle = '#ff4848';
  exitCtx.font = 'bold 84px sans-serif';
  exitCtx.textAlign = 'center';
  exitCtx.textBaseline = 'middle';
  exitCtx.fillText('EXIT', 128, 130);
  const exitMap = trackTex(finalizeColorTex(exitC, 1, 1, maxAniso));
  const exitSignMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: exitMap,
      color: new THREE.Color(1.4, 0.45, 0.45),
    })
  );

  // --- 9. BLOOD FLOOR DECAL ---
  const [bloodC, bloodCtx] = createCanvas(256);
  bloodCtx.clearRect(0, 0, 256, 256);
  for (let i = 0; i < 10; i++) {
    const x = 128 + (hash2(i, 1, 888) - 0.5) * 110;
    const y = 128 + (hash2(i, 2, 888) - 0.5) * 110;
    const rad = 20 + hash2(i, 3, 888) * 58;
    const g = bloodCtx.createRadialGradient(x, y, 4, x, y, rad);
    g.addColorStop(0, 'rgba(68, 6, 6, 0.92)');
    g.addColorStop(0.55, 'rgba(42, 4, 4, 0.65)');
    g.addColorStop(1, 'rgba(20, 2, 2, 0)');
    bloodCtx.fillStyle = g;
    bloodCtx.fillRect(0, 0, 256, 256);
  }
  const bloodMap = trackTex(finalizeColorTex(bloodC, 1, 1, maxAniso));
  const bloodDecalMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: bloodMap,
      transparent: true,
      roughness: 0.22,
      metalness: 0.12,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );

  // --- 10. AIRBORNE DUST MOTE SPRITE ---
  const [dustC, dustCtx] = createCanvas(64);
  const dg = dustCtx.createRadialGradient(32, 32, 0, 32, 32, 30);
  dg.addColorStop(0, 'rgba(255, 248, 232, 0.85)');
  dg.addColorStop(0.45, 'rgba(210, 215, 200, 0.28)');
  dg.addColorStop(1, 'rgba(0, 0, 0, 0)');
  dustCtx.fillStyle = dg;
  dustCtx.fillRect(0, 0, 64, 64);
  const dustTex = trackTex(new THREE.CanvasTexture(dustC));

  // --- 11. VOLUMETRIC FLASHLIGHT CONE ALPHA ---
  const [coneC, coneCtx] = createCanvas(128);
  const cg = coneCtx.createLinearGradient(0, 0, 0, 128);
  cg.addColorStop(0, 'rgba(255, 244, 218, 0.42)');
  cg.addColorStop(0.4, 'rgba(232, 236, 224, 0.14)');
  cg.addColorStop(1, 'rgba(200, 210, 220, 0)');
  coneCtx.fillStyle = cg;
  coneCtx.fillRect(0, 0, 128, 128);
  const coneTex = trackTex(new THREE.CanvasTexture(coneC));

  return {
    wall: wallMat,
    wallBloody: wallBloodyMat,
    floor: floorMat,
    morgueFloor: morgueFloorMat,
    ceiling: ceilingMat,
    woodDoor: woodDoorMat,
    rustedMetal: rustedMetalMat,
    darkSteel: darkSteelMat,
    chrome: chromeMat,
    fabricDirty: fabricDirtyMat,
    skinPale: skinPaleMat,
    apronBloody: apronBloodyMat,
    exitSign: exitSignMat,
    bloodDecal: bloodDecalMat,
    dustTex,
    coneTex,
    dispose: () => {
      texturesToDispose.forEach((t) => t.dispose());
      materialsToDispose.forEach((m) => m.dispose());
    },
  };
}
