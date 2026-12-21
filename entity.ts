import * as THREE from 'three';
import { MaterialLibrary } from './textures';
import { BuiltLevel, isWallTile, MAP_SIZE, TILE_SIZE } from './level';

export type EntityState = 'PATROL' | 'STALK' | 'INVESTIGATE' | 'CHASE' | 'SEARCH';

export interface EntityUpdateResult {
  distance: number;
  panic: number;
  caught: boolean;
  stepTriggered: boolean;
  spottedJustNow: boolean;
  pan: number;
  dangerAngle: number | null;
}

export class TheOrderly {
  public readonly group = new THREE.Group();
  public state: EntityState = 'PATROL';
  public position = new THREE.Vector3();
  private headGroup = new THREE.Group();
  private leftArm = new THREE.Group();
  private rightArm = new THREE.Group();
  private leftLeg = new THREE.Group();
  private rightLeg = new THREE.Group();
  private torsoGroup = new THREE.Group();
  private geometries: THREE.BufferGeometry[] = [];
  private localMaterials: THREE.Material[] = [];

  private targetWaypoint = new THREE.Vector3();
  private investigatePos = new THREE.Vector3();
  private lastKnownPlayer = new THREE.Vector3();
  private stateTimer = 0;
  private stepAccum = 0;
  private walkPhase = 0;
  private stuckTimer = 0;
  private prevPos = new THREE.Vector3();
  private yaw = 0;
  private eyeMat: THREE.MeshStandardMaterial;

  constructor(mats: MaterialLibrary, isSoftwareGl: boolean) {
    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      this.geometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      this.localMaterials.push(m);
      return m;
    };

    // Uncanny 2.38m gaunt articulated horror humanoid ("THE ORDERLY")
    const coatMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#202426',
        roughness: 0.9,
        metalness: 0.04,
      })
    );
    const darkHairMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#0c0b0a', roughness: 0.95 })
    );
    const socketMat = trackMat(
      new THREE.MeshStandardMaterial({ color: '#040303', roughness: 0.98 })
    );
    this.eyeMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        emissive: '#e8d8b0',
        emissiveIntensity: 0.95,
        roughness: 0.08,
        metalness: 0.5,
      })
    );

    // Legs (pivoted at hip y=1.08)
    const thighGeo = trackGeo(new THREE.CylinderGeometry(0.09, 0.068, 0.58, 10));
    const shinGeo = trackGeo(new THREE.CylinderGeometry(0.068, 0.052, 0.56, 10));
    const bootGeo = trackGeo(new THREE.BoxGeometry(0.14, 0.1, 0.28));

    const buildLeg = (target: THREE.Group, x: number) => {
      target.position.set(x, 1.08, 0);
      const th = new THREE.Mesh(thighGeo, coatMat);
      th.position.y = -0.28;
      const sh = new THREE.Mesh(shinGeo, coatMat);
      sh.position.y = -0.78;
      const bt = new THREE.Mesh(bootGeo, darkHairMat);
      bt.position.set(0, -1.03, 0.07);
      target.add(th, sh, bt);
      target.castShadow = !isSoftwareGl;
      this.group.add(target);
    };
    buildLeg(this.leftLeg, -0.15);
    buildLeg(this.rightLeg, 0.15);

    // Hunched elongated torso
    this.torsoGroup.position.set(0, 1.12, 0);
    const chest = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.24, 0.18, 0.86, 12)),
      mats.apronBloody
    );
    chest.position.y = 0.42;
    chest.scale.set(1.18, 1.0, 0.72);
    chest.castShadow = !isSoftwareGl;
    this.torsoGroup.add(chest);

    // Blood-stained lower apron skirt
    const apron = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.21, 0.29, 0.72, 10, 1, true)),
      mats.apronBloody
    );
    apron.position.set(0, -0.14, 0.02);
    apron.scale.set(1.06, 1.0, 0.82);
    this.torsoGroup.add(apron);

    // Protruding gaunt hunched shoulder ridge
    const hump = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.22, 12, 10)),
      coatMat
    );
    hump.position.set(0, 0.78, -0.1);
    hump.scale.set(1.25, 0.65, 0.85);
    this.torsoGroup.add(hump);

    // Gaunt elongated head tilted unnaturally
    this.headGroup.position.set(0, 0.92, 0.12);
    const neck = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.068, 0.088, 0.2, 10)),
      mats.skinPale
    );
    neck.position.set(0, 0.05, -0.02);
    this.headGroup.add(neck);

    const skull = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.165, 16, 14)),
      mats.skinPale
    );
    skull.scale.set(0.84, 1.18, 0.96);
    skull.position.set(0, 0.24, 0.02);
    skull.castShadow = !isSoftwareGl;
    this.headGroup.add(skull);

    // Jaw / sunken screaming mouth cavity
    const mouth = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.088, 0.11, 0.06)),
      socketMat
    );
    mouth.position.set(0, 0.11, 0.13);
    this.headGroup.add(mouth);

    // Deep hollow eye sockets + tiny wet retinal pinpoint glints
    const eyeSocketGeo = trackGeo(new THREE.SphereGeometry(0.036, 10, 10));
    const glintGeo = trackGeo(new THREE.SphereGeometry(0.011, 8, 8));
    for (const ex of [-0.054, 0.054]) {
      const sock = new THREE.Mesh(eyeSocketGeo, socketMat);
      sock.position.set(ex, 0.27, 0.135);
      this.headGroup.add(sock);
      const glint = new THREE.Mesh(glintGeo, this.eyeMat);
      glint.position.set(ex, 0.27, 0.162);
      this.headGroup.add(glint);
    }

    // Scraggly dark hair cap / surgical cap remnants
    const hair = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.16, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.52)),
      darkHairMat
    );
    hair.scale.set(0.88, 1.05, 0.98);
    hair.position.set(0, 0.27, -0.01);
    this.headGroup.add(hair);

    this.torsoGroup.add(this.headGroup);

    // Abnormally long arms with gnarled clawed fingers
    const upperArmGeo = trackGeo(new THREE.CylinderGeometry(0.056, 0.044, 0.54, 8));
    const foreArmGeo = trackGeo(new THREE.CylinderGeometry(0.042, 0.032, 0.56, 8));
    const clawGeo = trackGeo(new THREE.ConeGeometry(0.014, 0.18, 5));

    const buildArm = (target: THREE.Group, side: number) => {
      target.position.set(side * 0.31, 0.78, 0.02);
      const ua = new THREE.Mesh(upperArmGeo, coatMat);
      ua.position.y = -0.26;
      const fa = new THREE.Mesh(foreArmGeo, mats.skinPale);
      fa.position.set(0, -0.74, 0.06);
      fa.rotation.x = -0.22;
      target.add(ua, fa);
      for (let f = -1; f <= 1; f++) {
        const claw = new THREE.Mesh(clawGeo, mats.skinPale);
        claw.position.set(f * 0.026, -1.04, 0.13);
        claw.rotation.x = Math.PI + 0.18;
        target.add(claw);
      }
      this.torsoGroup.add(target);
    };
    buildArm(this.leftArm, -1);
    buildArm(this.rightArm, 1);

    this.group.add(this.torsoGroup);
  }

  public reset(x: number, z: number, initialWaypoint?: THREE.Vector3): void {
    this.position.set(x, 0, z);
    this.prevPos.copy(this.position);
    this.group.position.copy(this.position);
    this.state = 'PATROL';
    this.stateTimer = 0;
    this.stuckTimer = 0;
    this.stepAccum = 0;
    this.yaw = Math.PI; // face south toward player spawn at start
    if (initialWaypoint) {
      this.targetWaypoint.copy(initialWaypoint);
    } else {
      this.targetWaypoint.set(x, 0, z + 8);
    }
  }

  public notifyNoise(x: number, z: number): void {
    if (this.state === 'CHASE') return;
    const dist = Math.hypot(x - this.position.x, z - this.position.z);
    if (dist < 18) {
      this.investigatePos.set(x, 0, z);
      this.state = 'INVESTIGATE';
      this.stateTimer = 7.5;
    }
  }

  public poseForJumpscare(camPos: THREE.Vector3, camForward: THREE.Vector3, time: number): void {
    // Snap face centimeters from the player lens with violent jitter
    this.position.set(
      camPos.x + camForward.x * 0.62,
      camPos.y - 2.08 + Math.sin(time * 48) * 0.04,
      camPos.z + camForward.z * 0.62
    );
    this.group.position.copy(this.position);
    this.group.lookAt(camPos.x, this.position.y, camPos.z);
    this.headGroup.rotation.set(
      0.08 + Math.sin(time * 62) * 0.09,
      Math.cos(time * 54) * 0.14,
      Math.sin(time * 38) * 0.28
    );
    this.leftArm.rotation.set(-1.35 + Math.sin(time * 42) * 0.2, 0.25, 0.12);
    this.rightArm.rotation.set(-1.4 + Math.cos(time * 46) * 0.2, -0.25, -0.12);
    this.eyeMat.emissiveIntensity = 3.2;
  }

  private pickWaypoint(level: BuiltLevel, playerX: number, playerZ: number, biasNearPlayer: boolean): void {
    const candidates = level.waypoints;
    if (biasNearPlayer) {
      // Pick a waypoint within medium range of player to keep eerie tension up
      const sorted = [...candidates].sort((a, b) => {
        const da = Math.abs(Math.hypot(a.x - playerX, a.z - playerZ) - 11);
        const db = Math.abs(Math.hypot(b.x - playerX, b.z - playerZ) - 11);
        return da - db;
      });
      const pick = sorted[Math.floor(Math.random() * Math.min(4, sorted.length))];
      this.targetWaypoint.copy(pick);
      return;
    }
    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    this.targetWaypoint.copy(pick);
  }

  private canStepTo(nx: number, nz: number): boolean {
    const r = 0.42;
    for (const [ox, oz] of [[-r, -r], [r, -r], [-r, r], [r, r]]) {
      const col = Math.round((nx + ox) / TILE_SIZE + (MAP_SIZE - 1) / 2);
      const row = Math.round((nz + oz) / TILE_SIZE + (MAP_SIZE - 1) / 2);
      if (isWallTile(col, row)) return false;
    }
    return true;
  }

  public update(
    dt: number,
    time: number,
    level: BuiltLevel,
    playerX: number,
    playerZ: number,
    playerCamForwardX: number,
    playerCamForwardZ: number,
    playerHidden: boolean,
    flashlightOn: boolean,
    crouching: boolean,
    fusesCollected: number,
    speedScale = 1.0,
    visionScale = 1.0,
    canKill = true,
    playerGaspAlert = false
  ): EntityUpdateResult {
    const dx = playerX - this.position.x;
    const dz = playerZ - this.position.z;
    const dist = Math.hypot(dx, dz);

    // Stereo panning relative to camera right vector
    const rightX = -playerCamForwardZ;
    const rightZ = playerCamForwardX;
    const toEntX = dist > 0.01 ? -dx / dist : 0;
    const toEntZ = dist > 0.01 ? -dz / dist : 0;
    const pan = toEntX * rightX + toEntZ * rightZ;
    const fwdDot = toEntX * playerCamForwardX + toEntZ * playerCamForwardZ;
    const dangerAngle = dist < 14 ? Math.atan2(pan, fwdDot) : null;

    // Tension escalation as player collects more fuses
    const rageScale = (1 + fusesCollected * 0.1) * speedScale;
    const visionRange = (flashlightOn ? 18.5 : crouching ? 7.5 : 12.5) * visionScale;
    const los =
      !playerHidden &&
      dist < visionRange &&
      level.hasLineOfSight(this.position.x, this.position.z, playerX, playerZ);

    let spottedJustNow = false;
    let exposedByGasp = false;

    // Hearing the player gasp loudly while hiding right next to the Orderly!
    if (playerHidden && playerGaspAlert && dist < 8.5) {
      this.investigatePos.set(playerX, 0, playerZ);
      this.lastKnownPlayer.set(playerX, 0, playerZ);
      this.state = 'SEARCH';
      this.stateTimer = 6.2;
      if (canKill && dist < 2.6) {
        exposedByGasp = true;
      }
    }

    // --- STATE TRANSITIONS ---
    if (los) {
      if (this.state !== 'CHASE') {
        spottedJustNow = true;
      }
      this.state = 'CHASE';
      this.lastKnownPlayer.set(playerX, 0, playerZ);
      this.stateTimer = 5.5;
    } else if (this.state === 'CHASE') {
      this.stateTimer -= dt;
      if (this.stateTimer <= 0 || playerHidden) {
        this.state = 'SEARCH';
        this.stateTimer = 5.0;
      }
    } else if (this.state === 'INVESTIGATE' || this.state === 'SEARCH') {
      this.stateTimer -= dt;
      if (this.stateTimer <= 0) {
        this.state = 'PATROL';
        this.pickWaypoint(level, playerX, playerZ, Math.random() < 0.55);
      }
    }

    // Determine target point & movement speed
    let goalX = this.targetWaypoint.x;
    let goalZ = this.targetWaypoint.z;
    let speed = 2.15 * rageScale;

    if (this.state === 'CHASE') {
      goalX = los ? playerX : this.lastKnownPlayer.x;
      goalZ = los ? playerZ : this.lastKnownPlayer.z;
      speed = 3.65 * rageScale;
    } else if (this.state === 'INVESTIGATE') {
      goalX = this.investigatePos.x;
      goalZ = this.investigatePos.z;
      speed = 2.85 * rageScale;
    } else if (this.state === 'SEARCH') {
      goalX = this.lastKnownPlayer.x;
      goalZ = this.lastKnownPlayer.z;
      speed = 1.65;
    }

    const gdx = goalX - this.position.x;
    const gdz = goalZ - this.position.z;
    const gDist = Math.hypot(gdx, gdz);

    let moving = gDist > 0.65;
    if (moving) {
      const dirX = gdx / gDist;
      const dirZ = gdz / gDist;
      const step = speed * dt;
      const nx = this.position.x + dirX * step;
      const nz = this.position.z + dirZ * step;

      if (this.canStepTo(nx, this.position.z)) this.position.x = nx;
      if (this.canStepTo(this.position.x, nz)) this.position.z = nz;

      // Wall-slide avoidance if stuck behind corner
      const moved = Math.hypot(this.position.x - this.prevPos.x, this.position.z - this.prevPos.z);
      if (moved < step * 0.25) {
        this.stuckTimer += dt;
        // Try perpendicular escape nudge
        const sideSign = Math.sin(time * 0.7) > 0 ? 1 : -1;
        const altX = this.position.x - dirZ * step * sideSign;
        const altZ = this.position.z + dirX * step * sideSign;
        if (this.canStepTo(altX, altZ)) {
          this.position.x = altX;
          this.position.z = altZ;
        }
        if (this.stuckTimer > 1.2) {
          this.stuckTimer = 0;
          this.pickWaypoint(level, playerX, playerZ, false);
          if (this.state === 'INVESTIGATE' || this.state === 'SEARCH') {
            this.state = 'PATROL';
          }
        }
      } else {
        this.stuckTimer = 0;
      }

      const desiredYaw = Math.atan2(dirX, dirZ);
      let diff = desiredYaw - this.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.yaw += diff * Math.min(1, dt * (this.state === 'CHASE' ? 10 : 5));
    } else if (this.state === 'PATROL') {
      this.pickWaypoint(level, playerX, playerZ, Math.random() < 0.6);
    }

    this.prevPos.copy(this.position);
    this.group.position.copy(this.position);
    this.group.rotation.y = this.yaw;

    // --- UNCANNY LIMPING & TWITCH KINEMATICS ---
    let stepTriggered = false;
    const cadence = this.state === 'CHASE' ? 8.8 : 4.2;
    if (moving) {
      this.walkPhase += dt * cadence;
      this.stepAccum += dt * cadence;
      if (this.stepAccum >= Math.PI) {
        this.stepAccum -= Math.PI;
        stepTriggered = true;
      }
    }

    const limp = Math.sin(this.walkPhase);
    const twitch = Math.sin(time * 23) * (Math.sin(time * 3.1) > 0.85 ? 0.16 : 0.015);
    this.leftLeg.rotation.x = limp * (this.state === 'CHASE' ? 0.55 : 0.36);
    this.rightLeg.rotation.x = -limp * (this.state === 'CHASE' ? 0.38 : 0.24);
    this.torsoGroup.position.y = 1.12 + Math.abs(limp) * 0.055;
    this.torsoGroup.rotation.x = this.state === 'CHASE' ? 0.28 : 0.14;
    this.torsoGroup.rotation.z = limp * 0.065;

    this.headGroup.rotation.set(
      this.state === 'CHASE' ? -0.18 : 0.08,
      twitch + (this.state === 'SEARCH' ? Math.sin(time * 1.4) * 0.7 : 0),
      0.22 + twitch * 1.2
    );

    if (this.state === 'CHASE') {
      // Reaching clawed arms forward
      this.leftArm.rotation.x = -1.15 + Math.sin(this.walkPhase) * 0.22;
      this.rightArm.rotation.x = -1.25 - Math.sin(this.walkPhase) * 0.22;
      this.eyeMat.emissiveIntensity = 1.8;
    } else {
      this.leftArm.rotation.x = -limp * 0.28 + 0.12;
      this.rightArm.rotation.x = limp * 0.28 + 0.12;
      this.eyeMat.emissiveIntensity = 0.85;
    }

    const caught = canKill && (( !playerHidden && dist < 1.38 && los ) || exposedByGasp);
    const proxPanic = Math.max(0, 1 - dist / 15.5);
    const panic = Math.min(
      1,
      this.state === 'CHASE' ? Math.max(0.68, proxPanic) : proxPanic * 0.72
    );

    return {
      distance: dist,
      panic,
      caught,
      stepTriggered,
      spottedJustNow,
      pan,
      dangerAngle,
    };
  }

  public dispose(): void {
    this.geometries.forEach((g) => g.dispose());
    this.localMaterials.forEach((m) => m.dispose());
  }
}
