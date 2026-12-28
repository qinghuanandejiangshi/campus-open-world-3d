export interface MobileControlCallbacks {
  onLookDelta: (dx: number, dy: number) => void;
  onFireDown: () => void;
  onFireUp: () => void;
  onJumpOrHandbrakeDown: () => void;
  onJumpOrHandbrakeUp: () => void;
  onToggleVehicle: () => void;
  onInteract: () => void;
  onToggleAim: () => void;
  onDropWeapon: () => void;
  onHorn: () => void;
  onSmoke: () => void;
  onNitro: () => void;
  onKiss: () => void;
  onOpenChat?: () => void;
}

export interface MobileContextState {
  isDriving: boolean;
  isRiding: boolean;
  isTank?: boolean;
  hasZoomWeapon: boolean;
  isZoomActive: boolean;
  hasWeapon: boolean;
  smokeCharges: number;
  nitroCharges: number;
  interactLabel: string | null;
  canBoard: boolean;
  canKiss: boolean;
}

/**
 * 手机端 / 平板端完整触控系统：
 * - 左下角 360° 虚拟摇杆（自动推满触发奔跑 / 全油门）
 * - 右半屏空白区域单指拖动丝滑转视角（支持与左手摇杆、右手开火多指并发）
 * - 右下角情景自适应按键簇（徒步/驾车/开镜/超市/拾取/烟雾/氮气/亲吻）
 * - 零 backdrop-filter 损耗，全部 touch-action: none 防页面缩放误滚动
 */
export class MobileControls {
  private root: HTMLElement;
  private lookPad: HTMLElement;
  private joyZone: HTMLElement;
  private joyRing: HTMLElement;
  private joyKnob: HTMLElement;
  private fireBtn: HTMLButtonElement;
  private gasBtn: HTMLButtonElement;
  private brakeBtn: HTMLButtonElement;
  private jumpBtn: HTMLButtonElement;
  private vehicleBtn: HTMLButtonElement;
  private interactBtn: HTMLButtonElement;
  private aimBtn: HTMLButtonElement;
  private dropBtn: HTMLButtonElement;
  private hornBtn: HTMLButtonElement;
  private smokeBtn: HTMLButtonElement;
  private nitroBtn: HTMLButtonElement;
  private kissBtn: HTMLButtonElement;

  private enabled = false;
  private gameplayActive = true;
  private joyTouchId: number | null = null;
  private joyOriginX = 0;
  private joyOriginY = 0;
  private lookTouchId: number | null = null;
  private lookLastX = 0;
  private lookLastY = 0;

  public moveX = 0;
  public moveY = 0;
  public throttleInput = 0;
  public sprint = false;
  public handbrake = false;

  constructor(private readonly callbacks: MobileControlCallbacks) {
    this.root = document.createElement('div');
    this.root.className = 'mobile-controls hidden';
    this.root.innerHTML = `
      <div class="touch-look-pad" id="mc-look-pad"></div>
      <div class="joy-zone" id="mc-joy-zone">
        <div class="joy-ring" id="mc-joy-ring">
          <span class="joy-dir n"></span>
          <span class="joy-dir s"></span>
          <span class="joy-dir w"></span>
          <span class="joy-dir e"></span>
          <div class="joy-knob" id="mc-joy-knob"></div>
        </div>
      </div>
      <div class="touch-actions">
        <div class="touch-row-aux">
          <button class="touch-btn sm hidden" id="mc-kiss-btn" type="button">💋</button>
          <button class="touch-btn sm hidden" id="mc-drop-btn" type="button">丢</button>
          <button class="touch-btn sm hidden" id="mc-smoke-btn" type="button">💨</button>
          <button class="touch-btn sm hidden" id="mc-horn-btn" type="button">📣</button>
          <button class="touch-btn sm hidden" id="mc-nitro-btn" type="button">🔥</button>
          <button class="touch-btn sm hidden" id="mc-aim-btn" type="button">🎯</button>
          <button class="touch-btn md hidden" id="mc-interact-btn" type="button">E</button>
          <button class="touch-btn md hidden" id="mc-veh-btn" type="button">上车</button>
        </div>
        <div class="touch-row-main">
          <button class="touch-btn md brake hidden" id="mc-brake-btn" type="button">倒车</button>
          <button class="touch-btn md jump" id="mc-jump-btn" type="button">跳</button>
          <button class="touch-btn lg fire" id="mc-fire-btn" type="button">✊</button>
          <button class="touch-btn lg gas hidden" id="mc-gas-btn" type="button">油门</button>
        </div>
      </div>
    `;
    document.body.appendChild(this.root);

    this.lookPad = this.root.querySelector('#mc-look-pad')!;
    this.joyZone = this.root.querySelector('#mc-joy-zone')!;
    this.joyRing = this.root.querySelector('#mc-joy-ring')!;
    this.joyKnob = this.root.querySelector('#mc-joy-knob')!;
    this.fireBtn = this.root.querySelector('#mc-fire-btn')!;
    this.gasBtn = this.root.querySelector('#mc-gas-btn')!;
    this.brakeBtn = this.root.querySelector('#mc-brake-btn')!;
    this.jumpBtn = this.root.querySelector('#mc-jump-btn')!;
    this.vehicleBtn = this.root.querySelector('#mc-veh-btn')!;
    this.interactBtn = this.root.querySelector('#mc-interact-btn')!;
    this.aimBtn = this.root.querySelector('#mc-aim-btn')!;
    this.dropBtn = this.root.querySelector('#mc-drop-btn')!;
    this.hornBtn = this.root.querySelector('#mc-horn-btn')!;
    this.smokeBtn = this.root.querySelector('#mc-smoke-btn')!;
    this.nitroBtn = this.root.querySelector('#mc-nitro-btn')!;
    this.kissBtn = this.root.querySelector('#mc-kiss-btn')!;

    this.bindJoystick();
    this.bindLookPad();
    this.bindButtons();
  }

  private toLocal(clientX: number, clientY: number): { x: number; y: number } {
    if (document.documentElement.classList.contains('force-landscape')) {
      const vpW = window.visualViewport?.width ?? window.innerWidth;
      return { x: clientY, y: vpW - clientX };
    }
    return { x: clientX, y: clientY };
  }

  private haptic(): void {
    try {
      navigator.vibrate?.(10);
    } catch { /* ignore */ }
  }

  public static detectTouchDevice(): boolean {
    if (typeof window === 'undefined') return false;
    const ua = navigator.userAgent || '';
    // 1. 明确移动/平板系统 UA（含 iPadOS 桌面模式 MacIntel + 多点触控）
    const isMobileUa = /Android|iPhone|iPad|iPod|HarmonyOS|Mobile|Tablet/i.test(ua);
    const isIpadOs = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
    if (isMobileUa || isIpadOs) return true;
    // 2. 桌面系统（Windows/macOS/Linux）若有精细鼠标/触控板或悬停能力，一律判定为 PC，避免触屏笔记本误判手机
    const hasFinePointer = window.matchMedia?.('(any-pointer: fine)').matches === true;
    const canHover = window.matchMedia?.('(any-hover: hover)').matches === true;
    if (hasFinePointer || canHover) return false;
    // 3. 无精细鼠标且主指针为粗触控 + 较小视口时兜底判定为移动触屏设备
    const coarsePrimary = window.matchMedia?.('(pointer: coarse)').matches === true;
    const smallViewport = Math.min(window.innerWidth || 0, window.innerHeight || 0) <= 1024;
    return coarsePrimary && smallViewport && navigator.maxTouchPoints > 0;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setOpacity(alpha: number): void {
    const a = Math.max(0.35, Math.min(1.0, alpha));
    this.root.style.opacity = a.toFixed(2);
  }

  public setEnabled(on: boolean): void {
    this.enabled = on;
    this.root.classList.toggle('hidden', !on);
    document.body.classList.toggle('is-mobile-touch', on);
    if (!on) {
      this.resetInputs();
    }
  }

  public setGameplayActive(active: boolean): void {
    if (this.gameplayActive === active) return;
    this.gameplayActive = active;
    this.root.classList.toggle('gameplay-hidden', !active);
    if (!active) {
      this.resetInputs();
    }
  }

  public resetInputs(): void {
    this.joyTouchId = null;
    this.lookTouchId = null;
    this.moveX = 0;
    this.moveY = 0;
    this.throttleInput = 0;
    this.sprint = false;
    this.handbrake = false;
    this.joyRing.style.left = '';
    this.joyRing.style.top = '';
    this.joyRing.style.bottom = '';
    this.joyRing.classList.remove('sprinting');
    this.joyKnob.style.transform = 'translate(0px, 0px)';
    this.callbacks.onFireUp();
    this.callbacks.onJumpOrHandbrakeUp();
  }

  private bindJoystick(): void {
    const maxR = 46;
    const onStart = (e: TouchEvent) => {
      if (this.joyTouchId !== null) return;
      const t = e.changedTouches[0];
      if (!t) return;
      e.preventDefault();
      e.stopPropagation();
      const rect = this.joyZone.getBoundingClientRect();
      const zoneTL = this.toLocal(rect.left, rect.top);
      const zoneBR = this.toLocal(rect.right, rect.bottom);
      const zLeft = Math.min(zoneTL.x, zoneBR.x);
      const zTop = Math.min(zoneTL.y, zoneBR.y);
      const zWidth = Math.abs(zoneBR.x - zoneTL.x);
      const zHeight = Math.abs(zoneBR.y - zoneTL.y);

      const pt = this.toLocal(t.clientX, t.clientY);
      const pad = 64;
      const localX = Math.max(pad, Math.min(zWidth - pad, pt.x - zLeft));
      const localY = Math.max(pad, Math.min(zHeight - pad, pt.y - zTop));

      this.joyTouchId = t.identifier;
      this.joyOriginX = zLeft + localX;
      this.joyOriginY = zTop + localY;
      this.joyRing.style.left = `${localX - 60}px`;
      this.joyRing.style.top = `${localY - 60}px`;
      this.joyRing.style.bottom = 'auto';
      updateFromTouch(t);
    };
    const updateFromTouch = (t: Touch) => {
      const pt = this.toLocal(t.clientX, t.clientY);
      const dx = pt.x - this.joyOriginX;
      const dy = pt.y - this.joyOriginY;
      const dist = Math.hypot(dx, dy);
      const clamped = Math.min(dist, maxR);
      const ang = Math.atan2(dy, dx);
      const kx = Math.cos(ang) * clamped;
      const ky = Math.sin(ang) * clamped;
      this.joyKnob.style.transform = `translate(${kx}px, ${ky}px)`;
      const norm = clamped / maxR;
      this.moveX = norm < 0.08 ? 0 : kx / maxR;
      this.moveY = norm < 0.08 ? 0 : -ky / maxR;
      this.sprint = norm > 0.78;
      this.joyRing.classList.toggle('sprinting', this.sprint);
    };
    const onMove = (e: TouchEvent) => {
      if (this.joyTouchId === null) return;
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (t.identifier === this.joyTouchId) {
          e.preventDefault();
          e.stopPropagation();
          updateFromTouch(t);
          break;
        }
      }
    };
    const onEnd = (e: TouchEvent) => {
      if (this.joyTouchId === null) return;
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === this.joyTouchId) {
          this.joyTouchId = null;
          this.moveX = 0;
          this.moveY = 0;
          this.sprint = false;
          this.joyRing.style.left = '';
          this.joyRing.style.top = '';
          this.joyRing.style.bottom = '';
          this.joyRing.classList.remove('sprinting');
          this.joyKnob.style.transform = 'translate(0px, 0px)';
          break;
        }
      }
    };
    this.joyZone.addEventListener('touchstart', onStart, { passive: false });
    this.joyZone.addEventListener('touchmove', onMove, { passive: false });
    this.joyZone.addEventListener('touchend', onEnd, { passive: true });
    this.joyZone.addEventListener('touchcancel', onEnd, { passive: true });
  }

  private bindLookPad(): void {
    this.lookPad.addEventListener(
      'touchstart',
      (e) => {
        if (e.target !== this.lookPad) return;
        if (this.lookTouchId !== null) return;
        const t = e.changedTouches[0];
        if (!t) return;
        e.preventDefault();
        this.lookTouchId = t.identifier;
        const pt = this.toLocal(t.clientX, t.clientY);
        this.lookLastX = pt.x;
        this.lookLastY = pt.y;
      },
      { passive: false }
    );
    this.lookPad.addEventListener(
      'touchmove',
      (e) => {
        if (this.lookTouchId === null) return;
        for (let i = 0; i < e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          if (t.identifier === this.lookTouchId) {
            e.preventDefault();
            const pt = this.toLocal(t.clientX, t.clientY);
            const dx = pt.x - this.lookLastX;
            const dy = pt.y - this.lookLastY;
            this.lookLastX = pt.x;
            this.lookLastY = pt.y;
            this.callbacks.onLookDelta(dx, dy);
            break;
          }
        }
      },
      { passive: false }
    );
    const end = (e: TouchEvent) => {
      if (this.lookTouchId === null) return;
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === this.lookTouchId) {
          this.lookTouchId = null;
          break;
        }
      }
    };
    this.lookPad.addEventListener('touchend', end, { passive: true });
    this.lookPad.addEventListener('touchcancel', end, { passive: true });
  }

  private bindHold(btn: HTMLButtonElement, onDown: () => void, onUp: () => void): void {
    btn.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        btn.classList.add('pressed');
        this.haptic();
        onDown();
      },
      { passive: false }
    );
    const up = (e: TouchEvent) => {
      e.preventDefault();
      e.stopPropagation();
      btn.classList.remove('pressed');
      onUp();
    };
    btn.addEventListener('touchend', up, { passive: false });
    btn.addEventListener('touchcancel', up, { passive: false });
  }

  private bindTap(btn: HTMLButtonElement, onTap: () => void): void {
    btn.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        btn.classList.add('pressed');
        this.haptic();
        onTap();
      },
      { passive: false }
    );
    const clear = () => btn.classList.remove('pressed');
    btn.addEventListener('touchend', clear, { passive: true });
    btn.addEventListener('touchcancel', clear, { passive: true });
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.detail === 0) onTap();
    });
  }

  private bindButtons(): void {
    this.bindHold(
      this.fireBtn,
      () => this.callbacks.onFireDown(),
      () => this.callbacks.onFireUp()
    );
    this.bindHold(
      this.gasBtn,
      () => { this.throttleInput = 1; },
      () => { if (this.throttleInput > 0) this.throttleInput = 0; }
    );
    this.bindHold(
      this.brakeBtn,
      () => { this.throttleInput = -1; },
      () => { if (this.throttleInput < 0) this.throttleInput = 0; }
    );
    this.bindHold(
      this.jumpBtn,
      () => {
        this.handbrake = true;
        this.callbacks.onJumpOrHandbrakeDown();
      },
      () => {
        this.handbrake = false;
        this.callbacks.onJumpOrHandbrakeUp();
      }
    );
    this.bindTap(this.vehicleBtn, () => this.callbacks.onToggleVehicle());
    this.bindTap(this.interactBtn, () => this.callbacks.onInteract());
    this.bindTap(this.aimBtn, () => this.callbacks.onToggleAim());
    this.bindTap(this.dropBtn, () => this.callbacks.onDropWeapon());
    this.bindTap(this.hornBtn, () => this.callbacks.onHorn());
    this.bindTap(this.smokeBtn, () => this.callbacks.onSmoke());
    this.bindTap(this.nitroBtn, () => this.callbacks.onNitro());
    this.bindTap(this.kissBtn, () => this.callbacks.onKiss());
  }

  public updateContext(ctx: MobileContextState): void {
    if (!this.enabled) return;
    const inVeh = ctx.isDriving || ctx.isRiding;

    this.fireBtn.classList.toggle('hidden', inVeh && !ctx.isTank);
    this.fireBtn.textContent = ctx.isTank ? '💥' : ctx.hasWeapon ? '⚡' : '✊';

    this.gasBtn.classList.toggle('hidden', !ctx.isDriving);
    this.brakeBtn.classList.toggle('hidden', !ctx.isDriving);
    if (!ctx.isDriving && this.throttleInput !== 0) this.throttleInput = 0;

    this.jumpBtn.textContent = ctx.isDriving ? '手刹' : '跳';
    this.jumpBtn.classList.toggle('hidden', ctx.isRiding);

    const showVeh = inVeh || ctx.canBoard;
    this.vehicleBtn.classList.toggle('hidden', !showVeh);
    this.vehicleBtn.textContent = inVeh ? '下车' : '上车';

    this.interactBtn.classList.toggle('hidden', inVeh || !ctx.interactLabel);
    if (ctx.interactLabel) this.interactBtn.textContent = ctx.interactLabel;

    this.aimBtn.classList.toggle('hidden', (inVeh && !ctx.isTank) || !ctx.hasZoomWeapon);
    this.aimBtn.classList.toggle('active', ctx.isZoomActive);

    this.dropBtn.classList.toggle('hidden', inVeh || !ctx.hasWeapon);
    this.hornBtn.classList.toggle('hidden', !ctx.isDriving);
    this.smokeBtn.classList.toggle('hidden', inVeh || ctx.smokeCharges <= 0);
    if (ctx.smokeCharges > 0) this.smokeBtn.textContent = `💨${ctx.smokeCharges}`;
    this.nitroBtn.classList.toggle('hidden', !ctx.isDriving || ctx.nitroCharges <= 0);
    if (ctx.nitroCharges > 0) this.nitroBtn.textContent = `🔥${ctx.nitroCharges}`;
    this.kissBtn.classList.toggle('hidden', inVeh || !ctx.canKiss);
  }
}
