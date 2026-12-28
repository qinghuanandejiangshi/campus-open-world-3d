/**
 * 轻量零外部素材的 Web Audio 青春校园全场景音景与交互音效引擎：
 * - 全局静音开关 (M 键)
 * - 持续校园微风环境底噪（告别死寂场景）
 * - 分材质脚步声（花岗岩清脆 / 草地沙沙 / 桥梁木石沉厚）
 * - 载具实时动态引擎/电机合成声（随车速与油门变频）
 * - 车铃/汽车喇叭/公交气喇叭/碰撞闷响/落水声
 * - 保卫处警笛短鸣 / 任务过点提示 / 任务完成和弦 / 拦停音效
 */
export class CampusAudio {
  private ctx: AudioContext | null = null;
  public muted = false;
  private ambienceStarted = false;
  private ambienceGain: GainNode | null = null;
  private rainGain: GainNode | null = null;
  private rainActive = false;
  private engineOsc: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;
  private footstepBuffers: Partial<Record<'stone' | 'grass' | 'wood', AudioBuffer>> = {};

  private ensureContext(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    try {
      if (!this.ctx) {
        const AC =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AC) return null;
        this.ctx = new AC();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      if (!this.ambienceStarted && this.ctx.state === 'running') {
        this.startAmbienceInternal(this.ctx);
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  public unlock(): void {
    const ctx = this.ensureContext();
    if (ctx && !this.ambienceStarted) {
      try {
        this.startAmbienceInternal(ctx);
      } catch {
        // ignore
      }
    }
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.ambienceGain && this.ctx) {
      this.ambienceGain.gain.setTargetAtTime(this.muted ? 0 : 0.014, this.ctx.currentTime, 0.12);
    }
    if (this.rainGain && this.ctx) {
      this.rainGain.gain.setTargetAtTime(this.muted || !this.rainActive ? 0 : 0.052, this.ctx.currentTime, 0.25);
    }
    if (this.engineGain && this.ctx && this.muted) {
      this.engineGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
    }
    return this.muted;
  }

  private startAmbienceInternal(ctx: AudioContext): void {
    if (this.ambienceStarted) return;
    this.ambienceStarted = true;
    const len = ctx.sampleRate * 3;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 2.5;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 340;
    filter.Q.value = 0.6;

    const gain = ctx.createGain();
    gain.gain.value = this.muted ? 0 : 0.014;
    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start();
    this.ambienceGain = gain;

    const rainBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const rData = rainBuf.getChannelData(0);
    for (let i = 0; i < len; i++) rData[i] = Math.random() * 2 - 1;
    const rSrc = ctx.createBufferSource();
    rSrc.buffer = rainBuf;
    rSrc.loop = true;
    const rFilter = ctx.createBiquadFilter();
    rFilter.type = 'bandpass';
    rFilter.frequency.value = 1800;
    rFilter.Q.value = 0.45;
    const rGain = ctx.createGain();
    rGain.gain.value = this.rainActive && !this.muted ? 0.052 : 0;
    rSrc.connect(rFilter);
    rFilter.connect(rGain);
    rGain.connect(ctx.destination);
    rSrc.start();
    this.rainGain = rGain;
  }

  public setRainAmbience(active: boolean): void {
    this.rainActive = active;
    if (active) this.ensureContext();
    if (this.rainGain && this.ctx) {
      this.rainGain.gain.setTargetAtTime(active && !this.muted ? 0.052 : 0, this.ctx.currentTime, 0.35);
    }
  }

  /** 分材质脚步声（复用预生成 AudioBuffer，消除奔跑周期分配卡顿） */
  public playFootstep(surface: 'stone' | 'grass' | 'wood'): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const dur = surface === 'grass' ? 0.095 : 0.055;
      let buffer = this.footstepBuffers[surface];
      if (!buffer) {
        const bufSize = Math.floor(ctx.sampleRate * dur);
        buffer = ctx.createBuffer(1, bufSize, ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < bufSize; i++) {
          data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufSize * 0.35));
        }
        this.footstepBuffers[surface] = buffer;
      }
      const src = ctx.createBufferSource();
      src.buffer = buffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value =
        surface === 'stone' ? 1150 + Math.random() * 260
          : surface === 'wood' ? 520 + Math.random() * 140
            : 680 + Math.random() * 200;
      filter.Q.value = surface === 'stone' ? 2.2 : 1.0;

      const gain = ctx.createGain();
      const vol = surface === 'stone' ? 0.055 : surface === 'wood' ? 0.07 : 0.04;
      gain.gain.setValueAtTime(vol, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      src.start(now);
      src.stop(now + dur + 0.01);
    } catch {
      // ignore
    }
  }

  /** 实时载具引擎/电机合成声（柔和低噪版：小电驴纯正弦轻嗡，汽车/公交温润三角波） */
  public updateEngine(
    kind: 'bike' | 'scooter' | 'sedan' | 'suv' | 'bus' | 'tank' | 'sleigh' | null,
    speed: number,
    throttle: boolean
  ): void {
    if (this.muted || !kind || kind === 'bike' || kind === 'sleigh') {
      if (this.engineGain && this.ctx) {
        this.engineGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.12);
      }
      return;
    }
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      if (!this.engineOsc || !this.engineGain || !this.engineFilter) {
        const osc = ctx.createOscillator();
        const filter = ctx.createBiquadFilter();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        filter.type = 'lowpass';
        filter.frequency.value = 180;
        filter.Q.value = 0.65;
        gain.gain.value = 0;
        osc.connect(filter);
        filter.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        this.engineOsc = osc;
        this.engineFilter = filter;
        this.engineGain = gain;
      }

      const absS = Math.abs(speed);
      const isScooter = kind === 'scooter';
      const wantType: OscillatorType = isScooter ? 'sine' : 'triangle';
      if (this.engineOsc.type !== wantType) this.engineOsc.type = wantType;

      const now = ctx.currentTime;
      if (isScooter) {
        // 小电驴驻车时彻底安静，行驶时仅保留极轻的柔和电机嗡鸣
        if (absS < 0.25 && !throttle) {
          this.engineGain.gain.setTargetAtTime(0, now, 0.1);
          return;
        }
        const targetFreq = 90 + absS * 4.2 + (throttle ? 8 : 0);
        const targetVol = Math.min(0.011, 0.002 + absS * 0.0005 + (throttle ? 0.0025 : 0));
        this.engineOsc.frequency.setTargetAtTime(targetFreq, now, 0.1);
        this.engineFilter.frequency.setTargetAtTime(Math.min(240, 150 + absS * 6), now, 0.1);
        this.engineFilter.Q.setTargetAtTime(0.6, now, 0.1);
        this.engineGain.gain.setTargetAtTime(targetVol, now, 0.12);
      } else {
        const baseFreq = kind === 'tank' ? 34 : kind === 'bus' ? 46 : kind === 'suv' ? 54 : 60;
        const targetFreq = baseFreq + absS * (kind === 'tank' ? 1.8 : kind === 'bus' ? 2.2 : 3.4) + (throttle ? (kind === 'tank' ? 6 : 7) : 0);
        const volCap = kind === 'tank' ? 0.032 : kind === 'bus' ? 0.024 : 0.02;
        const targetVol =
          absS < 0.2 && !throttle
            ? 0.004
            : Math.min(volCap, 0.006 + absS * 0.0009 + (throttle ? 0.0045 : 0));
        this.engineOsc.frequency.setTargetAtTime(targetFreq, now, 0.1);
        this.engineFilter.frequency.setTargetAtTime(Math.min(340, 135 + absS * 11), now, 0.1);
        this.engineFilter.Q.setTargetAtTime(0.65, now, 0.1);
        this.engineGain.gain.setTargetAtTime(targetVol, now, 0.12);
      }
    } catch {
      // ignore
    }
  }

  public playBikeBell(volumeScale = 1): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const vol = Math.max(0.08, Math.min(1, volumeScale));
    const now = ctx.currentTime;
    [0, 0.14].forEach((offset) => {
      const osc = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc2.type = 'triangle';
      osc.frequency.setValueAtTime(1960, now + offset);
      osc2.frequency.setValueAtTime(3920, now + offset);
      gain.gain.setValueAtTime(0.001, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.09 * vol, now + offset + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.36);
      osc.connect(gain);
      osc2.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + offset);
      osc2.start(now + offset);
      osc.stop(now + offset + 0.38);
      osc2.stop(now + offset + 0.38);
    });
  }

  public playCarHorn(volumeScale = 1): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const vol = Math.max(0.08, Math.min(1, volumeScale));
    const now = ctx.currentTime;
    [410, 516].forEach((freq) => {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1100, now);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.055 * vol, now + 0.02);
      gain.gain.setValueAtTime(0.055 * vol, now + 0.28);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.38);
    });
  }

  public playBusHorn(volumeScale = 1): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const vol = Math.max(0.08, Math.min(1, volumeScale));
    const now = ctx.currentTime;
    [168, 212].forEach((freq) => {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(520, now);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.075 * vol, now + 0.03);
      gain.gain.setValueAtTime(0.07 * vol, now + 0.42);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.56);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.58);
    });
  }

  /** 清脆调皮的亲吻「mua~」啵嘴音效 */
  public playKissSound(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(360, now);
    osc.frequency.exponentialRampToValueAtTime(980, now + 0.065);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.14);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.17);
  }

  public playImpactThud(strength = 1.0): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const clamped = Math.max(0.25, Math.min(1.5, strength));
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(140 * (0.9 + clamped * 0.1), now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.18);
    gain.gain.setValueAtTime(0.22 * Math.min(1, clamped), now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.24);
  }

  public playWaterSplash(strength = 1.0): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const dur = 0.42;
    const bufSize = Math.floor(ctx.sampleRate * dur);
    const buffer = ctx.createBuffer(1, bufSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufSize * 0.36));
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(680, now);
    filter.frequency.exponentialRampToValueAtTime(1450, now + 0.12);
    filter.frequency.exponentialRampToValueAtTime(420, now + dur);
    filter.Q.value = 1.2;

    const gain = ctx.createGain();
    const vol = Math.min(0.32, 0.14 * Math.max(0.4, strength));
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    noise.start(now);
    noise.stop(now + dur + 0.02);
  }

  public playSecuritySiren(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(680, now);
    osc.frequency.linearRampToValueAtTime(980, now + 0.22);
    osc.frequency.linearRampToValueAtTime(660, now + 0.44);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.08, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.5);
  }

  public playCheckpointBeep(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [587.3, 880].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.09);
      gain.gain.setValueAtTime(0.001, now + i * 0.09);
      gain.gain.linearRampToValueAtTime(0.11, now + i * 0.09 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.09 + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.09);
      osc.stop(now + i * 0.09 + 0.24);
    });
  }

  public playMissionSuccess(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + i * 0.11);
      gain.gain.setValueAtTime(0.001, now + i * 0.11);
      gain.gain.linearRampToValueAtTime(0.12, now + i * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.11 + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.11);
      osc.stop(now + i * 0.11 + 0.48);
    });
  }

  public playBustedSound(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [220, 165].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now + i * 0.22);
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 520;
      gain.gain.setValueAtTime(0.001, now + i * 0.22);
      gain.gain.linearRampToValueAtTime(0.11, now + i * 0.22 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.22 + 0.36);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.22);
      osc.stop(now + i * 0.22 + 0.38);
    });
  }

  public playSwing(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const bufLen = Math.floor(ctx.sampleRate * 0.14);
    const buf = ctx.createBuffer(1, bufLen, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufLen; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / bufLen);
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1400, now);
    filter.frequency.exponentialRampToValueAtTime(420, now + 0.13);
    filter.Q.value = 1.6;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.18, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
  }

  public playPlayerHurt(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(135, now);
    osc.frequency.exponentialRampToValueAtTime(46, now + 0.18);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 340;
    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.22);
  }

  public playScooterHorn(volumeScale = 1): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const vol = Math.max(0.08, Math.min(1, volumeScale));
    const now = ctx.currentTime;
    [0, 0.14].forEach((offset) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(980, now + offset);
      gain.gain.setValueAtTime(0.001, now + offset);
      gain.gain.linearRampToValueAtTime(0.06 * vol, now + offset + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.09);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.11);
    });
  }

  public playVehicleHornByKind(kind: string, volumeScale = 1): void {
    if (kind === 'bike') this.playBikeBell(volumeScale);
    else if (kind === 'scooter') this.playScooterHorn(volumeScale);
    else if (kind === 'bus' || kind === 'tank') this.playBusHorn(volumeScale);
    else this.playCarHorn(volumeScale);
  }

  public playShutter(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const len = Math.floor(ctx.sampleRate * 0.075);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.18));
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 1200;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
  }

  /** 高压水枪 / 狙击水枪喷射音效（带通滤波白噪水流 + 狙击低频气炮击发） */
  public playWaterGunShot(isSniper = false, volumeScale = 1): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const vol = Math.max(0.08, Math.min(1, volumeScale));
    const now = ctx.currentTime;
    try {
      const dur = isSniper ? 0.24 : 0.13;
      const len = Math.floor(ctx.sampleRate * dur);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const env = Math.pow(1 - t, isSniper ? 1.8 : 1.3);
        data[i] = (Math.random() * 2 - 1) * env;
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(isSniper ? 2600 : 1950, now);
      filter.frequency.exponentialRampToValueAtTime(isSniper ? 520 : 880, now + dur);
      filter.Q.value = isSniper ? 1.4 : 2.1;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime((isSniper ? 0.24 : 0.14) * vol, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      src.start(now);
      src.stop(now + dur + 0.02);

      if (isSniper) {
        const pop = ctx.createOscillator();
        const popGain = ctx.createGain();
        pop.type = 'triangle';
        pop.frequency.setValueAtTime(220, now);
        pop.frequency.exponentialRampToValueAtTime(58, now + 0.14);
        popGain.gain.setValueAtTime(0.18 * vol, now);
        popGain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
        pop.connect(popGain);
        popGain.connect(ctx.destination);
        pop.start(now);
        pop.stop(now + 0.16);
      }
    } catch {
      // ignore
    }
  }

  /** 火箭筒发射点火与尾焰呼啸音效 */
  public playRocketLaunch(volumeScale = 1): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const vol = Math.max(0.08, Math.min(1, volumeScale));
    const now = ctx.currentTime;
    try {
      const thump = ctx.createOscillator();
      const tGain = ctx.createGain();
      thump.type = 'triangle';
      thump.frequency.setValueAtTime(160, now);
      thump.frequency.exponentialRampToValueAtTime(42, now + 0.22);
      tGain.gain.setValueAtTime(0.28 * vol, now);
      tGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      thump.connect(tGain);
      tGain.connect(ctx.destination);
      thump.start(now);
      thump.stop(now + 0.25);

      const dur = 0.42;
      const len = Math.floor(ctx.sampleRate * dur);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        data[i] = (Math.random() * 2 - 1) * Math.sin(Math.min(1, t * 6) * Math.PI * 0.5) * (1 - t);
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(650, now);
      filter.frequency.exponentialRampToValueAtTime(1900, now + 0.14);
      filter.frequency.exponentialRampToValueAtTime(420, now + dur);
      filter.Q.value = 0.9;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.26 * vol, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      src.start(now);
      src.stop(now + dur + 0.02);
    } catch {
      // ignore
    }
  }

  /** 火箭弹震撼范围爆炸轰鸣音效 */
  public playExplosion(volumeScale = 1): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const vol = Math.max(0.08, Math.min(1, volumeScale));
    const now = ctx.currentTime;
    try {
      const sub = ctx.createOscillator();
      const sGain = ctx.createGain();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(112, now);
      sub.frequency.exponentialRampToValueAtTime(24, now + 0.62);
      sGain.gain.setValueAtTime(0.42 * vol, now);
      sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.68);
      sub.connect(sGain);
      sGain.connect(ctx.destination);
      sub.start(now);
      sub.stop(now + 0.7);

      const dur = 0.95;
      const len = Math.floor(ctx.sampleRate * dur);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 1.55);
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1800, now);
      lp.frequency.exponentialRampToValueAtTime(180, now + dur);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.44 * vol, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      src.connect(lp);
      lp.connect(gain);
      gain.connect(ctx.destination);
      src.start(now);
      src.stop(now + dur + 0.02);
    } catch {
      // ignore
    }
  }

  /** 公安特警实弹射击清脆枪声 */
  public playGunshot(volumeScale = 1): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const vol = Math.max(0.08, Math.min(1, volumeScale));
    const now = ctx.currentTime;
    try {
      const dur = 0.16;
      const len = Math.floor(ctx.sampleRate * dur);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.4);
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const hp = ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.setValueAtTime(1650, now);
      hp.Q.value = 0.85;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.32 * vol, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      src.connect(hp);
      hp.connect(gain);
      gain.connect(ctx.destination);
      src.start(now);
      src.stop(now + dur + 0.02);

      const punch = ctx.createOscillator();
      const pGain = ctx.createGain();
      punch.type = 'triangle';
      punch.frequency.setValueAtTime(280, now);
      punch.frequency.exponentialRampToValueAtTime(64, now + 0.09);
      pGain.gain.setValueAtTime(0.24 * vol, now);
      pGain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
      punch.connect(pGain);
      pGain.connect(ctx.destination);
      punch.start(now);
      punch.stop(now + 0.11);
    } catch {
      // ignore
    }
  }

  /** 三星全局红色通缉紧急警报蜂鸣 */
  public playRedAlertSiren(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    try {
      [0, 0.36, 0.72].forEach((offset) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(620, now + offset);
        osc.frequency.exponentialRampToValueAtTime(980, now + offset + 0.18);
        osc.frequency.exponentialRampToValueAtTime(620, now + offset + 0.32);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 1800;
        gain.gain.setValueAtTime(0.001, now + offset);
        gain.gain.linearRampToValueAtTime(0.11, now + offset + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.34);
        osc.connect(lp);
        lp.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + offset);
        osc.stop(now + offset + 0.36);
      });
    } catch {
      // ignore
    }
  }
}
