import * as THREE from 'three';
import { MaterialLibrary } from './textures';
import { Interactable, LightFixture, RectCollider } from './types';

export const TILE_SIZE = 4.0;
export const WALL_HEIGHT = 3.6;
export const MAP_SIZE = 11;

export const HOSPITAL_MAP: string[] = [
  '###########', // 0
  '#...#.#...#', // 1
  '#...#.#...#', // 2
  '#.#.....#.#', // 3
  '#.#.#.#.#.#', // 4
  '#...#.#...#', // 5
  '#.........#', // 6
  '#.#.#.#.#.#', // 7
  '#...#.#...#', // 8
  '#.........#', // 9
  '###########', // 10
];

export function gridToWorld(col: number, row: number): { x: number; z: number } {
  return {
    x: (col - (MAP_SIZE - 1) / 2) * TILE_SIZE,
    z: (row - (MAP_SIZE - 1) / 2) * TILE_SIZE,
  };
}

export function isWallTile(col: number, row: number): boolean {
  if (row < 0 || row >= MAP_SIZE || col < 0 || col >= MAP_SIZE) return true;
  return HOSPITAL_MAP[row][col] === '#';
}

export function getWingName(x: number, z: number): string {
  if (z >= 10) {
    if (x < -8) return 'SW Records';
    if (x > 8) return 'SE Utility';
    return 'South Lobby';
  }
  if (z >= 2) {
    return 'Main Corridor';
  }
  if (z >= -6) {
    if (x < -8) return 'West Patient Ward';
    if (x > 8) return 'East Archive';
    return 'Central Spine';
  }
  if (x < -6) return 'North Morgue';
  if (x > 6) return 'Surgery Theater';
  return 'North Hall';
}

export interface ExitDoorRig {
  leftDoor: THREE.Group;
  rightDoor: THREE.Group;
  socketMats: THREE.MeshStandardMaterial[];
  statusLight: THREE.PointLight;
  openProgress: number;
  unlocked: boolean;
}

export interface BuiltLevel {
  group: THREE.Group;
  colliders: RectCollider[];
  interactables: Interactable[];
  lights: LightFixture[];
  waypoints: THREE.Vector3[];
  dustPoints: THREE.Points;
  exitRig: ExitDoorRig;
  playerSpawn: { x: number; z: number; yaw: number };
  entitySpawn: { x: number; z: number };
  hasLineOfSight: (ax: number, az: number, bx: number, bz: number) => boolean;
  updateDust: (time: number, dt: number) => void;
  dispose: () => void;
}

export function buildHospitalLevel(
  mats: MaterialLibrary,
  isSoftwareGl: boolean
): BuiltLevel {
  const group = new THREE.Group();
  const colliders: RectCollider[] = [];
  const interactables: Interactable[] = [];
  const lights: LightFixture[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const extraMaterials: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    extraMaterials.push(m);
    return m;
  };
  // Zero-cost volumetric additive glow halo sprite (replaces excess PointLights that crash mobile GPUs!)
  const addGlowHalo = (parent: THREE.Object3D, colorHex: number, size: number, opacity: number, y = 0.14) => {
    const sm = trackMat(
      new THREE.SpriteMaterial({
        map: mats.dustTex,
        color: colorHex,
        transparent: true,
        opacity,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    const sp = new THREE.Sprite(sm);
    sp.scale.set(size, size, 1);
    sp.position.set(0, y, 0);
    parent.add(sp);
  };

  // --- FLOOR & CEILING ---
  const totalSpan = MAP_SIZE * TILE_SIZE;
  const floorGeo = trackGeo(new THREE.PlaneGeometry(totalSpan, totalSpan));
  const floor = new THREE.Mesh(floorGeo, mats.floor);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = !isSoftwareGl;
  group.add(floor);

  // Subtle cold morgue floor overlay in NW wing
  const morgueFloorGeo = trackGeo(new THREE.PlaneGeometry(TILE_SIZE * 3, TILE_SIZE * 2));
  const morgueFloor = new THREE.Mesh(morgueFloorGeo, mats.morgueFloor);
  morgueFloor.rotation.x = -Math.PI / 2;
  const morguePos = gridToWorld(2, 1.5);
  morgueFloor.position.set(morguePos.x, 0.015, morguePos.z);
  morgueFloor.receiveShadow = !isSoftwareGl;
  group.add(morgueFloor);

  const ceilGeo = trackGeo(new THREE.PlaneGeometry(totalSpan, totalSpan));
  const ceil = new THREE.Mesh(ceilGeo, mats.ceiling);
  ceil.rotation.x = Math.PI / 2;
  ceil.position.y = WALL_HEIGHT;
  group.add(ceil);

  // --- WALLS (using InstancedMesh for crisp low draw calls!) ---
  const wallBoxGeo = trackGeo(new THREE.BoxGeometry(TILE_SIZE, WALL_HEIGHT, TILE_SIZE));
  const wallPositions: Array<{ x: number; z: number; bloody: boolean }> = [];

  for (let r = 0; r < MAP_SIZE; r++) {
    for (let c = 0; c < MAP_SIZE; c++) {
      if (isWallTile(c, r)) {
        const w = gridToWorld(c, r);
        const bloody = (c === 4 && r <= 2) || (c === 6 && r <= 2) || (c === 4 && r === 7);
        wallPositions.push({ x: w.x, z: w.z, bloody });
        colliders.push({
          minX: w.x - TILE_SIZE / 2,
          maxX: w.x + TILE_SIZE / 2,
          minZ: w.z - TILE_SIZE / 2,
          maxZ: w.z + TILE_SIZE / 2,
        });
      }
    }
  }

  const normalWalls = wallPositions.filter((p) => !p.bloody);
  const bloodyWalls = wallPositions.filter((p) => p.bloody);
  const dummy = new THREE.Object3D();

  const wallInst = new THREE.InstancedMesh(wallBoxGeo, mats.wall, normalWalls.length);
  wallInst.castShadow = !isSoftwareGl;
  wallInst.receiveShadow = !isSoftwareGl;
  normalWalls.forEach((p, idx) => {
    dummy.position.set(p.x, WALL_HEIGHT / 2, p.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    wallInst.setMatrixAt(idx, dummy.matrix);
  });
  wallInst.instanceMatrix.needsUpdate = true;
  wallInst.computeBoundingSphere();
  group.add(wallInst);

  if (bloodyWalls.length > 0) {
    const bInst = new THREE.InstancedMesh(wallBoxGeo, mats.wallBloody, bloodyWalls.length);
    bInst.castShadow = !isSoftwareGl;
    bInst.receiveShadow = !isSoftwareGl;
    bloodyWalls.forEach((p, idx) => {
      dummy.position.set(p.x, WALL_HEIGHT / 2, p.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      bInst.setMatrixAt(idx, dummy.matrix);
    });
    bInst.instanceMatrix.needsUpdate = true;
    bInst.computeBoundingSphere();
    group.add(bInst);
  }

  // --- OVERHEAD RUSTED CEILING PIPES ---
  const pipeGeo = trackGeo(new THREE.CylinderGeometry(0.055, 0.055, totalSpan - 6, 8));
  pipeGeo.rotateX(Math.PI / 2);
  for (const col of [1.2, 4.7, 5.3, 8.8]) {
    const wx = gridToWorld(col, 0).x;
    const pipe = new THREE.Mesh(pipeGeo, mats.rustedMetal);
    pipe.position.set(wx, WALL_HEIGHT - 0.24, 0);
    group.add(pipe);
  }
  const crossPipeGeo = trackGeo(new THREE.CylinderGeometry(0.05, 0.05, totalSpan - 6, 8));
  crossPipeGeo.rotateZ(Math.PI / 2);
  for (const row of [3.1, 6.2, 8.9]) {
    const wz = gridToWorld(0, row).z;
    const pipe = new THREE.Mesh(crossPipeGeo, mats.rustedMetal);
    pipe.position.set(0, WALL_HEIGHT - 0.32, wz);
    group.add(pipe);
  }

  // --- COMPOSITE CEILING FLUORESCENT FIXTURES ---
  const fixtureBodyGeo = trackGeo(new THREE.BoxGeometry(1.5, 0.08, 0.32));
  const tubeGeo = trackGeo(new THREE.CylinderGeometry(0.026, 0.026, 1.38, 8));
  tubeGeo.rotateZ(Math.PI / 2);
  const capGeo = trackGeo(new THREE.BoxGeometry(0.06, 0.1, 0.3));
  const rodGeo = trackGeo(new THREE.CylinderGeometry(0.012, 0.012, 0.24, 6));

  const addFixture = (
    col: number,
    row: number,
    mode: LightFixture['flickerMode'],
    colorHex: number,
    intensity: number,
    withRealLight: boolean,
    rotY = 0
  ) => {
    const p = gridToWorld(col, row);
    const fix = new THREE.Group();
    fix.position.set(p.x, WALL_HEIGHT - 0.18, p.z);
    fix.rotation.y = rotY;

    const housing = new THREE.Mesh(fixtureBodyGeo, mats.darkSteel);
    housing.position.y = 0.05;
    fix.add(housing);

    const capL = new THREE.Mesh(capGeo, mats.rustedMetal);
    capL.position.set(-0.74, 0, 0);
    fix.add(capL);
    const capR = new THREE.Mesh(capGeo, mats.rustedMetal);
    capR.position.set(0.74, 0, 0);
    fix.add(capR);

    for (const rx of [-0.55, 0.55]) {
      const rod = new THREE.Mesh(rodGeo, mats.darkSteel);
      rod.position.set(rx, 0.16, 0);
      fix.add(rod);
    }

    const tubeMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: colorHex,
        emissive: colorHex,
        emissiveIntensity: mode === 'emergency' ? 1.8 : 1.5,
        roughness: 0.2,
      })
    );
    const t1 = new THREE.Mesh(tubeGeo, tubeMat);
    t1.position.set(0, -0.02, -0.06);
    const t2 = new THREE.Mesh(tubeGeo, tubeMat);
    t2.position.set(0, -0.02, 0.06);
    fix.add(t1, t2);
    group.add(fix);

    let pt: THREE.PointLight | null = null;
    if (withRealLight) {
      pt = new THREE.PointLight(colorHex, intensity * 4.4, 18.5, 1.45);
      pt.position.set(p.x, WALL_HEIGHT - 0.55, p.z);
      group.add(pt);
    }

    lights.push({
      light: pt,
      tubeMat,
      baseIntensity: intensity * 4.4,
      flickerPhase: Math.random() * 50,
      flickerMode: mode,
      position: { x: p.x, y: WALL_HEIGHT - 0.55, z: p.z },
    });
  };

  // Carefully capped real lights (4 ceiling PointLights + 1 Exit + 1 Flashlight bounce = 6 total for rock-solid mobile WebGL!)
  addFixture(5, 7, 'buzz', 0xcbd8cf, 3.8, true, Math.PI / 2);
  addFixture(5, 4, 'dying', 0xbecdc4, 4.4, true, Math.PI / 2);
  addFixture(5, 1.5, 'emergency', 0xbb221e, 4.0, true, Math.PI / 2);
  addFixture(2, 1.5, 'buzz', 0x8eaeb8, 3.2, false, 0);
  addFixture(8, 1.5, 'dying', 0xd6d2bd, 3.4, false, 0);
  addFixture(2, 6, 'steady', 0xc4cec7, 2.2, false, 0);
  addFixture(8, 6, 'buzz', 0xbfcabf, 3.0, true, 0);
  addFixture(1.5, 9, 'steady', 0xa6b2ad, 2.0, false, 0);
  addFixture(8.5, 9, 'dying', 0xbb4030, 2.2, false, 0);

  // --- COMPOSITE HOSPITAL BED (8 parts) ---
  const createHospitalBed = (x: number, z: number, rotY: number, overturned = false) => {
    const bed = new THREE.Group();
    const frameGeo = trackGeo(new THREE.BoxGeometry(0.95, 0.08, 2.05));
    const frame = new THREE.Mesh(frameGeo, mats.rustedMetal);
    frame.position.y = 0.52;
    bed.add(frame);

    const legGeo = trackGeo(new THREE.CylinderGeometry(0.03, 0.03, 0.52, 8));
    for (const [lx, lz] of [[-0.44, -0.95], [0.44, -0.95], [-0.44, 0.95], [0.44, 0.95]]) {
      const leg = new THREE.Mesh(legGeo, mats.darkSteel);
      leg.position.set(lx, 0.26, lz);
      bed.add(leg);
    }

    const headGeo = trackGeo(new THREE.BoxGeometry(0.98, 0.55, 0.05));
    const head = new THREE.Mesh(headGeo, mats.rustedMetal);
    head.position.set(0, 0.8, -0.98);
    bed.add(head);

    const footGeo = trackGeo(new THREE.BoxGeometry(0.98, 0.36, 0.05));
    const foot = new THREE.Mesh(footGeo, mats.rustedMetal);
    foot.position.set(0, 0.7, 0.98);
    bed.add(foot);

    const mattressGeo = trackGeo(new THREE.BoxGeometry(0.88, 0.16, 1.9));
    const mattress = new THREE.Mesh(mattressGeo, mats.fabricDirty);
    mattress.position.set(0, 0.64, 0);
    mattress.castShadow = !isSoftwareGl;
    bed.add(mattress);

    const pillowGeo = trackGeo(new THREE.BoxGeometry(0.55, 0.1, 0.32));
    const pillow = new THREE.Mesh(pillowGeo, mats.fabricDirty);
    pillow.position.set(0.04, 0.76, -0.68);
    pillow.rotation.y = 0.18;
    bed.add(pillow);

    bed.position.set(x, overturned ? 0.42 : 0, z);
    bed.rotation.y = rotY;
    if (overturned) {
      bed.rotation.z = 0.95;
    }
    group.add(bed);
  };

  // --- COMPOSITE WHEELCHAIR (9 parts) ---
  const createWheelchair = (x: number, z: number, rotY: number) => {
    const wc = new THREE.Group();
    const wheelGeo = trackGeo(new THREE.TorusGeometry(0.32, 0.025, 8, 20));
    const hubGeo = trackGeo(new THREE.CylinderGeometry(0.04, 0.04, 0.06, 8));
    hubGeo.rotateZ(Math.PI / 2);

    for (const side of [-0.32, 0.32]) {
      const wheel = new THREE.Mesh(wheelGeo, mats.darkSteel);
      wheel.rotation.y = Math.PI / 2;
      wheel.position.set(side, 0.32, -0.05);
      wc.add(wheel);

      const hub = new THREE.Mesh(hubGeo, mats.chrome);
      hub.position.set(side, 0.32, -0.05);
      wc.add(hub);

      const frontWheel = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.1, 0.1, 0.03, 12)),
        mats.darkSteel
      );
      frontWheel.rotation.z = Math.PI / 2;
      frontWheel.position.set(side * 0.85, 0.1, 0.34);
      wc.add(frontWheel);
    }

    const seat = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.54, 0.05, 0.48)), mats.fabricDirty);
    seat.position.set(0, 0.48, 0.06);
    wc.add(seat);

    const back = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.54, 0.56, 0.05)), mats.fabricDirty);
    back.position.set(0, 0.78, -0.18);
    wc.add(back);

    const barGeo = trackGeo(new THREE.CylinderGeometry(0.018, 0.018, 0.55, 6));
    barGeo.rotateX(Math.PI / 2);
    for (const side of [-0.28, 0.28]) {
      const arm = new THREE.Mesh(barGeo, mats.chrome);
      arm.position.set(side, 0.68, 0.05);
      wc.add(arm);
    }

    wc.position.set(x, 0, z);
    wc.rotation.y = rotY;
    group.add(wc);
  };

  // --- COMPOSITE SURGICAL TROLLEY (7 parts) ---
  const createSurgicalTable = (x: number, z: number, rotY: number) => {
    const t = new THREE.Group();
    const top = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.9, 0.08, 2.15)), mats.chrome);
    top.position.y = 0.92;
    top.castShadow = !isSoftwareGl;
    t.add(top);

    const ped = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.18, 0.26, 0.84, 12)), mats.darkSteel);
    ped.position.y = 0.44;
    t.add(ped);

    const base = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.76, 0.08, 1.15)), mats.rustedMetal);
    base.position.y = 0.04;
    t.add(base);

    // Overhead surgical arm lamp
    const arm = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.03, 0.03, 1.5, 8)), mats.chrome);
    arm.position.set(0.6, 1.75, 0);
    t.add(arm);
    const dome = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.12, 0.34, 0.16, 12)), mats.darkSteel);
    dome.position.set(0.18, 2.38, 0);
    dome.rotation.z = 0.35;
    t.add(dome);

    t.position.set(x, 0, z);
    t.rotation.y = rotY;
    group.add(t);
  };

  // --- COMPOSITE METAL SHELVE RACK (Archive) ---
  const createShelfRack = (x: number, z: number, rotY: number) => {
    const s = new THREE.Group();
    const postGeo = trackGeo(new THREE.BoxGeometry(0.06, 2.3, 0.06));
    for (const [px, pz] of [[-0.95, -0.28], [0.95, -0.28], [-0.95, 0.28], [0.95, 0.28]]) {
      const post = new THREE.Mesh(postGeo, mats.rustedMetal);
      post.position.set(px, 1.15, pz);
      s.add(post);
    }
    const plankGeo = trackGeo(new THREE.BoxGeometry(1.96, 0.04, 0.62));
    for (const py of [0.35, 0.95, 1.55, 2.15]) {
      const plank = new THREE.Mesh(plankGeo, mats.darkSteel);
      plank.position.y = py;
      s.add(plank);
    }
    // Scattered archive boxes
    const boxGeo = trackGeo(new THREE.BoxGeometry(0.4, 0.28, 0.38));
    const boxMat = trackMat(new THREE.MeshStandardMaterial({ color: '#4d463c', roughness: 0.92 }));
    for (const [bx, by] of [[-0.55, 1.11], [0.3, 1.11], [-0.2, 1.71], [0.6, 0.51]]) {
      const b = new THREE.Mesh(boxGeo, boxMat);
      b.position.set(bx, by, 0);
      b.rotation.y = (bx + by) * 0.4;
      s.add(b);
    }
    s.position.set(x, 0, z);
    s.rotation.y = rotY;
    group.add(s);
  };

  // --- COMPOSITE HIDING LOCKER (8 parts, vented steel wardrobe) ---
  const createLocker = (id: string, col: number, row: number, offsetX: number, offsetZ: number, facingYaw: number) => {
    const base = gridToWorld(col, row);
    const x = base.x + offsetX;
    const z = base.z + offsetZ;

    const locker = new THREE.Group();
    const body = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.02, 2.24, 0.86)), mats.darkSteel);
    body.position.y = 1.12;
    body.castShadow = !isSoftwareGl;
    locker.add(body);

    const door = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.92, 2.08, 0.05)), mats.rustedMetal);
    door.position.set(0, 1.12, 0.43);
    locker.add(door);

    // Ventilation louver slits
    const slitGeo = trackGeo(new THREE.BoxGeometry(0.58, 0.035, 0.06));
    const slitMat = trackMat(new THREE.MeshStandardMaterial({ color: '#050607', roughness: 0.9 }));
    for (let i = 0; i < 4; i++) {
      const slit = new THREE.Mesh(slitGeo, slitMat);
      slit.position.set(0, 1.56 + i * 0.085, 0.44);
      locker.add(slit);
    }

    const handle = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.05, 0.22, 0.08)), mats.chrome);
    handle.position.set(0.32, 1.14, 0.47);
    locker.add(handle);

    // Subtle tiny green stencil marker dot on top corner so players learn lockers are interactive
    const tagMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#3b4a42', emissive: '#1e3528', emissiveIntensity: 0.55 })
    );
    const tag = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.24, 0.08, 0.04)), tagMat);
    tag.position.set(-0.22, 2.02, 0.46);
    locker.add(tag);

    locker.position.set(x, 0, z);
    locker.rotation.y = facingYaw;
    group.add(locker);

    const forwardX = Math.sin(facingYaw);
    const forwardZ = Math.cos(facingYaw);

    interactables.push({
      id,
      type: 'locker',
      position: { x: x + forwardX * 0.5, y: 1.2, z: z + forwardZ * 0.5 },
      radius: 2.1,
      label: 'Hide in locker',
      used: false,
      mesh: locker,
      insidePos: { x: x + forwardX * 0.08, z: z + forwardZ * 0.08 },
      exitPos: { x: x + forwardX * 1.15, z: z + forwardZ * 1.15 },
      facingYaw,
    });
  };

  // --- COMPOSITE FUSE CELL PEDESTAL (6 parts, glowing amber core) ---
  const createFusePickup = (id: string, col: number, row: number, ox = 0, oz = 0) => {
    const p = gridToWorld(col, row);
    const x = p.x + ox;
    const z = p.z + oz;

    const ped = new THREE.Group();
    const stand = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.55, 1.05, 0.46)), mats.darkSteel);
    stand.position.y = 0.525;
    stand.castShadow = !isSoftwareGl;
    ped.add(stand);

    const cap = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.62, 0.08, 0.52)), mats.rustedMetal);
    cap.position.y = 1.06;
    ped.add(cap);

    // Removable glowing fuse assembly
    const fuseGroup = new THREE.Group();
    fuseGroup.position.set(0, 1.24, 0);

    const endGeo = trackGeo(new THREE.CylinderGeometry(0.085, 0.085, 0.08, 12));
    const leftCap = new THREE.Mesh(endGeo, mats.chrome);
    leftCap.rotation.z = Math.PI / 2;
    leftCap.position.x = -0.15;
    const rightCap = new THREE.Mesh(endGeo, mats.chrome);
    rightCap.rotation.z = Math.PI / 2;
    rightCap.position.x = 0.15;

    const coreMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#ffb54a',
        emissive: '#ff8a1f',
        emissiveIntensity: 2.2,
        roughness: 0.25,
      })
    );
    const core = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.062, 0.062, 0.26, 12)), coreMat);
    core.rotation.z = Math.PI / 2;
    fuseGroup.add(leftCap, rightCap, core);

    // Soft additive amber glow halo so player spots the fuse through fog with zero shader light cost
    addGlowHalo(fuseGroup, 0xff9d3b, 1.75, 0.72, 0.08);

    ped.add(fuseGroup);
    ped.position.set(x, 0, z);
    group.add(ped);

    interactables.push({
      id,
      type: 'fuse',
      position: { x, y: 1.24, z },
      radius: 2.2,
      label: 'Take Fuse Cell',
      used: false,
      mesh: fuseGroup,
    });
  };

  // --- BATTERY PICKUP ---
  const createBattery = (id: string, col: number, row: number, ox = 0, oz = 0) => {
    const p = gridToWorld(col, row);
    const x = p.x + ox;
    const z = p.z + oz;

    const bat = new THREE.Group();
    const cellMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#7cd1a8',
        emissive: '#266d4e',
        emissiveIntensity: 0.9,
        roughness: 0.35,
        metalness: 0.5,
      })
    );
    const body = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.075, 0.075, 0.24, 12)), cellMat);
    body.rotation.z = Math.PI / 2;
    body.position.y = 0.09;
    const tip = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.032, 0.032, 0.05, 8)), mats.chrome);
    tip.rotation.z = Math.PI / 2;
    tip.position.set(0.14, 0.09, 0);
    bat.add(body, tip);

    bat.position.set(x, 0, z);
    group.add(bat);

    interactables.push({
      id,
      type: 'battery',
      position: { x, y: 0.35, z },
      radius: 2.1,
      label: 'Take Battery',
      used: false,
      mesh: bat,
    });
  };

  // --- PLACE PROPS ACROSS WINGS ---
  // Morgue (NW)
  createSurgicalTable(-12, -16, 0.08);
  createSurgicalTable(-12, -12, -0.04);
  // Surgery (NE)
  createSurgicalTable(12, -15, 0.14);
  createWheelchair(16, -12, -0.8);
  // West Patient Ward (first bed is hideable underneath!)
  createHospitalBed(-16.2, -1.5, Math.PI / 2, false);
  interactables.push({
    id: 'bed-1',
    type: 'bed',
    position: { x: -16.2, y: 0.45, z: -0.45 },
    radius: 2.3,
    label: 'Hide under bed',
    used: false,
    insidePos: { x: -16.2, z: -1.5 },
    exitPos: { x: -15.4, z: 0.1 },
    facingYaw: Math.PI, // face south toward ward doorway
  });
  createHospitalBed(-13.2, 2.0, -0.35, true);
  createWheelchair(-11.8, 0.6, 0.9);
  // East Archive
  createShelfRack(13.5, 0.9, 0.04);
  createShelfRack(16.2, 1.4, Math.PI / 2 - 0.1);
  // South Wings & Dramatic Spine Props
  createWheelchair(-1.1, 4.2, 0.6); // eerie wheelchair in main corridor
  createHospitalBed(-14.8, 12.2, 0.15, false);
  interactables.push({
    id: 'bed-2',
    type: 'bed',
    position: { x: -14.8, y: 0.45, z: 13.3 },
    radius: 2.3,
    label: 'Hide under bed',
    used: false,
    insidePos: { x: -14.8, z: 12.2 },
    exitPos: { x: -13.9, z: 13.5 },
    facingYaw: 0, // face north/out into records wing
  });
  createShelfRack(14.5, 12.2, -0.05);

  // Blood decals on floor leading toward Morgue & Surgery
  const decalGeo = trackGeo(new THREE.PlaneGeometry(2.6, 2.6));
  const bloodSpots: Array<[number, number, number]> = [
    [0, -4, 0.2],
    [-8, -14, 1.1],
    [12, -14, -0.4],
    [-14, 0, 2.1],
    [0, 12, 0.8],
    [4, 4, 1.7],
  ];
  for (const [bx, bz, rot] of bloodSpots) {
    const d = new THREE.Mesh(decalGeo, mats.bloodDecal);
    d.rotation.x = -Math.PI / 2;
    d.rotation.z = rot;
    d.position.set(bx, 0.022, bz);
    group.add(d);
  }

  // --- STORY ARTIFACT: MISSING PATIENT FILE (DOSSIER) ---
  const createDossierPickup = (id: string, col: number, row: number, ox = 0, oz = 0) => {
    const p = gridToWorld(col, row);
    const x = p.x + ox;
    const z = p.z + oz;

    const stand = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.68, 0.88, 0.48)), mats.woodDoor);
    stand.position.set(x, 0.44, z);
    stand.castShadow = !isSoftwareGl;
    group.add(stand);

    const fileGroup = new THREE.Group();
    fileGroup.position.set(x, 1.06, z);

    const folderMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#dfd5be',
        emissive: '#94815d',
        emissiveIntensity: 0.72,
        roughness: 0.65,
      })
    );
    const folder = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.42, 0.045, 0.3)), folderMat);
    const page = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.36, 0.055, 0.24)),
      trackMat(new THREE.MeshStandardMaterial({ color: '#f4f0e6', emissive: '#cfc4aa', emissiveIntensity: 0.45 }))
    );
    const redStamp = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.14, 0.062, 0.055)),
      trackMat(new THREE.MeshStandardMaterial({ color: '#c42722', emissive: '#9e1c18', emissiveIntensity: 0.8 }))
    );
    redStamp.position.set(0.06, 0.008, 0.05);
    redStamp.rotation.y = -0.3;

    fileGroup.add(folder, page, redStamp);
    addGlowHalo(fileGroup, 0xffe4ad, 1.4, 0.58, 0.08);
    group.add(fileGroup);

    interactables.push({
      id,
      type: 'dossier',
      position: { x, y: 1.06, z },
      radius: 2.3,
      label: 'Take Patient File',
      used: false,
      activeInLevel: true,
      mesh: fileGroup,
    });
  };

  // --- STORY ARTIFACT: MORGUE KEYCARD ---
  const createKeycardPickup = (id: string, col: number, row: number, ox = 0, oz = 0) => {
    const p = gridToWorld(col, row);
    const x = p.x + ox;
    const z = p.z + oz;

    const cardGroup = new THREE.Group();
    cardGroup.position.set(x, 1.15, z);

    const cardMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#6ec4e8',
        emissive: '#1f88b8',
        emissiveIntensity: 1.55,
        roughness: 0.25,
        metalness: 0.6,
      })
    );
    const card = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.28, 0.18, 0.025)), cardMat);
    const stripe = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.26, 0.04, 0.032)),
      trackMat(new THREE.MeshStandardMaterial({ color: '#0c1f2b', roughness: 0.4 }))
    );
    stripe.position.y = 0.045;
    cardGroup.add(card, stripe);
    addGlowHalo(cardGroup, 0x4fc3f7, 1.45, 0.65, 0.04);
    group.add(cardGroup);

    interactables.push({
      id,
      type: 'keycard',
      position: { x, y: 1.15, z },
      radius: 2.3,
      label: 'Take Morgue Keycard',
      used: false,
      activeInLevel: true,
      mesh: cardGroup,
    });
  };

  // --- STORY ARTIFACT: EVIDENCE TAPE ---
  const createTapePickup = (id: string, col: number, row: number, ox = 0, oz = 0) => {
    const p = gridToWorld(col, row);
    const x = p.x + ox;
    const z = p.z + oz;

    const tapeGroup = new THREE.Group();
    tapeGroup.position.set(x, 1.12, z);

    const bodyMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#2d3338',
        emissive: '#225e66',
        emissiveIntensity: 0.9,
        roughness: 0.42,
        metalness: 0.45,
      })
    );
    const cassette = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.32, 0.2, 0.065)), bodyMat);
    const reelGeo = trackGeo(new THREE.CylinderGeometry(0.045, 0.045, 0.075, 12));
    reelGeo.rotateX(Math.PI / 2);
    const reelL = new THREE.Mesh(reelGeo, mats.chrome);
    reelL.position.set(-0.07, 0.01, 0);
    const reelR = new THREE.Mesh(reelGeo, mats.chrome);
    reelR.position.set(0.07, 0.01, 0);
    const recLed = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.022, 8, 8)),
      trackMat(new THREE.MeshStandardMaterial({ color: '#ff4238', emissive: '#ff2b20', emissiveIntensity: 2.4 }))
    );
    recLed.position.set(0.11, 0.075, 0.036);
    tapeGroup.add(cassette, reelL, reelR, recLed);
    addGlowHalo(tapeGroup, 0x45c8d1, 1.45, 0.62, 0.04);
    group.add(tapeGroup);

    interactables.push({
      id,
      type: 'tape',
      position: { x, y: 1.12, z },
      radius: 2.3,
      label: 'Take Evidence Tape',
      used: false,
      activeInLevel: true,
      mesh: tapeGroup,
    });
  };

  // --- SPINNING GOLD COIN PICKUP (auto-collect on walk near!) ---
  const coinGeo = trackGeo(new THREE.CylinderGeometry(0.2, 0.2, 0.048, 16));
  coinGeo.rotateX(Math.PI / 2);
  const coinMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#ffd15c',
      emissive: '#d6951a',
      emissiveIntensity: 1.15,
      metalness: 0.85,
      roughness: 0.22,
    })
  );
  const createCoin = (id: string, col: number, row: number, ox = 0, oz = 0) => {
    const p = gridToWorld(col, row);
    const x = p.x + ox;
    const z = p.z + oz;

    const coinGroup = new THREE.Group();
    coinGroup.position.set(x, 0.92, z);
    const disc = new THREE.Mesh(coinGeo, coinMat);
    const rim = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.18, 0.018, 6, 16)), coinMat);
    coinGroup.add(disc, rim);
    group.add(coinGroup);

    interactables.push({
      id,
      type: 'coin',
      position: { x, y: 0.92, z },
      radius: 1.75,
      label: 'Collect Coin',
      used: false,
      activeInLevel: true,
      mesh: coinGroup,
    });
  };

  // --- STORY ARTIFACT: ANTIQUE BRASS HOUSE KEY ---
  const createBrassKeyPickup = (id: string, col: number, row: number, ox = 0, oz = 0) => {
    const p = gridToWorld(col, row);
    const x = p.x + ox;
    const z = p.z + oz;

    const keyGroup = new THREE.Group();
    keyGroup.position.set(x, 1.1, z);

    const brassMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#f2c15c',
        emissive: '#c4861f',
        emissiveIntensity: 1.35,
        metalness: 0.88,
        roughness: 0.24,
      })
    );
    const bow = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.11, 0.025, 8, 18)), brassMat);
    bow.position.x = -0.16;
    const shaft = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.024, 0.024, 0.34, 8)), brassMat);
    shaft.rotation.z = Math.PI / 2;
    shaft.position.x = 0.09;
    const tooth1 = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.045, 0.09, 0.024)), brassMat);
    tooth1.position.set(0.19, -0.048, 0);
    const tooth2 = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.042, 0.072, 0.024)), brassMat);
    tooth2.position.set(0.24, -0.04, 0);

    keyGroup.add(bow, shaft, tooth1, tooth2);
    addGlowHalo(keyGroup, 0xffcb5c, 1.5, 0.68, 0.04);
    group.add(keyGroup);

    interactables.push({
      id,
      type: 'key',
      position: { x, y: 1.1, z },
      radius: 2.3,
      label: 'Take Brass House Key',
      used: false,
      activeInLevel: true,
      mesh: keyGroup,
    });
  };

  // --- STORY ARTIFACT: MAYA'S POLAROID PHOTO ---
  const createPhotoPickup = (id: string, col: number, row: number, ox = 0, oz = 0) => {
    const p = gridToWorld(col, row);
    const x = p.x + ox;
    const z = p.z + oz;

    const photoGroup = new THREE.Group();
    photoGroup.position.set(x, 1.08, z);

    const borderMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#f2ece1',
        emissive: '#ffd2a1',
        emissiveIntensity: 0.72,
        roughness: 0.5,
      })
    );
    const frame = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.28, 0.34, 0.022)), borderMat);
    const pictureMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#2e3c45',
        emissive: '#4d6572',
        emissiveIntensity: 0.5,
        roughness: 0.45,
      })
    );
    const pic = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.22, 0.21, 0.026)), pictureMat);
    pic.position.set(0, 0.032, 0);
    // Tiny silhouette & crimson heart mark on Maya's photo
    const heartMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#d93832',
        emissive: '#b5221c',
        emissiveIntensity: 1.4,
      })
    );
    const mark = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.055, 0.055, 0.03)), heartMat);
    mark.position.set(0.06, -0.095, 0);
    mark.rotation.z = Math.PI / 4;

    photoGroup.add(frame, pic, mark);
    addGlowHalo(photoGroup, 0xffdfb0, 1.4, 0.62, 0.04);
    group.add(photoGroup);

    interactables.push({
      id,
      type: 'photo',
      position: { x, y: 1.08, z },
      radius: 2.35,
      label: "Take Maya's Photo",
      used: false,
      activeInLevel: true,
      mesh: photoGroup,
    });
  };

  // --- HOUSE ITEM: FIRST-AID MEDKIT ---
  const createMedkitPickup = (id: string, col: number, row: number, ox = 0, oz = 0) => {
    const p = gridToWorld(col, row);
    const x = p.x + ox;
    const z = p.z + oz;

    const kitGroup = new THREE.Group();
    kitGroup.position.set(x, 0.34, z);

    const boxMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#e8e4dc',
        emissive: '#3e4a44',
        emissiveIntensity: 0.45,
        roughness: 0.4,
      })
    );
    const box = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.42, 0.28, 0.24)), boxMat);
    box.castShadow = !isSoftwareGl;
    const crossMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#e0352e',
        emissive: '#cc241e',
        emissiveIntensity: 1.25,
        roughness: 0.3,
      })
    );
    const crossV = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.06, 0.18, 0.26)), crossMat);
    const crossH = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.18, 0.06, 0.26)), crossMat);
    const handle = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.16, 0.04, 0.04)), mats.darkSteel);
    handle.position.y = 0.16;

    kitGroup.add(box, crossV, crossH, handle);
    addGlowHalo(kitGroup, 0xff6e61, 1.35, 0.56, 0.14);
    group.add(kitGroup);

    interactables.push({
      id,
      type: 'medkit',
      position: { x, y: 0.34, z },
      radius: 2.25,
      label: 'Take First-Aid Kit',
      used: false,
      activeInLevel: true,
      mesh: kitGroup,
    });
  };

  // --- FRIENDLY SURVIVOR CHARACTER (NPC): NURSE ELENA ---
  const createSurvivorNpc = (id: string, col: number, row: number, ox = 0, oz = 0, facingYaw = -2.2) => {
    const p = gridToWorld(col, row);
    const x = p.x + ox;
    const z = p.z + oz;

    const npc = new THREE.Group();
    npc.position.set(x, 0, z);
    npc.rotation.y = facingYaw;

    const scrubMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#2f6a73', roughness: 0.85, metalness: 0.04 })
    );
    const pantMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#234a52', roughness: 0.9 })
    );
    const skinMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#d4a68e', roughness: 0.72 })
    );
    const hairMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#1b1412', roughness: 0.82 })
    );
    const bootMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#1c1d1f', roughness: 0.65 })
    );
    const lanternGlowMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#ffd98f',
        emissive: '#ffaa3b',
        emissiveIntensity: 2.2,
        roughness: 0.2,
      })
    );

    // Legs (seated/crouched survival posture)
    const thighGeo = trackGeo(new THREE.CapsuleGeometry(0.085, 0.34, 6, 8));
    for (const side of [-0.12, 0.12]) {
      const thigh = new THREE.Mesh(thighGeo, pantMat);
      thigh.position.set(side, 0.26, 0.14);
      thigh.rotation.x = Math.PI * 0.42;
      npc.add(thigh);

      const shin = new THREE.Mesh(trackGeo(new THREE.CapsuleGeometry(0.072, 0.32, 6, 8)), pantMat);
      shin.position.set(side, 0.18, 0.34);
      shin.rotation.x = -0.1;
      npc.add(shin);

      const boot = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.11, 0.08, 0.22)), bootMat);
      boot.position.set(side, 0.04, 0.4);
      npc.add(boot);
    }

    // Upper body pivot for gentle breathing animation
    const torsoPivot = new THREE.Group();
    torsoPivot.position.set(0, 0.36, 0);
    const torso = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.18, 0.16, 0.56, 10)), scrubMat);
    torso.position.y = 0.28;
    torso.castShadow = !isSoftwareGl;
    torsoPivot.add(torso);

    // Small nurse cross badge on chest
    const badge = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.08, 0.08, 0.02)),
      trackMat(new THREE.MeshStandardMaterial({ color: '#ece9e1', roughness: 0.4 }))
    );
    badge.position.set(0.07, 0.38, 0.17);
    torsoPivot.add(badge);

    // Left arm resting on knee
    const leftArm = new THREE.Mesh(trackGeo(new THREE.CapsuleGeometry(0.055, 0.36, 6, 8)), skinMat);
    leftArm.position.set(-0.22, 0.24, 0.14);
    leftArm.rotation.set(0.55, 0, -0.22);
    torsoPivot.add(leftArm);

    // Right arm pivot waving slowly to catch player's attention!
    const armPivot = new THREE.Group();
    armPivot.position.set(0.22, 0.46, 0);
    const rUpper = new THREE.Mesh(trackGeo(new THREE.CapsuleGeometry(0.055, 0.26, 6, 8)), scrubMat);
    rUpper.position.set(0.06, 0.08, 0.12);
    rUpper.rotation.set(-0.6, 0, -0.45);
    const rFore = new THREE.Mesh(trackGeo(new THREE.CapsuleGeometry(0.046, 0.24, 6, 8)), skinMat);
    rFore.position.set(0.14, 0.28, 0.18);
    rFore.rotation.set(-0.2, 0, -0.22);
    armPivot.add(rUpper, rFore);
    torsoPivot.add(armPivot);

    // Head pivot looking gently toward corridor
    const headPivot = new THREE.Group();
    headPivot.position.set(0, 0.64, 0.02);
    const head = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.145, 12, 12)), skinMat);
    head.scale.set(0.92, 1.06, 0.96);
    const hair = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.156, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.62)),
      hairMat
    );
    hair.position.set(0, 0.015, -0.02);
    const hairBack = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.24, 0.22, 0.1)), hairMat);
    hairBack.position.set(0, -0.07, -0.1);
    const eyeMat = trackMat(new THREE.MeshBasicMaterial({ color: '#141110' }));
    const eyeL = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.018, 6, 6)), eyeMat);
    eyeL.position.set(-0.046, 0.015, 0.126);
    const eyeR = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.018, 6, 6)), eyeMat);
    eyeR.position.set(0.046, 0.015, 0.126);
    headPivot.add(head, hair, hairBack, eyeL, eyeR);
    torsoPivot.add(headPivot);

    npc.add(torsoPivot);

    // Warm friendly survival lantern beside her so player distinguishes NPC from monster instantly
    const lanternBase = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.09, 0.1, 0.07, 10)), mats.darkSteel);
    lanternBase.position.set(-0.42, 0.035, 0.28);
    const lanternGlass = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.068, 0.068, 0.18, 10)), lanternGlowMat);
    lanternGlass.position.set(-0.42, 0.16, 0.28);
    const lanternTop = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.095, 0.095, 0.04, 10)), mats.darkSteel);
    lanternTop.position.set(-0.42, 0.27, 0.28);
    const lanternHalo = new THREE.Group();
    lanternHalo.position.set(-0.42, 0.18, 0.28);
    addGlowHalo(lanternHalo, 0xffb454, 2.8, 0.78, 0.12);
    npc.add(lanternBase, lanternGlass, lanternTop, lanternHalo);

    npc.userData = { torsoPivot, armPivot, headPivot };
    group.add(npc);

    interactables.push({
      id,
      type: 'npc',
      position: { x, y: 1.0, z },
      radius: 2.8,
      label: 'Talk to Nurse Elena',
      used: false,
      activeInLevel: true,
      mesh: npc,
    });
  };

  // 4 Fuses in 4 corners/wings
  createFusePickup('fuse-1', 1, 5, -0.8, 0.8); // West Ward
  createFusePickup('fuse-2', 1, 1, -0.7, -0.6); // Morgue NW
  createFusePickup('fuse-3', 9, 1, 0.7, -0.6); // Surgery NE
  createFusePickup('fuse-4', 9, 5, 0.8, 0.7); // Archive East

  // 5 Story Evidence Artifacts across the house
  createPhotoPickup('photo-1', 4, 9, -0.4, -0.3); // South Lobby — right beside player to start story!
  createDossierPickup('dossier-1', 2, 8, 0.6, 0.4); // SW Records
  createBrassKeyPickup('key-1', 2, 5, -0.3, -1.2); // West Patient Ward
  createKeycardPickup('keycard-1', 8, 5, -0.2, -0.7); // East Archive
  createTapePickup('tape-1', 7, 1, 0.3, 0.6); // Surgery Theater

  // Friendly trapped survivor character in SE Utility wing!
  createSurvivorNpc('npc-elena', 8, 9, -0.3, -0.4, -2.25);

  // First-Aid Medkit in Main Corridor
  createMedkitPickup('medkit-1', 5, 5, 0.75, 0.3);

  // 10 Gold Coins scattered across walkable corridors & rooms
  createCoin('coin-1', 5, 7, 0.0, 0.0); // Right ahead on the main spine
  createCoin('coin-2', 3, 6, 0.0, 0.0);
  createCoin('coin-3', 7, 6, 0.0, 0.0);
  createCoin('coin-4', 1, 4, 0.0, 0.0);
  createCoin('coin-5', 5, 3, -0.5, 0.0);
  createCoin('coin-6', 9, 4, 0.0, 0.0);
  createCoin('coin-7', 3, 9, 0.0, 0.0);
  createCoin('coin-8', 7, 9, 0.0, 0.0);
  createCoin('coin-9', 3, 1, 0.0, 0.0);
  createCoin('coin-10', 8, 2, 0.0, 0.0);

  // 4 Batteries
  createBattery('bat-1', 3, 5, 0, -0.6);
  createBattery('bat-2', 5, 3, 0.4, 0);
  createBattery('bat-3', 7, 5, -0.4, 0.5);
  createBattery('bat-4', 5, 6, -0.5, 0.4);

  // 4 Hiding Lockers flush against solid walls
  createLocker('locker-1', 3, 2, 1.48, 0.0, -Math.PI / 2); // Morgue east wall
  createLocker('locker-2', 7, 2, -1.48, 0.0, Math.PI / 2); // Surgery west wall
  createLocker('locker-3', 2, 8, 0.0, -1.48, 0); // SW wing
  createLocker('locker-4', 8, 8, 0.0, -1.48, 0); // SE wing

  // --- LOCKED EXIT DOUBLE DOORS + 4 FUSE SOCKETS (South Wall of col 5, row 9) ---
  const exitPos = gridToWorld(5, 9);
  const exitZ = exitPos.z + TILE_SIZE / 2 - 0.16;
  const exitGroup = new THREE.Group();
  exitGroup.position.set(exitPos.x, 0, exitZ);

  const frameSideGeo = trackGeo(new THREE.BoxGeometry(0.18, 2.9, 0.24));
  const frameL = new THREE.Mesh(frameSideGeo, mats.darkSteel);
  frameL.position.set(-1.18, 1.45, 0);
  const frameR = new THREE.Mesh(frameSideGeo, mats.darkSteel);
  frameR.position.set(1.18, 1.45, 0);
  const frameTop = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.56, 0.2, 0.26)), mats.darkSteel);
  frameTop.position.set(0, 2.84, 0);
  exitGroup.add(frameL, frameR, frameTop);

  // Glowing EXIT sign above door
  const signMesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.95, 0.42, 0.12)), mats.exitSign);
  signMesh.position.set(0, 3.16, -0.05);
  exitGroup.add(signMesh);

  // Left & right hinged doors
  const doorGeo = trackGeo(new THREE.BoxGeometry(1.08, 2.74, 0.12));
  const pushBarGeo = trackGeo(new THREE.BoxGeometry(0.84, 0.07, 0.09));
  const leftDoor = new THREE.Group();
  leftDoor.position.set(-1.08, 0, 0);
  const lMesh = new THREE.Mesh(doorGeo, mats.woodDoor);
  lMesh.position.set(0.54, 1.37, 0);
  const lBar = new THREE.Mesh(pushBarGeo, mats.chrome);
  lBar.position.set(0.54, 1.05, -0.09);
  leftDoor.add(lMesh, lBar);

  const rightDoor = new THREE.Group();
  rightDoor.position.set(1.08, 0, 0);
  const rMesh = new THREE.Mesh(doorGeo, mats.woodDoor);
  rMesh.position.set(-0.54, 1.37, 0);
  const rBar = new THREE.Mesh(pushBarGeo, mats.chrome);
  rBar.position.set(-0.54, 1.05, -0.09);
  rightDoor.add(rMesh, rBar);
  exitGroup.add(leftDoor, rightDoor);

  // 4 Fuse Socket Indicator Bulbs on the door frame
  const socketMats: THREE.MeshStandardMaterial[] = [];
  const sockGeo = trackGeo(new THREE.BoxGeometry(0.14, 0.14, 0.08));
  for (let i = 0; i < 4; i++) {
    const sm = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#3a0e0e',
        emissive: '#aa1a14',
        emissiveIntensity: 0.9,
        roughness: 0.3,
      })
    );
    socketMats.push(sm);
    const sMesh = new THREE.Mesh(sockGeo, sm);
    sMesh.position.set(-0.42 + i * 0.28, 2.84, -0.14);
    exitGroup.add(sMesh);
  }

  const exitLight = new THREE.PointLight(0xd92a24, 14.0, 13.0, 1.45);
  exitLight.position.set(0, 2.9, -0.75);
  exitGroup.add(exitLight);

  group.add(exitGroup);

  interactables.push({
    id: 'exit-door',
    type: 'exit',
    position: { x: exitPos.x, y: 1.4, z: exitZ - 0.5 },
    radius: 2.8,
    label: 'Exit Door (Locked)',
    used: false,
    mesh: exitGroup,
  });

  // --- AIRBORNE DUST MOTES (Lit atmosphere in darkness!) ---
  const dustCount = 260;
  const dustPositions = new Float32Array(dustCount * 3);
  const dustSpeeds = new Float32Array(dustCount);
  for (let i = 0; i < dustCount; i++) {
    dustPositions[i * 3] = (Math.random() - 0.5) * (totalSpan - 8);
    dustPositions[i * 3 + 1] = 0.2 + Math.random() * (WALL_HEIGHT - 0.4);
    dustPositions[i * 3 + 2] = (Math.random() - 0.5) * (totalSpan - 8);
    dustSpeeds[i] = 0.08 + Math.random() * 0.16;
  }
  const dustGeo = trackGeo(new THREE.BufferGeometry());
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3));
  const dustMat = trackMat(
    new THREE.PointsMaterial({
      map: mats.dustTex,
      color: 0xd8d5ca,
      size: 0.12,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  const dustPoints = new THREE.Points(dustGeo, dustMat);
  group.add(dustPoints);

  // --- AI PATROL WAYPOINTS (All open walkable intersections) ---
  const waypointGrid: Array<[number, number]> = [
    [5, 6], [3, 6], [1, 6], [1, 4], [1, 2], [3, 2],
    [3, 3], [5, 3], [7, 3], [7, 2], [9, 2], [9, 4],
    [9, 6], [7, 6], [9, 8], [7, 9], [3, 9], [1, 8],
    [5, 2], [5, 4],
  ];
  const waypoints = waypointGrid.map(([c, r]) => {
    const p = gridToWorld(c, r);
    return new THREE.Vector3(p.x, 0, p.z);
  });

  // Fast grid-based DDA line-of-sight check
  const hasLineOfSight = (ax: number, az: number, bx: number, bz: number): boolean => {
    const dist = Math.hypot(bx - ax, bz - az);
    const steps = Math.ceil(dist / 0.45);
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const sx = ax + (bx - ax) * t;
      const sz = az + (bz - az) * t;
      const col = Math.round(sx / TILE_SIZE + (MAP_SIZE - 1) / 2);
      const row = Math.round(sz / TILE_SIZE + (MAP_SIZE - 1) / 2);
      if (isWallTile(col, row)) return false;
    }
    return true;
  };

  const updateDust = (time: number, dt: number) => {
    const attr = dustGeo.getAttribute('position') as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    for (let i = 0; i < dustCount; i++) {
      arr[i * 3 + 1] += Math.sin(time * 0.4 + i) * 0.04 * dt;
      arr[i * 3] += Math.cos(time * 0.25 + i * 1.7) * dustSpeeds[i] * dt;
      if (arr[i * 3 + 1] > WALL_HEIGHT - 0.15) arr[i * 3 + 1] = 0.25;
      if (arr[i * 3 + 1] < 0.15) arr[i * 3 + 1] = WALL_HEIGHT - 0.25;
    }
    attr.needsUpdate = true;
  };

  // Open South Lobby center — wide-open left/right/forward/back room right from frame 1!
  const playerSpawnPos = gridToWorld(5, 8.8);
  const entitySpawnPos = gridToWorld(5, 2.2);

  return {
    group,
    colliders,
    interactables,
    lights,
    waypoints,
    dustPoints,
    exitRig: {
      leftDoor,
      rightDoor,
      socketMats,
      statusLight: exitLight,
      openProgress: 0,
      unlocked: false,
    },
    playerSpawn: { x: playerSpawnPos.x, z: playerSpawnPos.z, yaw: 0 }, // yaw 0 looks along -Z (North down the corridor!)
    entitySpawn: { x: entitySpawnPos.x, z: entitySpawnPos.z },
    hasLineOfSight,
    updateDust,
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      extraMaterials.forEach((m) => m.dispose());
    },
  };
}
