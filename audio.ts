// Procedural spatial Web Audio API horror soundscape — zero external files / zero 404s

export class HorrorAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private droneGain: GainNode | null = null;
  private humGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private initialized = false;
  private heartbeatTimer = 0;
  private ambientStingerTimer = 7;

  public isMuted(): boolean {
    return this.muted;
  }

  public init(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    try {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.72;
      this.masterGain.connect(this.ctx.destination);

      // Shared white/pink-ish noise buffer
      const length = this.ctx.sampleRate * 2;
      this.noiseBuffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
      const out = this.noiseBuffer.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.95 * b2 + white * 0.048;
        out[i] = (b0 + b1 + b2 + white * 0.08) * 1.4;
      }

      // Deep beating sub-bass dread drone
      this.droneGain = this.ctx.createGain();
      this.droneGain.gain.value = 0.14;
      const droneFilter = this.ctx.createBiquadFilter();
      droneFilter.type = 'lowpass';
      droneFilter.frequency.value = 115;
      this.droneGain.connect(droneFilter);
      droneFilter.connect(this.masterGain);

      const osc1 = this.ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc1.frequency.value = 38.5;
      const osc2 = this.ctx.createOscillator();
      osc2.type = 'triangle';
      osc2.frequency.value = 41.2;
      const oscSub = this.ctx.createOscillator();
      oscSub.type = 'sine';
      oscSub.frequency.value = 28;
      const subG = this.ctx.createGain();
      subG.gain.value = 0.65;

      osc1.connect(this.droneGain);
      osc2.connect(this.droneGain);
      oscSub.connect(subG);
      subG.connect(this.droneGain);

      osc1.start();
      osc2.start();
      oscSub.start();

      // Subtle cold air duct noise
      const airSrc = this.ctx.createBufferSource();
      airSrc.buffer = this.noiseBuffer;
      airSrc.loop = true;
      const airFilter = this.ctx.createBiquadFilter();
      airFilter.type = 'bandpass';
      airFilter.frequency.value = 220;
      airFilter.Q.value = 2.6;
      const airGain = this.ctx.createGain();
      airGain.gain.value = 0.045;
      airSrc.connect(airFilter);
      airFilter.connect(airGain);
      airGain.connect(this.masterGain);
      airSrc.start();

      // Fluorescent ballast buzz
      this.humGain = this.ctx.createGain();
      this.humGain.gain.value = 0.015;
      const humOsc = this.ctx.createOscillator();
      humOsc.type = 'sawtooth';
      humOsc.frequency.value = 120;
      const humFilter = this.ctx.createBiquadFilter();
      humFilter.type = 'bandpass';
      humFilter.frequency.value = 240;
      humFilter.Q.value = 4.0;
      humOsc.connect(humFilter);
      humFilter.connect(this.humGain);
      this.humGain.connect(this.masterGain);
      humOsc.start();

      this.initialized = true;
    } catch {
      // ignore audio init restrictions until next gesture
    }
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(m ? 0 : 0.72, this.ctx.currentTime, 0.05);
    }
  }

  public updateAtmosphere(dt: number, panic: number, humIntensity: number, isPlaying: boolean): void {
    if (!this.ctx || !this.droneGain || !this.humGain || this.muted) return;
    const now = this.ctx.currentTime;

    // Escalate oppressive drone when monster nears
    const targetDrone = isPlaying ? 0.14 + panic * 0.24 : 0.08;
    this.droneGain.gain.setTargetAtTime(targetDrone, now, 0.25);

    this.humGain.gain.setTargetAtTime(isPlaying ? 0.01 + humIntensity * 0.025 : 0.008, now, 0.1);

    if (!isPlaying) return;

    // Dynamic heartbeat lub-dub
    if (panic > 0.16) {
      const interval = Math.max(0.38, 1.08 - panic * 0.68);
      this.heartbeatTimer -= dt;
      if (this.heartbeatTimer <= 0) {
        this.heartbeatTimer = interval;
        this.playHeartbeat(0.18 + panic * 0.42);
      }
    }

    // Random distant unsettling hospital sounds
    this.ambientStingerTimer -= dt;
    if (this.ambientStingerTimer <= 0) {
      this.ambientStingerTimer = 9 + Math.random() * 14;
      const roll = Math.random();
      if (roll < 0.45) {
        this.playDistantClang();
      } else if (roll < 0.8) {
        this.playEerieCreak();
      } else {
        this.playWhisperBreath();
      }
    }
  }

  private playHeartbeat(volume: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    const beat = (offset: number, freq: number, gainVal: number) => {
      const osc = this.ctx!.createOscillator();
      const g = this.ctx!.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + offset);
      osc.frequency.exponentialRampToValueAtTime(28, now + offset + 0.16);
      g.gain.setValueAtTime(0.001, now + offset);
      g.gain.linearRampToValueAtTime(gainVal, now + offset + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.2);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(now + offset);
      osc.stop(now + offset + 0.22);
    };

    beat(0, 62, volume);
    beat(0.19, 52, volume * 0.68);
  }

  public playPlayerStep(sprinting: boolean, crouching: boolean): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = sprinting ? 380 + Math.random() * 140 : 210 + Math.random() * 90;
    filter.Q.value = 1.6;

    const g = this.ctx.createGain();
    const peak = sprinting ? 0.2 : crouching ? 0.035 : 0.095;
    g.gain.setValueAtTime(peak, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);

    src.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    src.start(now, Math.random() * 1.2, 0.13);
  }

  public playJump(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    // Cloth/air push-off whoosh
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(240, now);
    filter.frequency.exponentialRampToValueAtTime(620, now + 0.12);
    filter.Q.value = 1.2;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.14, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    src.start(now, Math.random() * 0.9, 0.16);
  }

  public playLand(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(98, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.11);
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(0.22, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    osc.connect(og);
    og.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.14);

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 520;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.14, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    src.connect(filter);
    filter.connect(ng);
    ng.connect(this.masterGain);
    src.start(now, Math.random() * 1.1, 0.1);
  }

  public playEntityStep(distance: number, pan: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    if (distance > 26) return;
    const now = this.ctx.currentTime;
    const atten = Math.pow(1 - Math.min(1, distance / 26), 1.8);

    const panner = this.ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    panner.connect(this.masterGain);

    // Heavy dull thud
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(92 + Math.random() * 16, now);
    osc.frequency.exponentialRampToValueAtTime(28, now + 0.18);
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(atten * 0.48, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(og);
    og.connect(panner);
    osc.start(now);
    osc.stop(now + 0.24);

    // Wet dragging scrape
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 540 + Math.random() * 260;
    f.Q.value = 3.2;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(atten * 0.14, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    src.connect(f);
    f.connect(ng);
    ng.connect(panner);
    src.start(now, Math.random() * 1.1, 0.24);
  }

  public playFlashlightClick(on: boolean): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(on ? 1900 : 1200, now);
    osc.frequency.exponentialRampToValueAtTime(320, now + 0.032);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.11, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.038);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.04);
  }

  public playPickup(kind: 'fuse' | 'battery'): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = kind === 'fuse' ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(kind === 'fuse' ? 280 : 420, now);
    osc.frequency.exponentialRampToValueAtTime(kind === 'fuse' ? 620 : 760, now + 0.16);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.36);

    if (kind === 'fuse') {
      // Deep electrical thump
      const sub = this.ctx.createOscillator();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(110, now);
      sub.frequency.exponentialRampToValueAtTime(36, now + 0.45);
      const sg = this.ctx.createGain();
      sg.gain.setValueAtTime(0.32, now);
      sg.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
      sub.connect(sg);
      sg.connect(this.masterGain);
      sub.start(now);
      sub.stop(now + 0.52);
    }
  }

  public playLockerDoor(entering: boolean): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    // Metallic squeal creak
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(entering ? 310 : 440, now);
    osc.frequency.linearRampToValueAtTime(entering ? 195 : 260, now + 0.24);
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 680;
    f.Q.value = 7;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.14, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.connect(f);
    f.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.3);

    // Clank latch
    const latch = this.ctx.createOscillator();
    latch.type = 'triangle';
    latch.frequency.setValueAtTime(180, now + 0.22);
    latch.frequency.exponentialRampToValueAtTime(60, now + 0.31);
    const lg = this.ctx.createGain();
    lg.gain.setValueAtTime(0.24, now + 0.22);
    lg.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
    latch.connect(lg);
    lg.connect(this.masterGain);
    latch.start(now + 0.22);
    latch.stop(now + 0.36);
  }

  public playSpottedSting(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    // Dissonant horror string cluster stab
    const freqs = [233, 247, 587, 830];
    for (const freq of freqs) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.92, now + 1.1);
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.setValueAtTime(2200, now);
      f.frequency.exponentialRampToValueAtTime(340, now + 1.2);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.095, now + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, now + 1.35);
      osc.connect(f);
      f.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 1.4);
    }
  }

  public playJumpscare(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;

    // Massive dissonant screech
    const freqs = [180, 191, 610, 880, 1240, 1680];
    for (const freq of freqs) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.linearRampToValueAtTime(freq * 0.72, now + 1.3);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.18, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 1.4);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 1.45);
    }

    // Filtered distortion roar burst
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.68, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 1.2);
    src.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + 1.25);

    // Sub boom
    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(125, now);
    sub.frequency.exponentialRampToValueAtTime(22, now + 0.9);
    const sg = this.ctx.createGain();
    sg.gain.setValueAtTime(0.7, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 1.0);
    sub.connect(sg);
    sg.connect(this.masterGain);
    sub.start(now);
    sub.stop(now + 1.05);
  }

  public playPowerOutage(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    // Heavy electrical breaker clunk + descending power-down whine
    const whine = this.ctx.createOscillator();
    whine.type = 'sawtooth';
    whine.frequency.setValueAtTime(340, now);
    whine.frequency.exponentialRampToValueAtTime(42, now + 0.9);
    const wf = this.ctx.createBiquadFilter();
    wf.type = 'lowpass';
    wf.frequency.value = 620;
    const wg = this.ctx.createGain();
    wg.gain.setValueAtTime(0.18, now);
    wg.gain.exponentialRampToValueAtTime(0.001, now + 0.95);
    whine.connect(wf);
    wf.connect(wg);
    wg.connect(this.masterGain);
    whine.start(now);
    whine.stop(now + 1.0);

    const clunk = this.ctx.createOscillator();
    clunk.type = 'triangle';
    clunk.frequency.setValueAtTime(140, now);
    clunk.frequency.exponentialRampToValueAtTime(28, now + 0.22);
    const cg = this.ctx.createGain();
    cg.gain.setValueAtTime(0.45, now);
    cg.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
    clunk.connect(cg);
    cg.connect(this.masterGain);
    clunk.start(now);
    clunk.stop(now + 0.28);
  }

  public playBedSlide(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(360, now);
    f.frequency.linearRampToValueAtTime(190, now + 0.35);
    f.Q.value = 1.4;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.18, now + 0.08);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    src.connect(f);
    f.connect(g);
    g.connect(this.masterGain);
    src.start(now, Math.random() * 0.5, 0.4);
  }

  public playGasp(loud = true): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(640, now);
    f.frequency.linearRampToValueAtTime(1450, now + 0.16);
    f.frequency.linearRampToValueAtTime(520, now + 0.42);
    f.Q.value = 3.2;
    const g = this.ctx.createGain();
    const peak = loud ? 0.24 : 0.09;
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(peak, now + 0.07);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.46);
    src.connect(f);
    f.connect(g);
    g.connect(this.masterGain);
    src.start(now, Math.random() * 0.6, 0.5);
  }

  public playCoin(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = [1046.5, 1396.9]; // bright metallic C6 -> F6 coin ding
    notes.forEach((freq, i) => {
      const osc = this.ctx!.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.055);
      const g = this.ctx!.createGain();
      g.gain.setValueAtTime(0.16, now + i * 0.055);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.055 + 0.24);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(now + i * 0.055);
      osc.stop(now + i * 0.055 + 0.26);
    });
  }

  public playArtifactPickup(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    // Deep eerie discovery chord
    [146.8, 220, 293.6].forEach((freq, i) => {
      const osc = this.ctx!.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + i * 0.06);
      const g = this.ctx!.createGain();
      g.gain.setValueAtTime(0.001, now + i * 0.06);
      g.gain.linearRampToValueAtTime(0.13, now + i * 0.06 + 0.04);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.06 + 0.65);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(now + i * 0.06);
      osc.stop(now + i * 0.06 + 0.68);
    });
  }

  public playPurchase(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    [523.25, 659.25, 783.99].forEach((freq, i) => {
      const osc = this.ctx!.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + i * 0.05);
      const g = this.ctx!.createGain();
      g.gain.setValueAtTime(0.12, now + i * 0.05);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.05 + 0.22);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(now + i * 0.05);
      osc.stop(now + i * 0.05 + 0.24);
    });
  }

  public playExitUnlock(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const freqs = [110, 165, 220];
    freqs.forEach((f, idx) => {
      const osc = this.ctx!.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, now + idx * 0.14);
      const g = this.ctx!.createGain();
      g.gain.setValueAtTime(0.24, now + idx * 0.14);
      g.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.14 + 0.65);
      osc.connect(g);
      g.connect(this.masterGain!);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 0.7);
    });
  }

  private playDistantClang(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pan = this.ctx.createStereoPanner();
    pan.pan.value = Math.random() * 2 - 1;
    pan.connect(this.masterGain);

    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    const base = 160 + Math.random() * 260;
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(base * 0.85, now + 1.6);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.09, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 1.8);
    osc.connect(g);
    g.connect(pan);
    osc.start(now);
    osc.stop(now + 1.9);
  }

  private playEerieCreak(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pan = this.ctx.createStereoPanner();
    pan.pan.value = Math.random() * 2 - 1;
    pan.connect(this.masterGain);

    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(220 + Math.random() * 140, now);
    osc.frequency.linearRampToValueAtTime(110 + Math.random() * 60, now + 1.2);
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 460;
    f.Q.value = 10;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.06, now + 0.25);
    g.gain.exponentialRampToValueAtTime(0.001, now + 1.4);
    osc.connect(f);
    f.connect(g);
    g.connect(pan);
    osc.start(now);
    osc.stop(now + 1.5);
  }

  private playWhisperBreath(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const pan = this.ctx.createStereoPanner();
    pan.pan.value = Math.random() > 0.5 ? 0.8 : -0.8;
    pan.connect(this.masterGain);

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(900, now);
    f.frequency.linearRampToValueAtTime(1600, now + 0.55);
    f.frequency.linearRampToValueAtTime(620, now + 1.2);
    f.Q.value = 5.0;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.065, now + 0.35);
    g.gain.exponentialRampToValueAtTime(0.001, now + 1.3);
    src.connect(f);
    f.connect(g);
    g.connect(pan);
    src.start(now, 0, 1.4);
  }

  public dispose(): void {
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
      this.initialized = false;
    }
  }
}
