import type { ZoneConfig, ZoneTeleport } from '../types/spatial';
import type { CameraMode } from '../player/CameraRig';
import { NEAR_WATER_IDS, type AlignedDistrictData, type Point2D } from '../world/LibraryDistrictData';
import type { VehicleSnapshot } from '../world/CampusVehicleManager';
import type { MissionHudState, MissionId } from '../world/CampusGameplayManager';
import { WEAPON_DEFS, type WeaponKind } from '../world/CampusWeaponSystem';
import { PLAYABLE_AVATARS, type PlayableAvatarPreset } from '../player/StudentCharacter';
import { CAMPUS_SHOP_POS } from '../world/CampusShopSystem';
import type { DialogueLine, StoryChapterSummary, StoryHudState } from '../world/CampusStoryQuestManager';
import {
  iconBackpack,
  iconBike,
  iconBus,
  iconCamera,
  iconChat,
  iconCheck,
  iconClock,
  iconClose,
  iconCompass,
  iconCopy,
  iconEye,
  iconFlag,
  iconGamepad,
  iconGlobe,
  iconInfo,
  iconLock,
  iconMap,
  iconMenu,
  iconPin,
  iconPlay,
  iconSend,
  iconShield,
  iconSliders,
  iconSparkles,
  iconStar,
  iconTrophy,
  iconTruck,
  iconUser,
  iconVolumeOff,
  iconVolumeOn,
  iconWallet,
  iconZap,
} from './UiIcons';

export type ShopItemId =
  | 'meal'
  | 'coat'
  | 'vest'
  | 'drink'
  | 'smoke'
  | 'water_gun'
  | 'water_sniper'
  | 'rocket_launcher'
  | 'riot_shield'
  | 'megaphone'
  | 'glider'
  | 'gold_supercar'
  | 'campus_tank'
  | 'nitro'
  | 'clear_wanted';

export interface HudCallbacks {
  onStartExplore: (nickname?: string) => void;
  onResumeGame: () => void;
  onToggleCamera: () => CameraMode;
  onSetCameraMode?: (mode: CameraMode) => void;
  onCycleTime: () => string;
  onCycleWeather: () => string;
  onToggleAutoCycle: () => boolean;
  onSwitchAvatar: (preset: PlayableAvatarPreset) => void;
  onBuyArmor: () => void;
  onBuyClearWanted: () => void;
  onBuyShopItem?: (itemId: ShopItemId) => void;
  onToggleMobileControls?: () => boolean;
  onSetLookSensitivity?: (scale: number) => void;
  onSetTouchOpacity?: (alpha: number) => void;
  onFocusStoryQuest?: () => void;
  onResetStoryQuest?: () => void;
  onEmote?: (emote: 'wave' | 'dance' | 'lie' | 'salute' | 'heart') => void;
  onSelectTitle?: (titleId: string) => void;
  onEquipOwnedWeapon?: (weaponId: WeaponKind) => void;
  onUnequipWeapon?: () => void;
  onUseSmoke?: () => void;
  onRecallOwnedVehicle?: (vehId: 'gold_supercar' | 'campus_tank' | 'reindeer_sleigh') => void;
  onToggleSantaSkin?: () => void;
  onTakeScreenshot?: () => void;
  onCycleMission: () => void;
  onSelectMission: (id: MissionId) => void;
  onToggleMute: () => boolean;
  onCycleQuality?: () => string;
  onSetQuality?: (level: 'low' | 'medium' | 'high' | 'ultra') => string;
  onSetCustomWaypoint: (x: number, z: number, label: string) => void;
  onClearCustomWaypoint: () => void;
  onSendChat?: (text: string) => void;
  onTeleport?: (tp: ZoneTeleport) => void;
  onOpenStudio?: () => void;
  onAuthBind?: (username: string, password: string) => Promise<{ ok: boolean; message: string }>;
  onAuthLogin?: (username: string, password: string) => Promise<{ ok: boolean; message: string }>;
  onAuthChangePassword?: (oldPassword: string, newPassword: string) => Promise<{ ok: boolean; message: string }>;
  onAuthLogout?: () => void;
}

export class HudOverlay {
  private hudContainers: HTMLElement[] = [];
  private locationEl: HTMLElement;
  private scoreBadgeEl: HTMLElement;
  private rankBadgeEl: HTMLElement;
  private cashBadgeEl: HTMLElement;
  private onlineBadgeEl: HTMLElement;
  private welcomeOnlineEl: HTMLElement | null = null;
  private welcomeNickInputEl: HTMLInputElement | null = null;
  private wpAuthEl: HTMLElement | null = null;
  private pmAccountCardEl: HTMLElement | null = null;
  private accountUsername: string | null = null;
  private envBadgeEl: HTMLElement;
  private chatBoxEl: HTMLElement;
  private chatListEl: HTMLElement;
  private chatInputEl: HTMLInputElement;
  public isChatFocused = false;
  public isWelcomeOpen = true;
  private areaEl: HTMLElement;
  private speedEl: HTMLElement;
  private vitalsBoxEl: HTMLElement;
  private hpTextEl: HTMLElement;
  private hpFillEl: HTMLElement;
  private armorRowEl: HTMLElement;
  private armorFillEl: HTMLElement;
  private armorTextEl: HTMLElement;
  private weaponPillEl: HTMLElement;
  private mobCashEl: HTMLElement;
  private combatFloatEl: HTMLElement;
  private buffBarEl: HTMLElement;
  private sniperScopeEl: HTMLElement;
  private cameraSegBtns: HTMLButtonElement[] = [];
  private qualitySegBtns: HTMLButtonElement[] = [];
  private avatarBtns: HTMLButtonElement[] = [];
  private welcomeAvatarBtns: HTMLButtonElement[] = [];
  private muteSwitchEl: HTMLButtonElement;
  private mobileSwitchEl: HTMLButtonElement;
  private topQualityBtn: HTMLButtonElement | null = null;
  private backpackBtn: HTMLButtonElement;
  private backpackEl: HTMLElement;
  private backpackCashEl: HTMLElement;
  private backpackOwnedEl: HTMLElement;
  private backpackClearBtn: HTMLButtonElement;
  private backpackClearDescEl: HTMLElement;
  public isBackpackOpen = false;
  private statsEl: HTMLElement;
  private shopEl: HTMLElement;
  private shopCashEl: HTMLElement;
  private supplyCashEl: HTMLElement | null = null;
  private rankPopoverEl: HTMLElement;
  private rankBodyEl: HTMLElement;
  private emoteBarEl: HTMLElement;
  private photoPillEl: HTMLElement;
  private armoryBodyEl: HTMLElement | null = null;
  public isRankOpen = false;
  public isEmoteOpen = false;
  public isPhotoMode = false;
  public isShopOpen = false;
  private lastWantedLevel = 0;
  private lastCashValue = 50;
  private lastBackpackOpts: {
    ownedWeapons: ('water_gun' | 'water_sniper' | 'rocket_launcher' | 'megaphone' | 'riot_shield')[];
    carriedPickups: WeaponKind[];
    ownedVehicles: ('gold_supercar' | 'campus_tank' | 'reindeer_sleigh')[];
    hasGlider: boolean;
    hasSantaPack: boolean;
    currentAvatarId?: string;
    equippedWeaponKind?: string | null;
    smokeCharges?: number;
    nitroCharges?: number;
  } = {
    ownedWeapons: [],
    carriedPickups: [],
    ownedVehicles: [],
    hasGlider: false,
    hasSantaPack: false,
    currentAvatarId: 'campus-student',
    equippedWeaponKind: null,
    smokeCharges: 0,
    nitroCharges: 0,
  };
  private dialogueEl: HTMLElement;
  private dlgAvatarEl: HTMLElement;
  private dlgNameEl: HTMLElement;
  private dlgRoleEl: HTMLElement;
  private dlgTextEl: HTMLElement;
  private dlgActionsEl: HTMLElement;
  public isDialogueOpen = false;
  private dialogueLines: DialogueLine[] = [];
  private dialogueIdx = 0;
  private dialogueFinishCb: ((accepted: boolean) => void) | null = null;
  private storyClearEl: HTMLElement;
  private storyClearTimer: number | null = null;
  private pmStoryBodyEl: HTMLElement;
  private lastRankText = '';
  private lastBuffKey = '';
  private speedFlashEl: HTMLElement;
  private speedFlashTimer: number | null = null;
  private menuBtn: HTMLButtonElement;
  private fullMapEl: HTMLElement;
  private fullMapCanvas: HTMLCanvasElement;
  private fullMapCtx: CanvasRenderingContext2D;
  public isFullMapOpen = false;
  private pauseEl: HTMLElement;
  public isPauseMenuOpen = false;
  private missionBannerEl: HTMLElement;
  private wantedBarEl: HTMLElement;
  private redAlertEl: HTMLElement;
  private redAlertTimer: number | null = null;
  private redAlertVignetteEl: HTMLElement;
  private toastEl: HTMLElement;
  private interactEl: HTMLElement;
  private crosshairEl: HTMLElement;
  private vignetteEl: HTMLElement;
  private vignetteTimer: number | null = null;
  private hitConfirmTimer: number | null = null;
  private welcomeEl: HTMLElement;
  private minimapCtx: CanvasRenderingContext2D;
  private minimapCanvas: HTMLCanvasElement;
  private baseMapCanvas: HTMLCanvasElement;
  private baseMapBounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  private toastTimer: number | null = null;
  private lastInteractHtml: string | null = null;
  private lastInteractDriving = false;
  private lastMissionHtml = '';
  private lastMissionHidden = true;
  private lastWantedText = '';
  private lastWantedHidden = true;
  private lastScoreText = '';
  private lastCashText = '';
  private lastStatsText = '';
  private lastEnvText = '';
  private lastSpeedText = '';
  private lastLocationText = '';
  private lastVitalsKey = '';

  constructor(
    private readonly zone: ZoneConfig,
    private readonly district: AlignedDistrictData,
    private readonly callbacks: HudCallbacks
  ) {
    const root = document.body;
    const spanX = Math.round(zone.bounds.maxX - zone.bounds.minX);
    const spanZ = Math.round(zone.bounds.maxZ - zone.bounds.minZ);
    const copyQq = () => {
      void navigator.clipboard?.writeText('664057505').catch(() => {});
      this.showToast('已复制交流 Q 群号：664057505');
    };

    // 左上角超精简轻盈状态胶囊（仅保留关键信息：在线、饭卡、排名、位置、Q群）
    const topLeft = document.createElement('div');
    topLeft.className = 'hud-top-left';
    topLeft.innerHTML = `
      <div class="hud-card compact">
        <div class="brand-title">
          <span class="online-pill" id="hud-online"><span class="online-dot"></span>1</span>
          <span class="stat-chip cash-pill" id="hud-cash">${iconWallet('ico-xs')}<span>¥50</span></span>
          <span class="stat-chip rank-pill" id="hud-rank">${iconGlobe('ico-xs')}<span>#486</span></span>
          <span class="stat-chip score-pill hidden" id="hud-score">${iconStar('ico-xs')}<span>0</span></span>
          <span class="hud-vsep"></span>
          <span class="location-badge">${iconPin('ico-xs')}<span id="hud-location">中心图书馆广场</span></span>
          <span class="env-badge hidden"><span id="hud-env">10:30</span></span>
          <span class="hud-vsep"></span>
          <button class="qq-group-badge" id="hud-qq-group" title="点击复制Q群号">${iconCopy('ico-xs')}<span>Q群 664057505</span></button>
        </div>
      </div>
    `;
    root.appendChild(topLeft);
    this.hudContainers.push(topLeft);
    this.locationEl = topLeft.querySelector('#hud-location')!;
    this.rankBadgeEl = topLeft.querySelector('#hud-rank')!;
    this.scoreBadgeEl = topLeft.querySelector('#hud-score')!;
    this.cashBadgeEl = topLeft.querySelector('#hud-cash')!;
    this.onlineBadgeEl = topLeft.querySelector('#hud-online')!;
    this.envBadgeEl = topLeft.querySelector('#hud-env')!;
    topLeft.querySelector('#hud-qq-group')?.addEventListener('click', (e) => {
      e.stopPropagation();
      copyQq();
    });

    // 轻量校园公屏聊天框（支持电脑端 Enter 与手机端显式「发送」按钮，彻底解决手机无法发送消息问题）
    this.chatBoxEl = document.createElement('div');
    this.chatBoxEl.className = 'hud-chat-box';
    this.chatBoxEl.innerHTML = `
      <div class="hud-chat-list" id="hud-chat-list"></div>
      <div class="hud-chat-input-wrap">
        <input id="hud-chat-input" type="text" maxlength="80" enterkeyhint="send" placeholder="校园公屏聊天…" autocomplete="off" />
        <button id="hud-chat-send" class="hud-chat-send" type="button" aria-label="发送消息">${iconSend('ico-xs')}<span>发送</span></button>
        <button id="hud-chat-close" class="hud-chat-close" type="button" aria-label="关闭聊天">${iconClose('ico-xs')}</button>
      </div>
    `;
    root.appendChild(this.chatBoxEl);
    this.hudContainers.push(this.chatBoxEl);
    this.chatListEl = this.chatBoxEl.querySelector('#hud-chat-list')!;
    this.chatInputEl = this.chatBoxEl.querySelector('#hud-chat-input')!;
    const chatSendBtn = this.chatBoxEl.querySelector('#hud-chat-send') as HTMLButtonElement;
    const chatCloseBtn = this.chatBoxEl.querySelector('#hud-chat-close') as HTMLButtonElement;

    const submitChatMessage = () => {
      const text = this.chatInputEl.value.trim();
      this.chatInputEl.value = '';
      if (text) {
        this.callbacks.onSendChat?.(text);
      }
      this.chatInputEl.blur();
      document.body.classList.remove('mobile-chat-open');
    };

    // 阻止点击发送按钮时输入框先触发 blur 导致手机端聊天框关闭吞掉点击！
    chatSendBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    chatSendBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    chatSendBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      submitChatMessage();
    });
    chatCloseBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    chatCloseBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.chatInputEl.blur();
      document.body.classList.remove('mobile-chat-open');
    });

    this.chatInputEl.addEventListener('focus', () => {
      this.isChatFocused = true;
      this.chatBoxEl.classList.add('focused');
      document.exitPointerLock?.();
    });
    this.chatInputEl.addEventListener('blur', () => {
      this.isChatFocused = false;
      this.chatBoxEl.classList.remove('focused');
    });
    this.chatInputEl.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        submitChatMessage();
      } else if (e.key === 'Escape') {
        this.chatInputEl.value = '';
        this.chatInputEl.blur();
        document.body.classList.remove('mobile-chat-open');
      }
    });

    // 右上角极简栏：仅保留关键入口（手机端：💬 聊天 + 🎒 背包 + ☰ 菜单；电脑端：🎒 背包 + ☰ 菜单，其余全收进菜单）
    const topRight = document.createElement('div');
    topRight.className = 'hud-top-right';

    const modeRow = document.createElement('div');
    modeRow.className = 'mode-row';

    const chatBtn = document.createElement('button');
    chatBtn.className = 'hud-btn hud-btn-chat';
    chatBtn.type = 'button';
    chatBtn.innerHTML = `${iconChat('ico-sm')}`;
    chatBtn.title = '校园公屏聊天';
    chatBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleMobileChat();
    });

    this.backpackBtn = document.createElement('button');
    this.backpackBtn.className = 'hud-btn hud-btn-backpack';
    this.backpackBtn.type = 'button';
    this.backpackBtn.innerHTML = `${iconBackpack('ico-sm')}<span>背包</span>`;
    this.backpackBtn.title = '查看已购装备与快速购买/消星 (I)';
    this.backpackBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleBackpack();
    });

    this.menuBtn = document.createElement('button');
    this.menuBtn.className = 'hud-btn hud-btn-menu';
    this.menuBtn.type = 'button';
    this.menuBtn.innerHTML = `${iconMenu('ico-sm')}<span>菜单</span>`;
    this.menuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.togglePauseMenu();
    });

    modeRow.append(chatBtn, this.backpackBtn, this.menuBtn);
    topRight.appendChild(modeRow);

    // 独立「🎒 背包」快捷抽屉弹窗（菜单外直达：已购装备一键装备/召唤 + 快速购买与一键消星）
    this.backpackEl = document.createElement('div');
    this.backpackEl.className = 'backpack-overlay hidden';
    this.backpackEl.innerHTML = `
      <div class="backpack-card">
        <div class="backpack-header">
          <div class="fm-head-left">
            <div class="fm-icon-badge">${iconBackpack()}</div>
            <div>
              <div class="shop-title">我的背包</div>
              <div class="shop-sub">已购装备一键使用 · 快捷补给与消星</div>
            </div>
          </div>
          <div class="shop-header-right">
            <span class="shop-balance" id="bp-cash">余额 ¥50</span>
            <button class="hud-btn primary-pill" id="bp-close-btn">${iconClose('ico-xs')}<span>关闭</span></button>
          </div>
        </div>

        <div class="bp-section">
          <div class="bp-sec-title"><span>我的已购与随身物资</span><span>点击直接装备 / 召唤</span></div>
          <div class="bp-owned-body" id="bp-owned-body"></div>
        </div>

        <div class="bp-section">
          <div class="bp-sec-title"><span>快速消星与应急补给</span><span>刷饭卡立即生效</span></div>
          <button class="bp-clear-banner" id="bp-clear-wanted" type="button">
            <span class="sc-ico coral">${iconFlag('ico-sm')}</span>
            <div class="bp-cb-info">
              <strong>📞 找导员求情消星</strong>
              <span id="bp-clear-desc">当前无通缉 · 解除 1~2 星保卫处追查</span>
            </div>
            <span class="bp-price">¥50</span>
          </button>
          <div class="bp-quick-grid">
            <button class="bp-q-item" data-bp-buy="meal" type="button">
              <div class="bp-q-top"><span>🍢 冰红茶烤肠</span><strong>¥15</strong></div>
              <div class="bp-q-desc">回血 +60 HP</div>
            </button>
            <button class="bp-q-item" data-bp-buy="coat" type="button">
              <div class="bp-q-top"><span>🧥 加厚羽绒服</span><strong>¥30</strong></div>
              <div class="bp-q-desc">护甲 +50 AP</div>
            </button>
            <button class="bp-q-item" data-bp-buy="drink" type="button">
              <div class="bp-q-top"><span>⚡ 功能饮料</span><strong>¥25</strong></div>
              <div class="bp-q-desc">30s 移速 +40%</div>
            </button>
            <button class="bp-q-item" data-bp-buy="smoke" type="button">
              <div class="bp-q-top"><span>💨 战术烟雾弹</span><strong>¥45</strong></div>
              <div class="bp-q-desc">阻断追捕视线</div>
            </button>
            <button class="bp-q-item" data-bp-buy="nitro" type="button">
              <div class="bp-q-top"><span>🔥 氮气加速瓶</span><strong>¥65</strong></div>
              <div class="bp-q-desc">驾车 5s 爆速</div>
            </button>
            <button class="bp-q-item" data-bp-buy="vest" type="button">
              <div class="bp-q-top"><span>🦺 防弹背心</span><strong>¥80</strong></div>
              <div class="bp-q-desc">护甲拉满 100</div>
            </button>
          </div>
        </div>
      </div>
    `;
    root.appendChild(this.backpackEl);
    this.backpackCashEl = this.backpackEl.querySelector('#bp-cash')!;
    this.backpackOwnedEl = this.backpackEl.querySelector('#bp-owned-body')!;
    this.backpackClearBtn = this.backpackEl.querySelector('#bp-clear-wanted')!;
    this.backpackClearDescEl = this.backpackEl.querySelector('#bp-clear-desc')!;
    this.backpackEl.querySelector('#bp-close-btn')!.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleBackpack(false);
      this.callbacks.onResumeGame();
    });
    this.backpackEl.addEventListener('click', (e) => {
      if (e.target === this.backpackEl) {
        this.toggleBackpack(false);
        this.callbacks.onResumeGame();
      }
    });
    this.backpackClearBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onBuyClearWanted();
    });
    this.backpackEl.querySelectorAll<HTMLButtonElement>('[data-bp-buy]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.dataset.bpBuy as ShopItemId;
        this.callbacks.onBuyShopItem?.(id);
      });
    });

    // 可折叠「校园风云榜」浮层
    this.rankPopoverEl = document.createElement('div');
    this.rankPopoverEl.className = 'rank-popover hidden';
    this.rankPopoverEl.innerHTML = `
      <div class="rp-head"><span>🏆 校园风云榜</span><button class="soft-btn" id="rp-close">收起</button></div>
      <div id="rp-body"></div>
    `;
    root.appendChild(this.rankPopoverEl);
    this.rankBodyEl = this.rankPopoverEl.querySelector('#rp-body')!;
    this.rankPopoverEl.querySelector('#rp-close')!.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleRankPopover(false);
    });

    // 动作表情轮盘条（B 键）
    this.emoteBarEl = document.createElement('div');
    this.emoteBarEl.className = 'emote-bar hidden';
    this.emoteBarEl.innerHTML = `
      <button class="emote-btn" data-emote="wave">👋 挥手</button>
      <button class="emote-btn" data-emote="dance">💃 蹦迪</button>
      <button class="emote-btn" data-emote="lie">🛌 躺平</button>
      <button class="emote-btn" data-emote="salute">🫡 敬礼</button>
      <button class="emote-btn" data-emote="heart">💖 比心</button>
    `;
    root.appendChild(this.emoteBarEl);
    this.emoteBarEl.querySelectorAll<HTMLButtonElement>('[data-emote]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const em = btn.dataset.emote as 'wave' | 'dance' | 'lie' | 'salute' | 'heart';
        this.callbacks.onEmote?.(em);
        this.toggleEmoteBar(false);
      });
    });

    // 纯净拍照模式浮条（P 键）
    this.photoPillEl = document.createElement('div');
    this.photoPillEl.className = 'photo-pill hidden';
    this.photoPillEl.innerHTML = `
      <span>📷 纯净拍照模式</span>
      <button id="photo-save-btn">保存截图</button>
      <button class="alt" id="photo-exit-btn">退出 (P)</button>
    `;
    root.appendChild(this.photoPillEl);
    this.photoPillEl.querySelector('#photo-save-btn')!.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onTakeScreenshot?.();
    });
    this.photoPillEl.querySelector('#photo-exit-btn')!.addEventListener('click', (e) => {
      e.stopPropagation();
      this.togglePhotoMode(false);
    });

    this.wantedBarEl = document.createElement('div');
    this.wantedBarEl.className = 'hud-wanted-bar hidden';
    topRight.appendChild(this.wantedBarEl);

    this.missionBannerEl = document.createElement('div');
    this.missionBannerEl.className = 'hud-mission-banner hidden';
    root.appendChild(this.missionBannerEl);
    this.hudContainers.push(this.missionBannerEl);

    root.appendChild(topRight);
    this.hudContainers.push(topRight);

    // 左下角紧凑雷达小地图 + 极简血量护甲状态栏（移除冗余动作按键教程！）
    const bottomLeft = document.createElement('div');
    bottomLeft.className = 'hud-bottom-left';
    bottomLeft.innerHTML = `
      <div class="minimap-shell">
        <div class="minimap-wrap" title="点击打开全屏校园大地图 (Tab)">
          <canvas class="minimap-canvas" width="200" height="172"></canvas>
          <div class="minimap-north">N</div>
        </div>
        <div class="coords-bar">
          <span class="coords-area" id="hud-area">中心图书馆广场</span>
          <span class="coords-speed" id="hud-speed">0 km/h</span>
        </div>
      </div>
      <div class="vitals-box" id="hud-vitals">
        <div class="combat-float-layer" id="hud-combat-float"></div>
        <div class="armor-row hidden" id="hud-armor-row">
          <span class="armor-label">AP</span>
          <div class="hp-track"><div class="armor-fill" id="hud-armor-fill" style="width:0%"></div></div>
          <span class="hp-val" id="hud-armor-text">0/100</span>
        </div>
        <div class="hp-row">
          <span class="hp-label">HP</span>
          <div class="hp-track"><div class="hp-fill" id="hud-hp-fill" style="width:100%"></div></div>
          <span class="hp-val" id="hud-hp-text">100/100</span>
        </div>
        <div class="weapon-row">
          <span class="weapon-pill" id="hud-weapon-pill">✊ 空手（攻 18）</span>
        </div>
        <div class="mob-cash-mini" id="hud-mob-cash">¥50</div>
        <div class="buff-bar hidden" id="hud-buff-bar"></div>
      </div>
    `;
    root.appendChild(bottomLeft);
    this.hudContainers.push(bottomLeft);
    this.minimapCanvas = bottomLeft.querySelector('canvas')!;
    this.minimapCtx = this.minimapCanvas.getContext('2d')!;
    this.areaEl = bottomLeft.querySelector('#hud-area')!;
    this.speedEl = bottomLeft.querySelector('#hud-speed')!;
    bottomLeft.querySelector('.minimap-wrap')!.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleFullMap(true);
    });
    this.vitalsBoxEl = bottomLeft.querySelector('#hud-vitals')!;
    this.hpTextEl = bottomLeft.querySelector('#hud-hp-text')!;
    this.hpFillEl = bottomLeft.querySelector('#hud-hp-fill')!;
    this.armorRowEl = bottomLeft.querySelector('#hud-armor-row')!;
    this.armorFillEl = bottomLeft.querySelector('#hud-armor-fill')!;
    this.armorTextEl = bottomLeft.querySelector('#hud-armor-text')!;
    this.weaponPillEl = bottomLeft.querySelector('#hud-weapon-pill')!;
    this.mobCashEl = bottomLeft.querySelector('#hud-mob-cash')!;
    this.combatFloatEl = bottomLeft.querySelector('#hud-combat-float')!;
    this.buffBarEl = bottomLeft.querySelector('#hud-buff-bar')!;

    this.crosshairEl = document.createElement('div');
    this.crosshairEl.className = 'crosshair';
    root.appendChild(this.crosshairEl);

    this.sniperScopeEl = document.createElement('div');
    this.sniperScopeEl.className = 'sniper-scope hidden';
    this.sniperScopeEl.innerHTML = `<div class="scope-ring"><span class="scope-h"></span><span class="scope-v"></span><span class="scope-dot"></span><div class="scope-readout hidden" id="scope-readout"></div></div>`;
    root.appendChild(this.sniperScopeEl);

    this.vignetteEl = document.createElement('div');
    this.vignetteEl.className = 'damage-vignette';
    root.appendChild(this.vignetteEl);

    this.redAlertVignetteEl = document.createElement('div');
    this.redAlertVignetteEl.className = 'red-alert-vignette hidden';
    root.appendChild(this.redAlertVignetteEl);

    this.redAlertEl = document.createElement('div');
    this.redAlertEl.className = 'global-red-alert hidden';
    this.redAlertEl.innerHTML = `<div class="gra-title" id="gra-title">红色通缉警报</div><div class="gra-detail" id="gra-detail"></div>`;
    root.appendChild(this.redAlertEl);

    this.speedFlashEl = document.createElement('div');
    this.speedFlashEl.className = 'speed-flash';
    root.appendChild(this.speedFlashEl);

    // 全屏交互式校园全景大地图弹窗（Tab 开启）
    this.fullMapEl = document.createElement('div');
    this.fullMapEl.className = 'fullmap-overlay hidden';
    this.fullMapEl.innerHTML = `
      <div class="fullmap-card">
        <div class="fullmap-header">
          <div class="fm-head-left">
            <div class="fm-icon-badge">${iconMap()}</div>
            <div>
              <div class="fullmap-title">校园全景实景地图</div>
              <div class="fullmap-sub">${spanX}m × ${spanZ}m · 点击任意位置设置紫色 3D 导航光柱</div>
            </div>
          </div>
          <div class="fullmap-actions">
            <button class="hud-btn" id="fm-clear-btn">清除标记</button>
            <button class="hud-btn primary-pill" id="fm-close-btn">${iconClose('ico-xs')}<span>关闭</span></button>
          </div>
        </div>
        <canvas class="fullmap-canvas" width="900" height="540"></canvas>
        <div class="fullmap-legend">
          <span><i style="background:#38bdf8"></i>当前位置</span>
          <span><i style="background:#a855f7"></i>导航标记</span>
          <span><i style="background:#f59e0b"></i>任务目标</span>
          <span><i style="background:#10b981"></i>校巴站</span>
          <span><i style="background:#0ea5e9"></i>环线公交</span>
          <span><i style="background:#eab308"></i>美团骑手</span>
          <span><i style="background:#f43f5e"></i>京东骑手</span>
          <span><i style="background:#ef4444"></i>保卫处</span>
          <span><i style="background:#d99a54"></i>湖上桥梁</span>
        </div>
      </div>
    `;
    root.appendChild(this.fullMapEl);
    this.fullMapCanvas = this.fullMapEl.querySelector('canvas')!;
    this.fullMapCtx = this.fullMapCanvas.getContext('2d')!;
    this.fullMapEl.querySelector('#fm-close-btn')!.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleFullMap(false);
    });
    this.fullMapEl.querySelector('#fm-clear-btn')!.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onClearCustomWaypoint();
    });
    this.fullMapEl.addEventListener('click', (e) => {
      if (e.target === this.fullMapEl) this.toggleFullMap(false);
    });
    this.fullMapCanvas.addEventListener('click', (e) => {
      e.stopPropagation();
      const rect = this.fullMapCanvas.getBoundingClientRect();
      let u: number;
      let v: number;
      if (document.documentElement.classList.contains('force-landscape')) {
        // body 顺时针旋转 90° 后：物理 clientY 对应逻辑 X (u)，物理 rect.right - clientX 对应逻辑 Y (v)
        u = (e.clientY - rect.top) / Math.max(1, rect.height);
        v = (rect.right - e.clientX) / Math.max(1, rect.width);
      } else {
        u = (e.clientX - rect.left) / Math.max(1, rect.width);
        v = (e.clientY - rect.top) / Math.max(1, rect.height);
      }
      u = Math.max(0, Math.min(1, u));
      v = Math.max(0, Math.min(1, v));
      const b = this.zone.bounds;
      const pad = 26;
      const wx = b.minX - pad + u * (b.maxX - b.minX + pad * 2);
      const wz = b.minZ - pad + v * (b.maxZ - b.minZ + pad * 2);
      let label = '自定义导航点';
      let bestD = 38;
      for (const bld of this.district.buildings) {
        if (!bld.name) continue;
        const d = Math.hypot(bld.center[0] - wx, bld.center[1] - wz);
        if (d < bestD) { bestD = d; label = bld.name; }
      }
      for (const poi of this.district.pois) {
        if (!poi.name) continue;
        const d = Math.hypot(poi.pos[0] - wx, poi.pos[1] - wz);
        if (d < bestD) { bestD = d; label = poi.name; }
      }
      this.callbacks.onSetCustomWaypoint(wx, wz, label);
    });

    this.toastEl = document.createElement('div');
    this.toastEl.className = 'hud-toast';
    root.appendChild(this.toastEl);

    this.interactEl = document.createElement('div');
    this.interactEl.className = 'hud-interact-prompt';
    root.appendChild(this.interactEl);
    this.hudContainers.push(this.interactEl);

    // ==================== 实时 3D 环绕航拍 · 左侧悬浮轻盈主菜单 ====================
    this.welcomeEl = document.createElement('div');
    this.welcomeEl.className = 'welcome-overlay';
    this.welcomeEl.innerHTML = `
      <div class="welcome-scrim"></div>
      <div class="welcome-panel">
        <div class="wp-top">
          <span class="wp-kicker">${iconSparkles('ico-xs')}<span>3D 青春开放世界</span></span>
          <span class="online-pill" id="wp-online"><span class="online-dot"></span>1 人在线</span>
        </div>
        <h1 class="game-title">校园风云</h1>
        <p class="subtitle">自由漫步、骑行驾车、探索楼宇与好友联机互动</p>

        <div class="wp-field">
          <label for="mp-nickname-input">联机昵称</label>
          <input id="mp-nickname-input" type="text" maxlength="12" placeholder="输入昵称，留空自动分配" autocomplete="off" />
        </div>

        <div class="wp-field">
          <label>主角形象</label>
          <div class="wp-avatars" id="wp-avatars"></div>
        </div>

        <button class="start-btn" id="start-explore-btn">
          ${iconPlay('ico-sm')}
          <span>进入校园</span>
        </button>

        <div class="wp-auth-wrap" id="wp-auth-wrap"></div>
      </div>

      <button class="welcome-community" id="wp-qq-btn" title="点击复制 Q 群号">
        ${iconInfo('ico-sm')}
        <span>问题或讨论 · <strong>Q群 664057505</strong></span>
        ${iconCopy('ico-xs')}
      </button>
    `;
    root.appendChild(this.welcomeEl);
    this.welcomeOnlineEl = this.welcomeEl.querySelector('#wp-online');

    const wpAvatarWrap = this.welcomeEl.querySelector('#wp-avatars')!;
    PLAYABLE_AVATARS.forEach((preset, idx) => {
      const btn = document.createElement('button');
      btn.className = idx === 0 ? 'wp-avatar-chip active' : 'wp-avatar-chip';
      btn.dataset.avatarId = preset.id;
      btn.textContent = preset.label;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.callbacks.onSwitchAvatar(preset);
      });
      wpAvatarWrap.appendChild(btn);
      this.welcomeAvatarBtns.push(btn);
    });

    this.welcomeEl.querySelector('#wp-qq-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      copyQq();
    });

    const nickInput = this.welcomeEl.querySelector('#mp-nickname-input') as HTMLInputElement;
    this.welcomeNickInputEl = nickInput;
    this.wpAuthEl = this.welcomeEl.querySelector('#wp-auth-wrap');
    try {
      const saved = localStorage.getItem('ujs_nickname');
      if (saved) nickInput.value = saved;
    } catch { /* ignore */ }
    nickInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        (this.welcomeEl.querySelector('#start-explore-btn') as HTMLButtonElement).click();
      }
    });

    this.welcomeEl.querySelector('#start-explore-btn')!.addEventListener('click', () => {
      const nick = nickInput.value.trim().slice(0, 12);
      if (nick) {
        try { localStorage.setItem('ujs_nickname', nick); } catch { /* ignore */ }
      }
      this.hideWelcome();
      this.callbacks.onStartExplore(nick || undefined);
    });

    // ==================== 主机级左侧分页 Esc 暂停与设置菜单 ====================
    this.pauseEl = document.createElement('div');
    this.pauseEl.className = 'pause-overlay hidden';
    this.pauseEl.innerHTML = `
      <div class="pause-shell">
        <aside class="pause-nav">
          <div class="pn-brand">
            <span class="brand-mark">${iconSparkles('ico-sm')}</span>
            <div>
              <div class="pn-title">校园风云</div>
              <div class="pn-sub">暂停菜单</div>
            </div>
          </div>
          <nav class="pn-tabs" role="tablist">
            <button class="pn-tab active" data-tab="mission">${iconFlag('ico-sm')}<span>校园任务</span></button>
            <button class="pn-tab" data-tab="avatar">${iconUser('ico-sm')}<span>形象与账号</span></button>
            <button class="pn-tab" data-tab="settings">${iconSliders('ico-sm')}<span>画面与设置</span></button>
            <button class="pn-tab" data-tab="about">${iconInfo('ico-sm')}<span>关于与社区</span></button>
          </nav>
          <div class="pn-quick-tools">
            <button class="pn-qbtn" id="pm-open-map" type="button">${iconMap('ico-xs')}<span>大地图</span></button>
            <button class="pn-qbtn" id="pm-open-rank" type="button">${iconTrophy('ico-xs')}<span>风云榜</span></button>
            <button class="pn-qbtn" id="pm-open-emote" type="button"><span>🎭</span><span>动作</span></button>
            <button class="pn-qbtn" id="pm-open-photo" type="button">${iconCamera('ico-xs')}<span>拍照</span></button>
          </div>
          <button class="pn-resume" id="pm-resume-btn">
            ${iconPlay('ico-xs')}
            <span>继续游玩</span>
          </button>
        </aside>

        <section class="pause-content">
          <!-- Tab 1: 校园任务 -->
          <div class="pn-pane active" data-pane="mission">
            <div class="pane-head">
              <h2>校园任务与挑战</h2>
              <p>推进核心主线，或切换轻松有趣的旁支玩法赚取饭卡零花钱</p>
            </div>
            <div class="story-card">
              <div class="story-card-head">
                <span class="story-tag">${iconTrophy('ico-xs')}<span>核心主线 · 助力母校登顶世界第一</span></span>
                <div class="story-actions">
                  <button class="soft-btn primary" id="pm-story-focus">追踪主线</button>
                  <button class="soft-btn" id="pm-story-reset">重置进度</button>
                </div>
              </div>
              <div id="pm-story-body" class="pm-story-body"></div>
            </div>

            <div class="pane-sec-title">旁支玩法（挣饭卡钱买武器 / 坦克）</div>
            <div class="mission-grid">
              <button class="mission-card" data-mission="campus_delivery">
                <span class="mc-ico amber">${iconBike('ico-sm')}</span>
                <div><strong>校园闪送 <span class="mc-pay">¥40~80/单</span></strong><span>10 处点位连环送外卖</span></div>
              </button>
              <button class="mission-card" data-mission="parcel_express">
                <span class="mc-ico mint">${iconTruck('ico-sm')}</span>
                <div><strong>驿站加急快递 <span class="mc-pay">¥260</span></strong><span>150s 送达 4 站大件包裹</span></div>
              </button>
              <button class="mission-card" data-mission="campus_taxi">
                <span class="mc-ico sky">${iconBus('ico-sm')}</span>
                <div><strong>校园顺风车 <span class="mc-pay">¥65~115/单</span></strong><span>驾车接送同学赚高额车费</span></div>
              </button>
              <button class="mission-card" data-mission="speed_circuit">
                <span class="mc-ico coral">${iconFlag('ico-sm')}</span>
                <div><strong>环校竞速赛 <span class="mc-pay">¥170~320</span></strong><span>120s 穿越 6 道赛道门</span></div>
              </button>
              <button class="mission-card" data-mission="rush_8am">
                <span class="mc-ico sky">${iconZap('ico-sm')}</span>
                <div><strong>早八冲刺 <span class="mc-pay">¥65~120</span></strong><span>90s 抢占 2F 靠窗座位</span></div>
              </button>
              <button class="mission-card" data-mission="bus_driver">
                <span class="mc-ico mint">${iconBus('ico-sm')}</span>
                <div><strong>校巴老司机 <span class="mc-pay">¥240</span></strong><span>1 路环线准点接送 4 站</span></div>
              </button>
              <button class="mission-card" data-mission="photo_tour">
                <span class="mc-ico violet">${iconCamera('ico-sm')}</span>
                <div><strong>校园打卡 <span class="mc-pay">¥220</span></strong><span>集齐 5 大校园地标光环</span></div>
              </button>
            </div>
            <div class="mission-footer">
              <button class="soft-btn" data-mission="none">${iconCompass('ico-xs')}<span>切回自由漫游</span></button>
              <span class="pause-stats" id="pm-stats">最高测速：0 km/h · 闪送完成：0 单</span>
            </div>
          </div>

          <!-- Tab 2: 形象与补给 -->
          <div class="pn-pane" data-pane="avatar">
            <div class="pane-head">
              <h2>形象与校园补给</h2>
              <p>随时切换角色外观、绑定云端账号保护资产，或快速补充装备</p>
            </div>
            <div class="account-card" id="pm-account-card"></div>
            <div class="pane-sec-title">选择主角形象</div>
            <div class="avatar-grid" id="pm-avatars"></div>

            <div class="pane-sec-title">
              <span>快速补给（饭卡）</span>
              <span class="supply-balance" id="pm-supply-cash">当前余额 ¥50</span>
            </div>
            <div class="supply-grid">
              <button class="supply-card" id="pm-buy-armor">
                <span class="sc-ico sky">${iconShield('ico-sm')}</span>
                <div class="sc-info">
                  <strong>加厚羽绒服</strong>
                  <span>护甲 +50（上限 100）</span>
                </div>
                <span class="sc-price">¥30</span>
              </button>
              <button class="supply-card" id="pm-buy-clear">
                <span class="sc-ico coral">${iconFlag('ico-sm')}</span>
                <div class="sc-info">
                  <strong>找导员求情</strong>
                  <span>解除 1~2 星保卫处追查</span>
                </div>
                <span class="sc-price">¥50</span>
              </button>
            </div>
            <div class="info-note">${iconTruck('ico-xs')}<span>提示：高压水枪、防暴盾、大喇叭、狙击、火箭筒、滑翔翼、黄金超跑与重装坦克均为「电气学院北侧 · 补给餐车」专供，购后自动存档！</span></div>
            <div class="pane-sec-title"><span>我的装备库、车库与荣誉称号</span><span>自动本地存档</span></div>
            <div id="pm-armory-body"></div>
          </div>

          <!-- Tab 3: 画面与设置（移除天气/天色手动切换） -->
          <div class="pn-pane" data-pane="settings">
            <div class="pane-head">
              <h2>画面与系统设置</h2>
              <p>根据设备性能调整画质与操作偏好，立即生效</p>
            </div>

            <div class="setting-list">
              <div class="setting-row" id="pm-gpu-row" style="background:rgba(16,185,129,0.08);border:1px solid rgba(16,185,129,0.28);border-radius:12px;padding:10px 14px;margin-bottom:4px;">
                <div class="sr-meta">
                  <strong id="pm-gpu-title" style="color:#047857;">⚡ GPU 硬件加速渲染已启用 · WebGL2</strong>
                  <span id="pm-gpu-desc">正在检测显卡型号…</span>
                </div>
              </div>

              <div class="setting-row">
                <div class="sr-meta">
                  <strong>${iconSliders('ico-xs')}<span>渲染画质</span></strong>
                  <span id="pm-quality-desc">标准 · 均衡流畅推荐 · 柔和阴影 / 微风草动 / 波光湖面</span>
                </div>
                <div class="seg-control" id="pm-quality-seg">
                  <button class="seg-btn" data-quality="low">流畅</button>
                  <button class="seg-btn active" data-quality="medium">标准</button>
                  <button class="seg-btn" data-quality="high">高清</button>
                  <button class="seg-btn" data-quality="ultra">极高</button>
                </div>
              </div>

              <div class="setting-row">
                <div class="sr-meta">
                  <strong>${iconEye('ico-xs')}<span>摄像机视角</span></strong>
                  <span>快捷键 <kbd>V</kbd> 可随时在第一/第三人称间切换</span>
                </div>
                <div class="seg-control" id="pm-cam-seg">
                  <button class="seg-btn active" data-cam="third">第三人称</button>
                  <button class="seg-btn" data-cam="first">第一人称</button>
                </div>
              </div>

              <div class="setting-row">
                <div class="sr-meta">
                  <strong>${iconVolumeOn('ico-xs')}<span>校园音效与引擎声</span></strong>
                  <span>快捷键 <kbd>M</kbd> 一键静音或开启</span>
                </div>
                <button class="toggle-switch on" id="pm-mute-switch" role="switch" aria-checked="true">
                  <span class="ts-knob"></span>
                </button>
              </div>

              <div class="setting-row">
                <div class="sr-meta">
                  <strong>${iconGamepad('ico-xs')}<span>触屏虚拟按键</span></strong>
                  <span>在触屏设备或平板上显示摇杆与功能按键</span>
                </div>
                <button class="toggle-switch" id="pm-mobile-switch" role="switch" aria-checked="false">
                  <span class="ts-knob"></span>
                </button>
              </div>

              <div class="setting-row">
                <div class="sr-meta">
                  <strong>${iconSliders('ico-xs')}<span>镜头灵敏度</span></strong>
                  <span id="pm-sens-val">当前 1.0×</span>
                </div>
                <input type="range" id="pm-sens-range" min="0.4" max="2.2" step="0.1" value="1.0" style="width:132px;accent-color:#0ea5e9;" />
              </div>

              <div class="setting-row">
                <div class="sr-meta">
                  <strong>${iconEye('ico-xs')}<span>触控按键透明度</span></strong>
                  <span id="pm-touch-alpha-val">当前 85%</span>
                </div>
                <input type="range" id="pm-touch-alpha-range" min="0.35" max="1.0" step="0.05" value="0.85" style="width:132px;accent-color:#0ea5e9;" />
              </div>
            </div>

            <div class="info-note">${iconClock('ico-xs')}<span>为保证多人联机体验一致，校园天气与昼夜随时间自然流转，暂不支持手动更改。</span></div>
          </div>

          <!-- Tab 4: 关于与社区 -->
          <div class="pn-pane" data-pane="about">
            <div class="pane-head">
              <h2>关于《校园风云》</h2>
              <p>原创轻量级 3D 青春校园开放世界多人联机体验</p>
            </div>
            <div class="about-hero">
              <div class="ah-title">问题反馈 · 交流建议</div>
              <p class="ah-desc">发现 Bug、地形穿模、或者有想加入的有趣玩法和校园设施？欢迎加入玩家交流群一起讨论！</p>
              <button class="qq-big-card" id="pm-qq-copy">
                <span class="qbc-label">官方交流 Q 群</span>
                <span class="qbc-num">664057505</span>
                <span class="qbc-act">${iconCopy('ico-xs')}<span>点击复制</span></span>
              </button>
            </div>
            <div class="info-note">${iconInfo('ico-xs')}<span>本作品为独立原创 3D 互动体验，场景与素材持续打磨优化中。</span></div>
          </div>
        </section>
      </div>
    `;
    root.appendChild(this.pauseEl);

    // 绑定左侧 Tab 切换
    const tabBtns = Array.from(this.pauseEl.querySelectorAll<HTMLButtonElement>('.pn-tab'));
    const tabPanes = Array.from(this.pauseEl.querySelectorAll<HTMLElement>('.pn-pane'));
    tabBtns.forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const target = btn.dataset.tab;
        tabBtns.forEach((b) => b.classList.toggle('active', b === btn));
        tabPanes.forEach((p) => p.classList.toggle('active', p.dataset.pane === target));
      });
    });

    this.pauseEl.querySelector('#pm-qq-copy')?.addEventListener('click', (e) => {
      e.stopPropagation();
      copyQq();
    });
    this.pauseEl.querySelector('#pm-open-map')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.togglePauseMenu(false);
      this.toggleFullMap(true);
    });
    this.pauseEl.querySelector('#pm-open-rank')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.togglePauseMenu(false);
      this.toggleRankPopover(true);
    });
    this.pauseEl.querySelector('#pm-open-emote')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.togglePauseMenu(false);
      this.toggleEmoteBar(true);
    });
    this.pauseEl.querySelector('#pm-open-photo')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.togglePauseMenu(false);
      this.togglePhotoMode(true);
    });

    this.statsEl = this.pauseEl.querySelector('#pm-stats')!;
    this.pmStoryBodyEl = this.pauseEl.querySelector('#pm-story-body')!;
    this.supplyCashEl = this.pauseEl.querySelector('#pm-supply-cash');
    this.armoryBodyEl = this.pauseEl.querySelector('#pm-armory-body');
    this.pmAccountCardEl = this.pauseEl.querySelector('#pm-account-card');
    this.renderAccountUi();
    this.pauseEl.querySelector('#pm-story-focus')!.addEventListener('click', (e) => {
      e.stopPropagation();
      this.togglePauseMenu(false);
      this.callbacks.onFocusStoryQuest?.();
      this.callbacks.onResumeGame();
    });
    this.pauseEl.querySelector('#pm-story-reset')!.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onResetStoryQuest?.();
    });

    const avatarWrap = this.pauseEl.querySelector('#pm-avatars')!;
    PLAYABLE_AVATARS.forEach((preset, idx) => {
      const btn = document.createElement('button');
      btn.className = idx === 0 ? 'avatar-card active' : 'avatar-card';
      btn.dataset.avatarId = preset.id;
      btn.innerHTML = `<span class="ac-ico">${iconUser('ico-sm')}</span><span class="ac-name">${preset.label}</span><span class="ac-check">${iconCheck('ico-xs')}</span>`;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.callbacks.onSwitchAvatar(preset);
      });
      avatarWrap.appendChild(btn);
      this.avatarBtns.push(btn);
    });

    this.pauseEl.querySelector('#pm-buy-armor')!.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onBuyArmor();
    });
    this.pauseEl.querySelector('#pm-buy-clear')!.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onBuyClearWanted();
    });

    // 画质分段选择器
    this.qualitySegBtns = Array.from(this.pauseEl.querySelectorAll<HTMLButtonElement>('#pm-quality-seg .seg-btn'));
    this.qualitySegBtns.forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const level = btn.dataset.quality as 'low' | 'medium' | 'high' | 'ultra';
        if (this.callbacks.onSetQuality) {
          this.callbacks.onSetQuality(level);
        } else {
          const label = this.callbacks.onCycleQuality?.();
          if (label) this.updateQualityBadge(label);
        }
      });
    });

    // 视角分段选择器
    this.cameraSegBtns = Array.from(this.pauseEl.querySelectorAll<HTMLButtonElement>('#pm-cam-seg .seg-btn'));
    this.cameraSegBtns.forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const mode = btn.dataset.cam as CameraMode;
        if (this.callbacks.onSetCameraMode) {
          this.callbacks.onSetCameraMode(mode);
        } else {
          const next = this.callbacks.onToggleCamera();
          this.updateCameraBadge(next);
        }
      });
    });

    // 音效与触屏开关
    this.muteSwitchEl = this.pauseEl.querySelector('#pm-mute-switch')!;
    this.muteSwitchEl.addEventListener('click', (e) => {
      e.stopPropagation();
      const muted = this.callbacks.onToggleMute();
      this.updateMuteBadge(muted);
    });

    this.mobileSwitchEl = this.pauseEl.querySelector('#pm-mobile-switch')!;
    this.mobileSwitchEl.addEventListener('click', (e) => {
      e.stopPropagation();
      const on = this.callbacks.onToggleMobileControls?.() ?? false;
      this.updateMobileToggleBadge(on);
    });

    const sensRange = this.pauseEl.querySelector('#pm-sens-range') as HTMLInputElement | null;
    const sensVal = this.pauseEl.querySelector('#pm-sens-val') as HTMLElement | null;
    if (sensRange && sensVal) {
      try {
        const savedSens = parseFloat(localStorage.getItem('ujs_look_sens') || '1.0');
        if (Number.isFinite(savedSens)) {
          sensRange.value = savedSens.toFixed(1);
          sensVal.textContent = `当前 ${savedSens.toFixed(1)}×`;
        }
      } catch { /* ignore */ }
      sensRange.addEventListener('input', (e) => {
        e.stopPropagation();
        const v = Math.max(0.4, Math.min(2.2, parseFloat(sensRange.value) || 1.0));
        sensVal.textContent = `当前 ${v.toFixed(1)}×`;
        try { localStorage.setItem('ujs_look_sens', v.toFixed(1)); } catch { /* ignore */ }
        this.callbacks.onSetLookSensitivity?.(v);
      });
    }

    const alphaRange = this.pauseEl.querySelector('#pm-touch-alpha-range') as HTMLInputElement | null;
    const alphaVal = this.pauseEl.querySelector('#pm-touch-alpha-val') as HTMLElement | null;
    if (alphaRange && alphaVal) {
      try {
        const savedA = parseFloat(localStorage.getItem('ujs_touch_alpha') || '0.85');
        if (Number.isFinite(savedA)) {
          alphaRange.value = savedA.toFixed(2);
          alphaVal.textContent = `当前 ${Math.round(savedA * 100)}%`;
        }
      } catch { /* ignore */ }
      alphaRange.addEventListener('input', (e) => {
        e.stopPropagation();
        const v = Math.max(0.35, Math.min(1.0, parseFloat(alphaRange.value) || 0.85));
        alphaVal.textContent = `当前 ${Math.round(v * 100)}%`;
        try { localStorage.setItem('ujs_touch_alpha', v.toFixed(2)); } catch { /* ignore */ }
        this.callbacks.onSetTouchOpacity?.(v);
      });
    }

    // 校园补给餐车 24H 交互弹窗
    this.shopEl = document.createElement('div');
    this.shopEl.className = 'shop-overlay hidden';
    this.shopEl.innerHTML = `
      <div class="shop-card">
        <div class="shop-header">
          <div class="fm-head-left">
            <div class="fm-icon-badge amber">${iconTruck()}</div>
            <div>
              <div class="shop-title">校园补给餐车 · 24H</div>
              <div class="shop-sub">电气学院北侧路边 · 刷校园饭卡即买即用</div>
            </div>
          </div>
          <div class="shop-header-right">
            <span class="shop-balance" id="shop-cash">余额 ¥50</span>
            <button class="hud-btn primary-pill" id="shop-close-btn">${iconClose('ico-xs')}<span>关闭</span></button>
          </div>
        </div>
        <div class="shop-sec-title"><span>日常补给与战术道具</span><span>做任务轻松回本</span></div>
        <div class="shop-grid">
          <button class="shop-item" data-item="meal">
            <div class="si-top"><span>冰红茶 &amp; 烤肠</span><strong>¥15</strong></div>
            <div class="si-desc">立即恢复 +60 生命值（HP）</div>
          </button>
          <button class="shop-item" data-item="drink">
            <div class="si-top"><span>校园功能饮料</span><strong>¥25</strong></div>
            <div class="si-desc">30s 移速 +40%（无视重武器减速）</div>
          </button>
          <button class="shop-item" data-item="coat">
            <div class="si-top"><span>加厚羽绒服</span><strong>¥30</strong></div>
            <div class="si-desc">增加 +50 护甲（上限 100 AP）</div>
          </button>
          <button class="shop-item" data-item="smoke">
            <div class="si-top"><span>战术烟雾弹</span><strong>¥45</strong></div>
            <div class="si-desc">按 C 释放 8m 浓烟，阻断视线</div>
          </button>
          <button class="shop-item" data-item="clear_wanted">
            <div class="si-top"><span>找导员求情</span><strong>¥50</strong></div>
            <div class="si-desc">解除 1~2 星保卫处追查（3星无效）</div>
          </button>
          <button class="shop-item" data-item="nitro">
            <div class="si-top"><span>氮气加速瓶</span><strong>¥65</strong></div>
            <div class="si-desc">驾车按 N 爆发 5s 极限加速</div>
          </button>
          <button class="shop-item" data-item="vest">
            <div class="si-top"><span>防弹战术背心</span><strong>¥80</strong></div>
            <div class="si-desc">护甲瞬间拉满至 100/100 AP</div>
          </button>
        </div>

        <div class="shop-sec-title"><span>高级武器与整活装备 · 餐车专供</span><span>购后永久保存 · 免费重领</span></div>
        <div class="shop-grid">
          <button class="shop-item" data-item="water_gun">
            <div class="si-top"><span>高压水枪</span><strong>¥180</strong></div>
            <div class="si-desc">连喷远程水枪（伤害 22 / 射程 30m）</div>
          </button>
          <button class="shop-item" data-item="riot_shield">
            <div class="si-top"><span>防暴透明警盾</span><strong>¥220</strong></div>
            <div class="si-desc">持盾受击减伤 65%，硬刚特警必备</div>
          </button>
          <button class="shop-item" data-item="megaphone">
            <div class="si-top"><span>恶搞高音大喇叭</span><strong>¥260</strong></div>
            <div class="si-desc">按左键/X 让方圆 25m 师生乱舞奔逃</div>
          </button>
          <button class="shop-item" data-item="water_sniper">
            <div class="si-top"><span>狙击水枪</span><strong>¥360</strong></div>
            <div class="si-desc">右键/Z 高倍开镜（伤害 48 / 82m）</div>
          </button>
          <button class="shop-item" data-item="rocket_launcher">
            <div class="si-top"><span>重型火箭筒</span><strong>¥780</strong></div>
            <div class="si-desc">高爆范围伤害 90 · 一发摧毁普通车辆</div>
          </button>
          <button class="shop-item" data-item="glider">
            <div class="si-top"><span>便携滑翔翼</span><strong>¥980</strong></div>
            <div class="si-desc">空中按 Space 展开滑翔 · 免疫高空摔伤</div>
          </button>
        </div>

        <div class="shop-sec-title"><span>终极旗舰载具 · 永久拥有</span><span>购后支持餐车免费召回</span></div>
        <div class="shop-grid">
          <button class="shop-item" data-item="gold_supercar" style="grid-column: 1 / -1; background: linear-gradient(135deg,#f0f9ff 0%,#e0f2fe 100%); border-color: rgba(2,132,199,0.45);">
            <div class="si-top"><span>🏎️ 黄金改装超跑（漂移版）<span class="shop-badge" style="background:#0284c7;">极速旗舰</span></span><strong>¥1,280</strong></div>
            <div class="si-desc">24K 金属漆 + 碳纤维尾翼 + 冰蓝底盘灯，极速 113 km/h，专门刷新测速榜与环校竞速金杯！</div>
          </button>
          <button class="shop-item featured" data-item="campus_tank">
            <div class="si-top"><span>🛡️ 重装主战坦克<span class="shop-badge">旗舰重装</span></span><strong>¥1,880</strong></div>
            <div class="si-desc">履带原地转向 · 炮塔随镜头瞄准 · 120mm 高爆主炮（伤害 120 / 半径 11.5m）· 重甲减伤 75% 且免疫火箭炸毁，购后停靠餐车东侧路边（已购可免费召回）</div>
          </button>
        </div>
      </div>
    `;
    root.appendChild(this.shopEl);
    this.shopCashEl = this.shopEl.querySelector('#shop-cash')!;
    this.shopEl.querySelector('#shop-close-btn')!.addEventListener('click', (e) => {
      e.stopPropagation();
      this.closeShop();
      this.callbacks.onResumeGame();
    });
    this.shopEl.addEventListener('click', (e) => {
      if (e.target === this.shopEl) {
        this.closeShop();
        this.callbacks.onResumeGame();
      }
    });
    this.shopEl.querySelectorAll<HTMLButtonElement>('[data-item]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.dataset.item as ShopItemId;
        this.callbacks.onBuyShopItem?.(id);
      });
    });

    // 底部 NPC 剧情对话框
    this.dialogueEl = document.createElement('div');
    this.dialogueEl.className = 'story-dialogue hidden';
    this.dialogueEl.innerHTML = `
      <div class="dlg-card">
        <div class="dlg-head">
          <span class="dlg-avatar" id="dlg-avatar">${iconUser('ico-sm')}</span>
          <div>
            <div class="dlg-name" id="dlg-name">李馆员</div>
            <div class="dlg-role" id="dlg-role">图书馆</div>
          </div>
        </div>
        <div class="dlg-text" id="dlg-text"></div>
        <div class="dlg-actions" id="dlg-actions"></div>
      </div>
    `;
    root.appendChild(this.dialogueEl);
    this.dlgAvatarEl = this.dialogueEl.querySelector('#dlg-avatar')!;
    this.dlgNameEl = this.dialogueEl.querySelector('#dlg-name')!;
    this.dlgRoleEl = this.dialogueEl.querySelector('#dlg-role')!;
    this.dlgTextEl = this.dialogueEl.querySelector('#dlg-text')!;
    this.dlgActionsEl = this.dialogueEl.querySelector('#dlg-actions')!;
    this.dialogueEl.querySelector('.dlg-card')?.addEventListener('click', (e) => {
      if ((e.target as HTMLElement | null)?.closest?.('button')) return;
      const line = this.dialogueLines[this.dialogueIdx];
      if (!line?.choices || line.choices.length === 0) {
        e.stopPropagation();
        this.advanceDialogue();
      }
    });

    // 主线章节完成与全球排名飙升庆典卡片
    this.storyClearEl = document.createElement('div');
    this.storyClearEl.className = 'story-clear-banner hidden';
    root.appendChild(this.storyClearEl);

    this.pauseEl.querySelector('#pm-resume-btn')!.addEventListener('click', (e) => {
      e.stopPropagation();
      this.togglePauseMenu(false);
      this.callbacks.onResumeGame();
    });
    this.pauseEl.addEventListener('click', (e) => {
      if (e.target === this.pauseEl) {
        this.togglePauseMenu(false);
        this.callbacks.onResumeGame();
      }
    });
    this.pauseEl.querySelectorAll<HTMLButtonElement>('[data-mission]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const mid = btn.dataset.mission as MissionId;
        this.togglePauseMenu(false);
        this.callbacks.onSelectMission(mid);
      });
    });

    // 预渲染 1280×768 离屏静态实景底图
    const pad = 40;
    this.baseMapBounds = {
      minX: zone.bounds.minX - pad,
      maxX: zone.bounds.maxX + pad,
      minZ: zone.bounds.minZ - pad,
      maxZ: zone.bounds.maxZ + pad,
    };
    this.baseMapCanvas = document.createElement('canvas');
    this.baseMapCanvas.width = 1280;
    this.baseMapCanvas.height = 768;
    this.renderStaticBaseMap();

    root.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement | null)?.closest?.('button');
      if (btn) btn.blur();
    });
  }

  public hideWelcome() {
    this.isWelcomeOpen = false;
    this.welcomeEl.classList.add('hidden');
    (document.activeElement as HTMLElement | null)?.blur?.();
  }

  public setVisible(visible: boolean) {
    for (const el of this.hudContainers) {
      el.classList.toggle('hud-layer-hidden', !visible);
    }
    if (!visible) {
      this.crosshairEl.classList.remove('visible');
    }
  }

  public setPointerLocked(locked: boolean) {
    this.crosshairEl.classList.toggle('visible', locked);
  }

  public updateCameraBadge(mode: CameraMode) {
    this.cameraSegBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.cam === mode);
    });
  }

  public updateAvatarBadge(avatarId: string) {
    this.avatarBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.avatarId === avatarId);
    });
    this.welcomeAvatarBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.avatarId === avatarId);
    });
  }

  public setWelcomeNickname(name: string): void {
    if (this.welcomeNickInputEl && name) {
      this.welcomeNickInputEl.value = name;
    }
  }

  public updateAccountStatus(username: string | null): void {
    this.accountUsername = username && username.trim() ? username.trim() : null;
    this.renderAccountUi();
  }

  private renderAccountUi(): void {
    // 1. 首页轻盈折叠登录入口（零注册门槛）
    if (this.wpAuthEl) {
      if (this.accountUsername) {
        const safeU = this.accountUsername.replace(/[<>&"']/g, '');
        this.wpAuthEl.innerHTML = `
          <div class="wp-auth-logged">
            <span>☁️ 云端账号：<strong>@${safeU}</strong>（自动同步）</span>
            <button type="button" class="wp-auth-link" id="wp-auth-switch">退出</button>
          </div>
        `;
        this.wpAuthEl.querySelector('#wp-auth-switch')?.addEventListener('click', (e) => {
          e.stopPropagation();
          this.callbacks.onAuthLogout?.();
        });
      } else {
        this.wpAuthEl.innerHTML = `
          <button type="button" class="wp-auth-toggle" id="wp-auth-toggle">☁️ 已有云端账号？换设备登录找回存档</button>
          <div class="wp-auth-box hidden" id="wp-auth-box">
            <input id="wp-auth-user" type="text" maxlength="16" placeholder="账号名 (3~16位)" autocomplete="username" />
            <input id="wp-auth-pass" type="password" maxlength="32" placeholder="登录密码" autocomplete="current-password" />
            <div class="wp-auth-msg hidden" id="wp-auth-msg"></div>
            <button type="button" class="soft-btn primary" id="wp-auth-submit" style="width:100%;justify-content:center;">登录并恢复存档</button>
          </div>
        `;
        const box = this.wpAuthEl.querySelector('#wp-auth-box') as HTMLElement;
        const toggleBtn = this.wpAuthEl.querySelector('#wp-auth-toggle') as HTMLButtonElement;
        const uInp = this.wpAuthEl.querySelector('#wp-auth-user') as HTMLInputElement;
        const pInp = this.wpAuthEl.querySelector('#wp-auth-pass') as HTMLInputElement;
        const msgEl = this.wpAuthEl.querySelector('#wp-auth-msg') as HTMLElement;
        const subBtn = this.wpAuthEl.querySelector('#wp-auth-submit') as HTMLButtonElement;
        [uInp, pInp].forEach((inp) => inp.addEventListener('keydown', (e) => e.stopPropagation()));
        toggleBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          box.classList.toggle('hidden');
          if (!box.classList.contains('hidden')) uInp.focus();
        });
        const doLogin = async () => {
          msgEl.classList.add('hidden');
          subBtn.disabled = true;
          subBtn.textContent = '登录中…';
          try {
            const res = await this.callbacks.onAuthLogin?.(uInp.value.trim(), pInp.value);
            if (res && !res.ok) {
              msgEl.textContent = res.message;
              msgEl.className = 'wp-auth-msg err';
              msgEl.classList.remove('hidden');
            }
          } finally {
            subBtn.disabled = false;
            subBtn.textContent = '登录并恢复存档';
          }
        };
        subBtn.addEventListener('click', (e) => { e.stopPropagation(); void doLogin(); });
        pInp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); void doLogin(); } });
      }
    }

    // 2. 暂停菜单「形象与补给」顶部云端账号管理卡片
    if (!this.pmAccountCardEl) return;
    if (this.accountUsername) {
      const safeU = this.accountUsername.replace(/[<>&"']/g, '');
      this.pmAccountCardEl.innerHTML = `
        <div class="acc-head">
          <div>
            <strong>☁️ 已绑定云端账号：@${safeU}</strong>
            <span>全部饭卡、武器、超跑、坦克与主线进度已开启云端保护，换设备登录即可找回</span>
          </div>
          <div class="acc-actions">
            <button type="button" class="soft-btn" id="pm-acc-pw-toggle">修改密码</button>
            <button type="button" class="soft-btn" id="pm-acc-logout">退出切换</button>
          </div>
        </div>
        <div class="acc-form hidden" id="pm-acc-pw-form">
          <input id="pm-pw-old" type="password" maxlength="32" placeholder="当前密码" autocomplete="current-password" />
          <input id="pm-pw-new" type="password" maxlength="32" placeholder="新密码（6~32位）" autocomplete="new-password" />
          <button type="button" class="soft-btn primary" id="pm-pw-save">确认修改</button>
        </div>
        <div class="wp-auth-msg hidden" id="pm-acc-msg"></div>
      `;
      const form = this.pmAccountCardEl.querySelector('#pm-acc-pw-form') as HTMLElement;
      const msgEl = this.pmAccountCardEl.querySelector('#pm-acc-msg') as HTMLElement;
      const oldInp = this.pmAccountCardEl.querySelector('#pm-pw-old') as HTMLInputElement;
      const newInp = this.pmAccountCardEl.querySelector('#pm-pw-new') as HTMLInputElement;
      [oldInp, newInp].forEach((inp) => inp.addEventListener('keydown', (e) => e.stopPropagation()));
      this.pmAccountCardEl.querySelector('#pm-acc-pw-toggle')?.addEventListener('click', (e) => {
        e.stopPropagation();
        form.classList.toggle('hidden');
      });
      this.pmAccountCardEl.querySelector('#pm-acc-logout')?.addEventListener('click', (e) => {
        e.stopPropagation();
        this.callbacks.onAuthLogout?.();
      });
      this.pmAccountCardEl.querySelector('#pm-pw-save')?.addEventListener('click', async (e) => {
        e.stopPropagation();
        const res = await this.callbacks.onAuthChangePassword?.(oldInp.value, newInp.value);
        if (!res) return;
        msgEl.textContent = res.message;
        msgEl.className = `wp-auth-msg ${res.ok ? 'ok' : 'err'}`;
        msgEl.classList.remove('hidden');
        if (res.ok) {
          oldInp.value = '';
          newInp.value = '';
          form.classList.add('hidden');
        }
      });
    } else {
      this.pmAccountCardEl.innerHTML = `
        <div class="acc-head">
          <div>
            <strong>☁️ 账号与云端存档（当前为游客）</strong>
            <span>绑定账号+密码可保护当前全部资产，换手机/电脑/清缓存都能一键找回</span>
          </div>
          <div class="acc-mode-seg">
            <button type="button" class="soft-btn primary" id="pm-acc-mode-bind">绑定保号</button>
            <button type="button" class="soft-btn" id="pm-acc-mode-login">登录找回</button>
          </div>
        </div>
        <div class="acc-form" id="pm-acc-form">
          <input id="pm-acc-user" type="text" maxlength="16" placeholder="设置账号名（3~16位）" autocomplete="username" />
          <input id="pm-acc-pass" type="password" maxlength="32" placeholder="设置密码（6~32位）" autocomplete="new-password" />
          <button type="button" class="soft-btn primary" id="pm-acc-submit">立即绑定</button>
        </div>
        <div class="wp-auth-msg hidden" id="pm-acc-msg"></div>
      `;
      let mode: 'bind' | 'login' = 'bind';
      const bindBtn = this.pmAccountCardEl.querySelector('#pm-acc-mode-bind') as HTMLButtonElement;
      const loginBtn = this.pmAccountCardEl.querySelector('#pm-acc-mode-login') as HTMLButtonElement;
      const uInp = this.pmAccountCardEl.querySelector('#pm-acc-user') as HTMLInputElement;
      const pInp = this.pmAccountCardEl.querySelector('#pm-acc-pass') as HTMLInputElement;
      const subBtn = this.pmAccountCardEl.querySelector('#pm-acc-submit') as HTMLButtonElement;
      const msgEl = this.pmAccountCardEl.querySelector('#pm-acc-msg') as HTMLElement;
      [uInp, pInp].forEach((inp) => inp.addEventListener('keydown', (e) => e.stopPropagation()));
      const setMode = (next: 'bind' | 'login') => {
        mode = next;
        bindBtn.classList.toggle('primary', next === 'bind');
        loginBtn.classList.toggle('primary', next === 'login');
        uInp.placeholder = next === 'bind' ? '设置账号名（3~16位）' : '输入已有账号名';
        pInp.placeholder = next === 'bind' ? '设置密码（6~32位）' : '输入登录密码';
        subBtn.textContent = next === 'bind' ? '立即绑定' : '登录恢复';
        msgEl.classList.add('hidden');
      };
      bindBtn.addEventListener('click', (e) => { e.stopPropagation(); setMode('bind'); });
      loginBtn.addEventListener('click', (e) => { e.stopPropagation(); setMode('login'); });
      const submit = async () => {
        msgEl.classList.add('hidden');
        subBtn.disabled = true;
        try {
          const res = mode === 'bind'
            ? await this.callbacks.onAuthBind?.(uInp.value.trim(), pInp.value)
            : await this.callbacks.onAuthLogin?.(uInp.value.trim(), pInp.value);
          if (res && !res.ok) {
            msgEl.textContent = res.message;
            msgEl.className = 'wp-auth-msg err';
            msgEl.classList.remove('hidden');
          }
        } finally {
          subBtn.disabled = false;
        }
      };
      subBtn.addEventListener('click', (e) => { e.stopPropagation(); void submit(); });
      pInp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); void submit(); } });
    }
  }

  public updateTimeBadge(_label: string) { /* 自然昼夜流转，不暴露手动切换 */ }

  public setTimeTheme(preset: 'day' | 'sunset' | 'night'): void {
    document.body.classList.remove('theme-day', 'theme-sunset', 'theme-night');
    document.body.classList.add(`theme-${preset}`);
  }

  public updateMuteBadge(muted: boolean) {
    this.muteSwitchEl.classList.toggle('on', !muted);
    this.muteSwitchEl.setAttribute('aria-checked', String(!muted));
    const sr = this.muteSwitchEl.closest('.setting-row')?.querySelector('.sr-meta strong');
    if (sr) {
      sr.innerHTML = `${muted ? iconVolumeOff('ico-xs') : iconVolumeOn('ico-xs')}<span>校园音效与引擎声</span>`;
    }
  }

  public updateWeatherBadge(_label: string) { /* 天气由系统控制，不暴露手动切换 */ }

  public updateEnvClock(clock: string, _weatherLabel?: string, _weatherMode?: string) {
    if (clock !== this.lastEnvText) {
      this.lastEnvText = clock;
      this.envBadgeEl.textContent = clock;
    }
  }

  public triggerSpeedFlash(): void {
    this.speedFlashEl.classList.add('show');
    if (this.speedFlashTimer) window.clearTimeout(this.speedFlashTimer);
    this.speedFlashTimer = window.setTimeout(() => {
      this.speedFlashEl.classList.remove('show');
    }, 180);
  }

  public toggleFullMap(force?: boolean): boolean {
    this.isFullMapOpen = force !== undefined ? force : !this.isFullMapOpen;
    this.fullMapEl.classList.toggle('hidden', !this.isFullMapOpen);
    if (this.isFullMapOpen) {
      if (this.isBackpackOpen) this.toggleBackpack(false);
      if (this.isRankOpen) this.toggleRankPopover(false);
      if (this.isEmoteOpen) this.toggleEmoteBar(false);
      if (document.pointerLockElement) {
        try { document.exitPointerLock(); } catch { /* ignore */ }
      }
    } else {
      (document.activeElement as HTMLElement | null)?.blur?.();
    }
    return this.isFullMapOpen;
  }

  public toggleBackpack(force?: boolean): boolean {
    this.isBackpackOpen = force !== undefined ? force : !this.isBackpackOpen;
    this.backpackEl.classList.toggle('hidden', !this.isBackpackOpen);
    if (this.isBackpackOpen) {
      if (this.isPauseMenuOpen) this.togglePauseMenu(false);
      if (this.isFullMapOpen) this.toggleFullMap(false);
      if (this.isShopOpen) this.closeShop();
      if (this.isRankOpen) this.toggleRankPopover(false);
      if (this.isEmoteOpen) this.toggleEmoteBar(false);
      this.renderBackpackContent();
      if (document.pointerLockElement) {
        try { document.exitPointerLock(); } catch { /* ignore */ }
      }
    } else {
      (document.activeElement as HTMLElement | null)?.blur?.();
    }
    return this.isBackpackOpen;
  }

  public togglePauseMenu(force?: boolean): boolean {
    this.isPauseMenuOpen = force !== undefined ? force : !this.isPauseMenuOpen;
    this.pauseEl.classList.toggle('hidden', !this.isPauseMenuOpen);
    if (this.isPauseMenuOpen) {
      if (this.isBackpackOpen) this.toggleBackpack(false);
      if (this.isFullMapOpen) this.toggleFullMap(false);
      if (this.isShopOpen) this.closeShop();
      if (this.isRankOpen) this.toggleRankPopover(false);
      if (this.isEmoteOpen) this.toggleEmoteBar(false);
      if (document.pointerLockElement) {
        try { document.exitPointerLock(); } catch { /* ignore */ }
      }
    } else {
      (document.activeElement as HTMLElement | null)?.blur?.();
    }
    return this.isPauseMenuOpen;
  }

  public openShop(cash: number): void {
    this.isShopOpen = true;
    this.updateShopBalance(cash);
    if (this.isBackpackOpen) this.toggleBackpack(false);
    if (this.isFullMapOpen) this.toggleFullMap(false);
    if (this.isPauseMenuOpen) this.togglePauseMenu(false);
    if (this.isRankOpen) this.toggleRankPopover(false);
    if (this.isEmoteOpen) this.toggleEmoteBar(false);
    this.shopEl.classList.remove('hidden');
    if (document.pointerLockElement) {
      try { document.exitPointerLock(); } catch { /* ignore */ }
    }
  }

  public closeShop(): void {
    this.isShopOpen = false;
    this.shopEl.classList.add('hidden');
    (document.activeElement as HTMLElement | null)?.blur?.();
  }

  public updateShopBalance(cash: number): void {
    const rounded = Math.round(cash);
    this.lastCashValue = rounded;
    this.shopCashEl.textContent = `余额 ¥${rounded}`;
    this.backpackCashEl.textContent = `余额 ¥${rounded}`;
    this.mobCashEl.textContent = `¥${rounded}`;
    if (this.supplyCashEl) this.supplyCashEl.textContent = `当前余额 ¥${rounded}`;
  }

  public updateMobileToggleBadge(on: boolean): void {
    this.mobileSwitchEl.classList.toggle('on', on);
    this.mobileSwitchEl.setAttribute('aria-checked', String(on));
  }

  public updateStoryRank(rank: number): void {
    const next = rank <= 1 ? '世界#1' : `#${rank}`;
    if (next === this.lastRankText) return;
    this.lastRankText = next;
    this.rankBadgeEl.innerHTML = `${rank <= 1 ? iconTrophy('ico-xs') : iconGlobe('ico-xs')}<span>${next}</span>`;
    this.rankBadgeEl.classList.toggle('no1', rank <= 1);
  }

  public renderStoryMenu(summaries: StoryChapterSummary[], currentRank: number): void {
    const done = summaries.filter((s) => s.completed).length;
    const pct = Math.round((done / Math.max(1, summaries.length)) * 100);
    const rankStr = currentRank <= 1 ? '世界第 1 名' : `全球第 ${currentRank} 名`;
    const rows = summaries
      .map((s) => {
        const ico = s.completed ? iconCheck('ico-xs') : s.active ? iconFlag('ico-xs') : iconLock('ico-xs');
        const cls = s.completed ? 'sc-row done' : s.active ? 'sc-row active' : 'sc-row';
        return `<div class="${cls}"><span class="sc-left">${ico}<span>第${s.chapterNo}章 · ${s.title}</span></span><small>#${s.rankFrom}→#${s.rankTo} · ¥${s.rewardCash}</small></div>`;
      })
      .join('');
    this.pmStoryBodyEl.innerHTML = `
      <div class="sc-summary">
        <span>当前母校排名：<strong>${rankStr}</strong></span>
        <span>${done}/${summaries.length} 章</span>
      </div>
      <div class="sc-progress"><div class="sc-progress-fill" style="width:${pct}%"></div></div>
      <div class="sc-list">${rows}</div>
    `;
  }

  public showDialogue(lines: DialogueLine[], onFinish: (accepted: boolean) => void): void {
    if (lines.length === 0) return;
    this.dialogueLines = lines;
    this.dialogueIdx = 0;
    this.dialogueFinishCb = onFinish;
    this.isDialogueOpen = true;
    if (this.isRankOpen) this.toggleRankPopover(false);
    if (this.isEmoteOpen) this.toggleEmoteBar(false);
    if (document.pointerLockElement) {
      try { document.exitPointerLock(); } catch { /* ignore */ }
    }
    this.dialogueEl.classList.remove('hidden');
    this.renderDialogueLine();
  }

  private renderDialogueLine(): void {
    const line = this.dialogueLines[this.dialogueIdx];
    if (!line) {
      this.closeDialogue(true);
      return;
    }
    this.dlgAvatarEl.textContent = line.avatar;
    this.dlgNameEl.textContent = line.speaker;
    this.dlgRoleEl.textContent = line.role;
    this.dlgTextEl.textContent = line.text;
    this.dlgActionsEl.innerHTML = '';

    if (line.choices && line.choices.length > 0) {
      line.choices.forEach((ch) => {
        const btn = document.createElement('button');
        btn.className = 'hud-btn primary-pill dlg-btn';
        btn.textContent = ch.label;
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (ch.reply) {
            this.dlgTextEl.textContent = ch.reply;
            this.dlgActionsEl.innerHTML = '';
            const okBtn = document.createElement('button');
            okBtn.className = 'hud-btn primary-pill dlg-btn';
            okBtn.textContent = '出发';
            okBtn.addEventListener('click', (ev) => {
              ev.stopPropagation();
              this.closeDialogue(ch.action !== 'close');
            });
            this.dlgActionsEl.appendChild(okBtn);
          } else {
            this.closeDialogue(ch.action !== 'close');
          }
        });
        this.dlgActionsEl.appendChild(btn);
      });
    } else {
      const nextBtn = document.createElement('button');
      nextBtn.className = 'hud-btn primary-pill dlg-btn';
      nextBtn.textContent = this.dialogueIdx < this.dialogueLines.length - 1 ? '继续' : '完成';
      nextBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.advanceDialogue();
      });
      this.dlgActionsEl.appendChild(nextBtn);
    }
  }

  public advanceDialogue(): void {
    if (!this.isDialogueOpen) return;
    if (this.dialogueIdx < this.dialogueLines.length - 1) {
      this.dialogueIdx++;
      this.renderDialogueLine();
    } else {
      this.closeDialogue(true);
    }
  }

  public closeDialogue(accepted = false): void {
    if (!this.isDialogueOpen) return;
    const cb = this.dialogueFinishCb;
    this.isDialogueOpen = false;
    this.dialogueFinishCb = null;
    this.dialogueEl.classList.add('hidden');
    (document.activeElement as HTMLElement | null)?.blur?.();
    cb?.(accepted);
  }

  public showStoryClearBanner(title: string, rankFrom: number, rankTo: number, rewardText: string, isFinal = false): void {
    const rankLine = isFinal
      ? '母校正式登顶世界第一名校（QS #1）'
      : `母校全球排名：#${rankFrom} → #${rankTo}`;
    this.storyClearEl.innerHTML = `
      <div class="scb-kicker">${isFinal ? 'GRAND VICTORY' : 'CHAPTER COMPLETE'}</div>
      <div class="scb-title">${title}</div>
      <div class="scb-rank">${rankLine}</div>
      <div class="scb-reward">${rewardText}</div>
    `;
    this.storyClearEl.classList.remove('hidden');
    if (this.storyClearTimer) window.clearTimeout(this.storyClearTimer);
    this.storyClearTimer = window.setTimeout(() => {
      this.storyClearEl.classList.add('hidden');
    }, isFinal ? 6800 : 4800);
  }

  public updateBuffs(drinkSec: number, smokeCount: number, nitroCount: number, nitroSec: number): void {
    const parts: string[] = [];
    if (drinkSec > 0) parts.push(`<span class="buff-pill speed">饮料 ${Math.ceil(drinkSec)}s</span>`);
    if (smokeCount > 0) parts.push(`<span class="buff-pill smoke">烟雾×${smokeCount} (C)</span>`);
    if (nitroSec > 0) parts.push(`<span class="buff-pill nitro">氮气 ${nitroSec.toFixed(1)}s</span>`);
    else if (nitroCount > 0) parts.push(`<span class="buff-pill nitro">氮气×${nitroCount} (N)</span>`);
    const key = parts.join('');
    if (key === this.lastBuffKey) return;
    this.lastBuffKey = key;
    if (parts.length === 0) {
      this.buffBarEl.classList.add('hidden');
      this.buffBarEl.innerHTML = '';
    } else {
      this.buffBarEl.classList.remove('hidden');
      this.buffBarEl.innerHTML = key;
    }
  }

  public updateMissionHud(state: MissionHudState, story?: StoryHudState) {
    if (story) this.updateStoryRank(story.rank);
    const scoreText = `${state.score}`;
    if (scoreText !== this.lastScoreText) {
      this.lastScoreText = scoreText;
      this.scoreBadgeEl.innerHTML = `${iconStar('ico-xs')}<span>${scoreText}</span>`;
    }
    const cashText = `¥${state.cash}`;
    if (cashText !== this.lastCashText) {
      this.lastCashText = cashText;
      this.lastCashValue = state.cash;
      this.cashBadgeEl.innerHTML = `${iconWallet('ico-xs')}<span>${cashText}</span>`;
      this.mobCashEl.textContent = cashText;
      this.backpackCashEl.textContent = `余额 ${cashText}`;
      if (this.supplyCashEl) this.supplyCashEl.textContent = `当前余额 ${cashText}`;
    }
    const statsText = `最高测速：${state.topSpeedKmh} km/h · 闪送完成：${state.deliveriesDone} 单`;
    if (statsText !== this.lastStatsText) {
      this.lastStatsText = statsText;
      this.statsEl.textContent = statsText;
    }
    if (this.lastWantedLevel !== state.wantedLevel) {
      this.lastWantedLevel = state.wantedLevel;
      this.syncBackpackWantedUi();
    }
    // 三档通缉星级栏
    this.redAlertVignetteEl.classList.toggle('hidden', state.wantedLevel < 3);
    if (state.wantedLevel > 0) {
      const stars = '★'.repeat(state.wantedLevel) + '☆'.repeat(3 - state.wantedLevel);
      const wantedText =
        state.wantedLevel >= 3
          ? `红色通缉 ${stars}`
          : state.wantedLevel === 2
            ? `保卫处强制制服 ${stars}`
            : `保卫处抓捕 ${stars}`;
      this.wantedBarEl.classList.toggle('level3', state.wantedLevel >= 3);
      if (wantedText !== this.lastWantedText) {
        this.lastWantedText = wantedText;
        this.wantedBarEl.textContent = wantedText;
      }
      if (this.lastWantedHidden) {
        this.lastWantedHidden = false;
        this.wantedBarEl.classList.remove('hidden');
      }
    } else if (!this.lastWantedHidden) {
      this.lastWantedHidden = true;
      this.wantedBarEl.classList.remove('level3');
      this.wantedBarEl.classList.add('hidden');
    }

    const showStory = state.activeId === 'none' && story && !story.isFinishedAll;
    if (state.activeId === 'none' && state.score === 0 && !state.customTarget && !showStory) {
      if (!this.lastMissionHidden) {
        this.lastMissionHidden = true;
        this.missionBannerEl.classList.add('hidden');
      }
      return;
    }
    if (this.lastMissionHidden) {
      this.lastMissionHidden = false;
      this.missionBannerEl.classList.remove('hidden');
    }
    let nextHtml: string;
    if (state.activeId === 'none') {
      const navHtml = state.customTarget
        ? `<span class="m-nav">${iconPin('ico-xs')}<span>${state.customLabel || '导航目标'} · ${state.customDistMeters}m</span></span>`
        : showStory
          ? `<span class="m-title">${iconTrophy('ico-xs')}<span>主线第${story.chapterNo}章</span></span><span class="m-obj">${story.objective} · ${story.distMeters}m</span>${story.timeLeftSec !== null ? `<span class="m-time">${story.timeLeftSec}s</span>` : ''}`
          : `<span class="m-obj">按 J 开启旁支玩法 · 按 Tab 打开全景地图</span>`;
      const scoreHtml = state.score > 0 ? `<span class="m-score">${state.score} 分</span>` : '';
      nextHtml = `${navHtml}${scoreHtml}`;
    } else {
      const timeHtml =
        state.timeLeftSec !== null ? `<span class="m-time">${state.timeLeftSec}s</span>` : '';
      nextHtml = `
        <span class="m-title">${state.title}</span>
        <span class="m-obj">${state.objective} · ${state.distMeters}m (${state.progressText})</span>
        ${timeHtml}
        <span class="m-score">${state.score} 分</span>
      `;
    }
    if (nextHtml !== this.lastMissionHtml) {
      this.lastMissionHtml = nextHtml;
      this.missionBannerEl.innerHTML = nextHtml;
    }
  }

  public showToast(message: string) {
    this.toastEl.textContent = message;
    this.toastEl.classList.add('show');
    if (this.toastTimer) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.remove('show');
    }, 2400);
  }

  public showGlobalRedAlert(title: string, detail: string, durationMs = 6500): void {
    const tEl = this.redAlertEl.querySelector('#gra-title');
    const dEl = this.redAlertEl.querySelector('#gra-detail');
    if (tEl) tEl.textContent = title;
    if (dEl) dEl.textContent = detail;
    this.redAlertEl.classList.remove('hidden');
    if (this.redAlertTimer) window.clearTimeout(this.redAlertTimer);
    this.redAlertTimer = window.setTimeout(() => {
      this.redAlertEl.classList.add('hidden');
    }, durationMs);
  }

  public triggerDamageVignette(): void {
    this.vignetteEl.classList.add('show');
    if (this.vignetteTimer) window.clearTimeout(this.vignetteTimer);
    this.vignetteTimer = window.setTimeout(() => {
      this.vignetteEl.classList.remove('show');
    }, 320);
  }

  /** 在左下角血条上方飘出清晰的血量/护甲/格挡/回血变化反馈 */
  public showCombatDelta(text: string, tone: 'dmg' | 'armor' | 'block' | 'heal' | 'break' = 'dmg'): void {
    const el = document.createElement('span');
    el.className = `combat-float-item ${tone}`;
    el.textContent = text;
    this.combatFloatEl.appendChild(el);
    while (this.combatFloatEl.children.length > 4) {
      this.combatFloatEl.removeChild(this.combatFloatEl.firstChild!);
    }
    window.setTimeout(() => {
      el.remove();
    }, 980);
  }

  public triggerHitConfirm(): void {
    this.crosshairEl.classList.add('hit');
    if (this.hitConfirmTimer) window.clearTimeout(this.hitConfirmTimer);
    this.hitConfirmTimer = window.setTimeout(() => {
      this.crosshairEl.classList.remove('hit');
    }, 160);
  }

  public setAimMode(mode: 'melee' | 'water_gun' | 'water_sniper' | 'rocket_launcher' | 'tank', zoomed: boolean): void {
    const isWater = mode === 'water_gun' || mode === 'water_sniper';
    const isRocket = mode === 'rocket_launcher' || mode === 'tank';
    const isTank = mode === 'tank';
    this.crosshairEl.classList.toggle('water', isWater);
    this.crosshairEl.classList.toggle('sniper', mode === 'water_sniper' && !zoomed);
    this.crosshairEl.classList.toggle('rocket', isRocket && !zoomed);
    if (isTank && !zoomed) this.crosshairEl.classList.add('visible');
    this.sniperScopeEl.classList.toggle('rocket', isRocket);
    this.sniperScopeEl.classList.toggle('hidden', !((mode === 'water_sniper' || isRocket) && zoomed));
    const readout = this.sniperScopeEl.querySelector('#scope-readout') as HTMLElement | null;
    if (readout && !(isTank && zoomed)) readout.classList.add('hidden');
  }

  public updateScopeReadout(text: string): void {
    const readout = this.sniperScopeEl.querySelector('#scope-readout') as HTMLElement | null;
    if (!readout) return;
    readout.textContent = text;
    readout.classList.toggle('hidden', !text);
  }

  public showInteractPrompt(html: string | null, isDriving = false) {
    if (html === this.lastInteractHtml && isDriving === this.lastInteractDriving) return;
    this.lastInteractHtml = html;
    this.lastInteractDriving = isDriving;
    if (!html) {
      this.interactEl.classList.remove('show', 'driving');
      return;
    }
    this.interactEl.innerHTML = html;
    this.interactEl.classList.toggle('driving', isDriving);
    this.interactEl.classList.add('show');
  }

  /** 预绘制静态校园地图底图至离屏 Canvas（仅启动时运行一次） */
  private renderStaticBaseMap(): void {
    const ctx = this.baseMapCanvas.getContext('2d')!;
    const cw = this.baseMapCanvas.width;
    const ch = this.baseMapCanvas.height;
    const { minX, maxX, minZ, maxZ } = this.baseMapBounds;
    const b = this.zone.bounds;

    ctx.fillStyle = '#183047';
    ctx.fillRect(0, 0, cw, ch);

    const mapX = (x: number) => ((x - minX) / (maxX - minX)) * cw;
    const mapZ = (z: number) => ((z - minZ) / (maxZ - minZ)) * ch;

    const drawPoly = (poly: Point2D[], fill: string, stroke?: string) => {
      if (poly.length < 3) return;
      ctx.beginPath();
      ctx.moveTo(mapX(poly[0][0]), mapZ(poly[0][1]));
      for (let i = 1; i < poly.length; i++) {
        ctx.lineTo(mapX(poly[i][0]), mapZ(poly[i][1]));
      }
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
    };

    // 漫游区草坪底色
    ctx.fillStyle = '#183024';
    ctx.fillRect(mapX(b.minX), mapZ(b.minZ), mapX(b.maxX) - mapX(b.minX), mapZ(b.maxZ) - mapZ(b.minZ));

    // 真实水体多边形（东湖 / 东南湖 / 西南湖）
    for (const w of this.district.waters) {
      if (NEAR_WATER_IDS.has(w.id)) {
        drawPoly(w.footprint, '#1a5270', '#2b7ba3');
      }
    }

    // 真实路网（步道 + 主干道）
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const r of this.district.roads) {
      if (r.kind !== 'footway' || r.points.length < 2) continue;
      ctx.beginPath();
      ctx.moveTo(mapX(r.points[0][0]), mapZ(r.points[0][1]));
      for (let i = 1; i < r.points.length; i++) {
        ctx.lineTo(mapX(r.points[i][0]), mapZ(r.points[i][1]));
      }
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.42)';
      ctx.lineWidth = 1.8;
      ctx.stroke();
    }
    for (const r of this.district.roads) {
      if (r.kind === 'footway' || r.id === '1484074443' || r.id === '1484074461' || r.points.length < 2) continue;
      ctx.beginPath();
      ctx.moveTo(mapX(r.points[0][0]), mapZ(r.points[0][1]));
      for (let i = 1; i < r.points.length; i++) {
        ctx.lineTo(mapX(r.points[i][0]), mapZ(r.points[i][1]));
      }
      ctx.strokeStyle = r.kind === 'arterial' ? '#94a3b8' : '#64748b';
      ctx.lineWidth = r.kind === 'arterial' ? 6.0 : 4.2;
      ctx.stroke();
    }

    // 1:1 实景对齐图书馆上广场 + 正中微下坡花岗岩仪仗广场 + 三山楼西广场 + 南主校门前广场
    ctx.fillStyle = '#475569';
    ctx.fillRect(mapX(-60), mapZ(25.5), mapX(60) - mapX(-60), mapZ(51) - mapZ(25.5));
    ctx.fillRect(mapX(6.5), mapZ(53.2), mapX(34.2) - mapX(6.5), mapZ(118.5) - mapZ(53.2));
    ctx.fillRect(mapX(353), mapZ(202), mapX(395) - mapX(353), mapZ(226) - mapZ(202));
    ctx.fillRect(mapX(-18), mapZ(394), mapX(72) - mapX(-18), mapZ(426) - mapZ(394));

    // 中轴礼仪大道百年世纪鼎环岛金色地标 (26.6, 300.2)
    ctx.fillStyle = '#d97706';
    ctx.strokeStyle = '#fef08a';
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.arc(mapX(26.6), mapZ(300.2), 6.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 南主校门双红褐砖门楼 + 校名石花坛岛 (学府路1号门)
    ctx.fillStyle = '#9c4338';
    ctx.strokeStyle = '#fde68a';
    ctx.lineWidth = 1.6;
    ctx.fillRect(mapX(-5.3), mapZ(395.2), mapX(5.3) - mapX(-5.3), mapZ(403.8) - mapZ(395.2));
    ctx.strokeRect(mapX(-5.3), mapZ(395.2), mapX(5.3) - mapX(-5.3), mapZ(403.8) - mapZ(395.2));
    ctx.fillRect(mapX(49.3), mapZ(395.2), mapX(59.9) - mapX(49.3), mapZ(403.8) - mapZ(395.2));
    ctx.strokeRect(mapX(49.3), mapZ(395.2), mapX(59.9) - mapX(49.3), mapZ(403.8) - mapZ(395.2));
    ctx.fillStyle = '#22c55e';
    ctx.beginPath();
    ctx.ellipse(mapX(27.3), mapZ(412.2), Math.max(4, mapX(34.7) - mapX(27.3)), Math.max(3, mapZ(416.8) - mapZ(412.2)), 0, 0, Math.PI * 2);
    ctx.fill();

    // 高亮 3 座东湖跨河桥梁
    for (const br of this.district.bridges) {
      ctx.beginPath();
      ctx.moveTo(mapX(br.westEnd[0]), mapZ(br.westEnd[1]));
      ctx.lineTo(mapX(br.eastEnd[0]), mapZ(br.eastEnd[1]));
      ctx.strokeStyle = '#f5c784';
      ctx.lineWidth = 5.4;
      ctx.stroke();
    }

    // 周边真实学院轮廓（三山楼醒目砖红色，扩展至东区能源/汽车学院）
    for (const bld of this.district.buildings) {
      if (Math.hypot(bld.center[0], bld.center[1]) > 740) continue;
      if (bld.id === '327916194') {
        drawPoly(bld.footprint, '#9c4338', '#fde68a');
      } else {
        drawPoly(bld.footprint, '#334155', '#475569');
      }
    }

    // 校园打卡 网红打卡环岛红金标记 (128.0, -138.5)
    const rx = mapX(128.0);
    const rz = mapZ(-138.5);
    ctx.fillStyle = '#e11d48';
    ctx.strokeStyle = '#fde68a';
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.arc(rx, rz, 6.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 中心图书馆真实轮廓
    drawPoly(this.district.libraryFootprint, '#d97706', '#fde68a');

    // 校园补给餐车标识（电气学院北侧路边）
    const shx = mapX(CAMPUS_SHOP_POS.x);
    const shz = mapZ(CAMPUS_SHOP_POS.z);
    ctx.fillStyle = '#0284c7';
    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 2.0;
    ctx.fillRect(shx - 10, shz - 6, 20, 12);
    ctx.strokeRect(shx - 10, shz - 6, 20, 12);

    // 真实校巴站点
    for (const poi of this.district.pois) {
      if (poi.kind !== 'bus_stop') continue;
      const sx = mapX(poi.pos[0]);
      const sz = mapZ(poi.pos[1]);
      ctx.fillStyle = '#22c55e';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(sx, sz, 5.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // 金色可漫游边界框
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 2.6;
    ctx.strokeRect(mapX(b.minX), mapZ(b.minZ), mapX(b.maxX) - mapX(b.minX), mapZ(b.maxZ) - mapZ(b.minZ));
  }

  private drawCampusMap(
    ctx: CanvasRenderingContext2D,
    cw: number,
    ch: number,
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    isFullMap: boolean,
    playerX: number,
    playerZ: number,
    cameraYaw: number,
    vehicles: VehicleSnapshot[],
    missionTarget: [number, number] | null,
    wantedLevel: number,
    securityPositions: [number, number][],
    customTarget: [number, number] | null,
    remotePlayers: { name: string; x: number; z: number; wantedLevel?: number; bounty?: number }[] = [],
    storyTarget: [number, number] | null = null
  ) {
    ctx.fillStyle = '#0f1b29';
    ctx.fillRect(0, 0, cw, ch);

    // 一步从离屏静态底图裁剪贴出（耗时 < 0.1ms）
    const bm = this.baseMapBounds;
    const bw = this.baseMapCanvas.width;
    const bh = this.baseMapCanvas.height;
    const sx = ((minX - bm.minX) / (bm.maxX - bm.minX)) * bw;
    const sy = ((minZ - bm.minZ) / (bm.maxZ - bm.minZ)) * bh;
    const sw = ((maxX - minX) / (bm.maxX - bm.minX)) * bw;
    const sh = ((maxZ - minZ) / (bm.maxZ - bm.minZ)) * bh;
    ctx.drawImage(this.baseMapCanvas, sx, sy, sw, sh, 0, 0, cw, ch);

    const mapX = (x: number) => ((x - minX) / (maxX - minX)) * cw;
    const mapZ = (z: number) => ((z - minZ) / (maxZ - minZ)) * ch;

    // 全屏大地图绘制真实学院中文标签
    if (isFullMap) {
      ctx.font = 'bold 12px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const labeled = new Set<string>();
      const putLabel = (text: string, wx: number, wz: number, color = '#f8fafc') => {
        const lx = mapX(wx);
        const lz = mapZ(wz);
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(10, 16, 26, 0.9)';
        ctx.strokeText(text, lx, lz);
        ctx.fillStyle = color;
        ctx.fillText(text, lx, lz);
      };
      putLabel('图书馆', 0, -6, '#fde68a');
      putLabel('补给餐车', CAMPUS_SHOP_POS.x, CAMPUS_SHOP_POS.z - 8, '#7dd3fc');
      putLabel('I♥CAMPUS', 128.0, -138.5, '#fda4af');
      putLabel('三岔路口', 376.0, -98.0, '#86efac');
      putLabel('C区', 308.0, -118.0, '#e2e8f0');
      for (const bld of this.district.buildings) {
        if (!bld.name || bld.name === 'C区' || bld.name === 'C区楼群' || labeled.has(bld.name)) continue;
        if (Math.hypot(bld.center[0], bld.center[1]) > 740) continue;
        labeled.add(bld.name);
        const shortName = bld.name.replace(/^青春校园/, '');
        putLabel(shortName, bld.center[0], bld.center[1], bld.id === '327916194' ? '#fed7aa' : '#e2e8f0');
      }
    }

    // 可驾驶载具实时图标
    for (const v of vehicles) {
      const vx = mapX(v.x);
      const vz = mapZ(v.z);
      if (vx < 0 || vx > cw || vz < 0 || vz > ch) continue;
      if (v.id === 'security_patrol') {
        const flashRed = Math.floor(performance.now() / 220) % 2 === 0;
        ctx.fillStyle = wantedLevel > 0 ? (flashRed ? '#ef4444' : '#3b82f6') : '#93c5fd';
        ctx.beginPath();
        ctx.arc(vx, vz, (wantedLevel > 0 ? 4.2 : 2.8) * (isFullMap ? 1.25 : 1), 0, Math.PI * 2);
        ctx.fill();
      } else if (v.id.startsWith('meituan_')) {
        ctx.fillStyle = '#ffd100';
        ctx.strokeStyle = '#111827';
        ctx.lineWidth = 1.0;
        ctx.beginPath();
        ctx.arc(vx, vz, isFullMap ? 3.4 : 2.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (v.id.startsWith('jd_')) {
        ctx.fillStyle = '#f43f5e';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.0;
        ctx.beginPath();
        ctx.arc(vx, vz, isFullMap ? 3.4 : 2.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.fillStyle = v.kind === 'bus' ? '#f59e0b' : v.kind === 'bike' ? '#2dd4bf' : '#e2e8f0';
        const r = (v.kind === 'bus' ? 3.0 : v.kind === 'bike' ? 1.8 : 2.3) * (isFullMap ? 1.25 : 1);
        ctx.beginPath();
        ctx.arc(vx, vz, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 保卫处保安实时标点
    for (const [sx, sz] of securityPositions) {
      const gx = mapX(sx);
      const gz = mapZ(sz);
      const flash = Math.sin(performance.now() * 0.016) > 0;
      ctx.fillStyle = wantedLevel > 0 ? (flash ? '#ef4444' : '#3b82f6') : '#60a5fa';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.0;
      ctx.beginPath();
      ctx.arc(gx, gz, (wantedLevel > 0 ? 3.6 : 2.4) * (isFullMap ? 1.25 : 1), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // 任务目标金色脉冲标点
    if (missionTarget) {
      const tx = mapX(missionTarget[0]);
      const tz = mapZ(missionTarget[1]);
      ctx.strokeStyle = '#fbbf24';
      ctx.fillStyle = 'rgba(251, 191, 36, 0.35)';
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.arc(tx, tz, (isFullMap ? 7.5 : 5.2) + Math.sin(performance.now() * 0.008) * 1.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // 核心主线目标醒目双圈金色脉冲标记
    if (storyTarget) {
      const sx = mapX(storyTarget[0]);
      const sz = mapZ(storyTarget[1]);
      const clampedX = Math.max(8, Math.min(cw - 8, sx));
      const clampedZ = Math.max(8, Math.min(ch - 8, sz));
      const pulse = Math.sin(performance.now() * 0.009) * 1.8;
      ctx.strokeStyle = '#fde047';
      ctx.fillStyle = 'rgba(245, 158, 11, 0.55)';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(clampedX, clampedZ, (isFullMap ? 9.5 : 6.4) + pulse, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      if (isFullMap) {
        ctx.font = 'bold 13px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillStyle = '#fde047';
        ctx.textAlign = 'center';
        ctx.fillText('🏆主线', sx, sz - 14);
      }
    }

    // 自定义紫色导航标点（局部雷达超出范围时贴边提示）
    if (customTarget) {
      const tx = mapX(customTarget[0]);
      const tz = mapZ(customTarget[1]);
      const clampedX = Math.max(8, Math.min(cw - 8, tx));
      const clampedZ = Math.max(8, Math.min(ch - 8, tz));
      ctx.strokeStyle = '#c084fc';
      ctx.fillStyle = 'rgba(192, 132, 252, 0.42)';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(clampedX, clampedZ, (isFullMap ? 7.5 : 5.2) + Math.sin(performance.now() * 0.009) * 1.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      if (isFullMap) {
        ctx.beginPath();
        ctx.moveTo(mapX(playerX), mapZ(playerZ));
        ctx.lineTo(tx, tz);
        ctx.setLineDash([6, 5]);
        ctx.strokeStyle = 'rgba(192, 132, 252, 0.72)';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // 在线真人好友标记（被保卫处通缉时红蓝爆闪，3星悬赏附加金色外圈）
    const flashRed = Math.floor(performance.now() / 220) % 2 === 0;
    for (const rp of remotePlayers) {
      const rx = mapX(rp.x);
      const rz = mapZ(rp.z);
      const isWanted = (rp.wantedLevel ?? 0) > 0;
      const bounty = rp.bounty ?? 0;
      if (bounty > 0) {
        ctx.strokeStyle = flashRed ? '#fbbf24' : '#ef4444';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.arc(rx, rz, isFullMap ? 11.5 : 8.5, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = isWanted ? (flashRed ? '#ef4444' : '#3b82f6') : '#22d3ee';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(rx, rz, isFullMap ? (isWanted ? 6.2 : 5.2) : (isWanted ? 4.8 : 3.8), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      if (isFullMap) {
        ctx.font = 'bold 13px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillStyle = bounty > 0 ? '#fde68a' : isWanted ? '#fecaca' : '#a5f3fc';
        ctx.textAlign = 'center';
        const label =
          bounty > 0
            ? `💰¥${bounty} ${rp.name}`
            : isWanted
              ? `🚨${'★'.repeat(Math.min(3, rp.wantedLevel!))} ${rp.name}`
              : rp.name;
        ctx.fillText(label, rx, rz - 12);
      }
    }

    // 玩家位置与朝向光锥
    const px = mapX(playerX);
    const pz = mapZ(playerZ);
    ctx.save();
    ctx.translate(px, pz);
    ctx.rotate(-cameraYaw);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.28)';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, isFullMap ? 26 : 22, -Math.PI * 0.72, -Math.PI * 0.28);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#38bdf8';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    const sc = isFullMap ? 1.2 : 1.0;
    ctx.beginPath();
    ctx.moveTo(0, -6.5 * sc);
    ctx.lineTo(5 * sc, 5.5 * sc);
    ctx.lineTo(0, 3 * sc);
    ctx.lineTo(-5 * sc, 5.5 * sc);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  public updateOnlineCount(count: number): void {
    const n = Math.max(1, count);
    this.onlineBadgeEl.innerHTML = `<span class="online-dot"></span>${n} 人`;
    if (this.welcomeOnlineEl) this.welcomeOnlineEl.innerHTML = `<span class="online-dot"></span>${n} 人在线`;
  }

  public getCurrentLocationName(): string {
    return this.lastLocationText || '中心图书馆广场';
  }

  public updateGpuStatus(rendererName: string, isSoftwareGpu: boolean, isWebGL2: boolean): void {
    const row = this.pauseEl.querySelector('#pm-gpu-row') as HTMLElement | null;
    const title = this.pauseEl.querySelector('#pm-gpu-title') as HTMLElement | null;
    const desc = this.pauseEl.querySelector('#pm-gpu-desc') as HTMLElement | null;
    if (!row || !title || !desc) return;
    const shortGpu = (rendererName || '硬件 GPU')
      .replace(/^ANGLE\s*\([^,]+,\s*/i, '')
      .replace(/,?\s*Unspecified Version\)$/i, '')
      .replace(/\)$/, '')
      .slice(0, 52);
    if (isSoftwareGpu) {
      row.style.background = 'rgba(245,158,11,0.12)';
      row.style.borderColor = 'rgba(245,158,11,0.45)';
      title.style.color = '#b45309';
      title.textContent = '⚠️ 浏览器当前为 CPU 软渲染（未启用 GPU 硬件加速）';
      desc.textContent = `检测到 ${shortGpu} · 请在浏览器「设置 → 系统 → 开启图形加速」后刷新，即可开启极高 GPU 电影光影并提帧 3~5 倍！`;
    } else {
      row.style.background = 'rgba(16,185,129,0.08)';
      row.style.borderColor = 'rgba(16,185,129,0.28)';
      title.style.color = '#047857';
      title.textContent = `⚡ GPU 硬件加速渲染已启用 · ${isWebGL2 ? 'WebGL2 全管线' : 'WebGL'}`;
      desc.textContent = `当前显卡：${shortGpu} · 切换「极高」可启用 4K 软阴影 + GPU 体积丁达尔阳光 + 浅水焦散 + 电影锐化分级`;
    }
  }

  public updateQualityDescription(level: 'low' | 'medium' | 'high' | 'ultra'): void {
    const descEl = this.pauseEl.querySelector('#pm-quality-desc') as HTMLElement | null;
    if (!descEl) return;
    descEl.textContent =
      level === 'low'
        ? '流畅（MC 原版极速）· 关闭法线采样与阴影 / 远景树 LOD / 60 FPS 稳帧优先 · 460m 远景无缝雾化'
        : level === 'medium'
          ? '标准（真实 PBR 材质）· 全套砖石法线 / 1K 柔和阴影 / 微风草动 / 波光湖面 · 620m 视距'
          : level === 'high'
            ? '高清（轻量光影包）· 2K 树影软阴影 / 物理玻璃反射 / GPU 微锐化与柔和泛光 · 880m 视距'
            : '极高（🎬 GPU 电影光影大片）· 4K 宽幅阴影 / 体积丁达尔阳光 / 浅水阳光焦散 / 胶片锐化与暖阳冷影分级 / 100% 满配全景';
  }

  public updateQualityBadge(label: string): void {
    if (this.topQualityBtn) {
      this.topQualityBtn.innerHTML = `${iconSliders('ico-sm')}<span>${label}</span>`;
    }
    const activeKey: 'low' | 'medium' | 'high' | 'ultra' =
      label === '流畅' ? 'low' : label === '极高' ? 'ultra' : label === '高清' ? 'high' : 'medium';
    this.qualitySegBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.quality === activeKey);
    });
    this.updateQualityDescription(activeKey);
  }

  public addChatMessage(msg: { name: string; text: string; system?: boolean }): void {
    const row = document.createElement('div');
    row.className = msg.system ? 'chat-line system' : 'chat-line';
    const nameSpan = document.createElement('span');
    nameSpan.className = 'chat-name';
    nameSpan.textContent = msg.system ? '[校园广播] ' : `${msg.name}：`;
    const bodySpan = document.createElement('span');
    bodySpan.textContent = msg.text;
    row.append(nameSpan, bodySpan);
    this.chatListEl.appendChild(row);
    while (this.chatListEl.children.length > 6) {
      this.chatListEl.removeChild(this.chatListEl.firstChild!);
    }
    this.chatListEl.scrollTop = this.chatListEl.scrollHeight;
  }

  public get isWelcomeVisible(): boolean {
    return this.isWelcomeOpen;
  }

  public focusChatInput(): void {
    this.chatInputEl.focus();
  }

  public toggleMobileChat(): void {
    if (document.body.classList.contains('is-mobile-touch')) {
      const opening = !document.body.classList.contains('mobile-chat-open');
      document.body.classList.toggle('mobile-chat-open', opening);
      if (opening) {
        window.setTimeout(() => this.chatInputEl.focus(), 40);
      } else {
        this.chatInputEl.blur();
      }
      return;
    }
    this.chatInputEl.focus();
  }

  public update(
    playerX: number,
    playerZ: number,
    cameraYaw: number,
    speed: number,
    vehicles: VehicleSnapshot[] = [],
    missionTarget: [number, number] | null = null,
    wantedLevel = 0,
    securityPositions: [number, number][] = [],
    customTarget: [number, number] | null = null,
    remotePlayers: { name: string; x: number; z: number; wantedLevel?: number; bounty?: number }[] = [],
    storyTarget: [number, number] | null = null
  ) {
    const speedText = `${(speed * 3.6).toFixed(0)} km/h`;
    if (speedText !== this.lastSpeedText) {
      this.lastSpeedText = speedText;
      this.speedEl.textContent = speedText;
    }

    let nearest = '正门广场';
    let bestD = 999;
    for (const tp of this.zone.teleports) {
      const d = Math.hypot(tp.pos[0] - playerX, tp.pos[2] - playerZ);
      if (d < bestD) {
        bestD = d;
        nearest = tp.label;
      }
    }
    if (nearest !== this.lastLocationText) {
      this.lastLocationText = nearest;
      this.locationEl.textContent = nearest;
      this.areaEl.textContent = nearest;
    }

    // 左下角 GTA 玩家居中局部雷达（显示 ±165m 范围）
    const radarHalf = 165;
    this.drawCampusMap(
      this.minimapCtx,
      this.minimapCanvas.width,
      this.minimapCanvas.height,
      playerX - radarHalf,
      playerX + radarHalf,
      playerZ - radarHalf * 0.89,
      playerZ + radarHalf * 0.89,
      false,
      playerX,
      playerZ,
      cameraYaw,
      vehicles,
      missionTarget,
      wantedLevel,
      securityPositions,
      customTarget,
      remotePlayers,
      storyTarget
    );

    // 若全屏大地图打开，同步刷新整个 855m × 480m 实时地图
    if (this.isFullMapOpen) {
      const b = this.zone.bounds;
      const pad = 26;
      this.drawCampusMap(
        this.fullMapCtx,
        this.fullMapCanvas.width,
        this.fullMapCanvas.height,
        b.minX - pad,
        b.maxX + pad,
        b.minZ - pad,
        b.maxZ + pad,
        true,
        playerX,
        playerZ,
        cameraYaw,
        vehicles,
        missionTarget,
        wantedLevel,
        securityPositions,
        customTarget,
        remotePlayers,
        storyTarget
      );
    }
  }

  public updateVitals(
    hp: number,
    maxHp: number,
    weaponLabel: string,
    weaponDamage: number,
    hurtFlash: boolean,
    armor = 0
  ): void {
    const safeHp = Math.max(0, Math.round(hp));
    const safeArmor = Math.round(armor);
    const key = `${safeHp}|${maxHp}|${weaponLabel}|${weaponDamage}|${hurtFlash ? 1 : 0}|${safeArmor}`;
    if (key === this.lastVitalsKey) return;
    this.lastVitalsKey = key;
    const ratio = Math.max(0, Math.min(100, (hp / Math.max(1, maxHp)) * 100));
    this.hpTextEl.textContent = `${safeHp}/${maxHp}`;
    this.hpFillEl.style.width = `${ratio}%`;
    this.hpFillEl.classList.toggle('low', ratio <= 25);
    this.hpFillEl.classList.toggle('mid', ratio > 25 && ratio <= 50);
    const showArmor = armor > 0;
    this.armorRowEl.classList.toggle('hidden', !showArmor);
    if (showArmor) {
      this.armorFillEl.style.width = `${Math.min(100, (armor / 100) * 100)}%`;
      this.armorTextEl.textContent = `${safeArmor}/100`;
    }
    this.weaponPillEl.textContent = `${weaponLabel}（攻 ${weaponDamage}）`;
    this.vitalsBoxEl.classList.toggle('hurt', hurtFlash);
  }

  public toggleRankPopover(force?: boolean): void {
    const next = force !== undefined ? force : !this.isRankOpen;
    this.isRankOpen = next;
    this.rankPopoverEl.classList.toggle('hidden', !next);
  }

  public updateRankPopover(html: string): void {
    this.rankBodyEl.innerHTML = html;
  }

  public toggleEmoteBar(force?: boolean): void {
    const next = force !== undefined ? force : !this.isEmoteOpen;
    this.isEmoteOpen = next;
    this.emoteBarEl.classList.toggle('hidden', !next);
  }

  public togglePhotoMode(force?: boolean): void {
    const next = force !== undefined ? force : !this.isPhotoMode;
    this.isPhotoMode = next;
    document.body.classList.toggle('photo-mode', next);
    this.photoPillEl.classList.toggle('hidden', !next);
    if (next) {
      this.toggleRankPopover(false);
      this.toggleEmoteBar(false);
    }
  }

  public markShopOwned(ownedWeapons: string[], ownedVehicles: string[], hasGlider: boolean): void {
    const ownedSet = new Set<string>([...ownedWeapons, ...ownedVehicles, ...(hasGlider ? ['glider'] : [])]);
    this.shopEl.querySelectorAll<HTMLButtonElement>('[data-item]').forEach((btn) => {
      const id = btn.dataset.item || '';
      const isOwned = ownedSet.has(id);
      btn.classList.toggle('owned', isOwned);
      const oldTag = btn.querySelector('.shop-owned-tag');
      if (isOwned && !oldTag) {
        const span = document.createElement('span');
        span.className = 'shop-owned-tag';
        span.textContent = id === 'glider' ? '已拥有' : '已购·免费领';
        btn.querySelector('.si-top > span')?.appendChild(span);
      } else if (!isOwned && oldTag) {
        oldTag.remove();
      }
    });
  }

  private syncBackpackWantedUi(): void {
    const lvl = this.lastWantedLevel;
    this.backpackClearBtn.classList.toggle('urgent', lvl === 1 || lvl === 2);
    this.backpackClearBtn.classList.toggle('blocked', lvl >= 3);
    if (lvl <= 0) {
      this.backpackClearDescEl.textContent = '当前无通缉 · 解除 1~2 星保卫处追查';
    } else if (lvl <= 2) {
      this.backpackClearDescEl.textContent = `当前 ${'★'.repeat(lvl)} 保卫处追查中 · 点击立即消星！`;
    } else {
      this.backpackClearDescEl.textContent = '当前 ★★★ 红色通缉 · 导员已无法求情';
    }
  }

  private renderBackpackContent(): void {
    const opts = this.lastBackpackOpts;
    this.backpackCashEl.textContent = `余额 ¥${Math.round(this.lastCashValue)}`;
    this.syncBackpackWantedUi();

    const wNames: Record<string, string> = {
      water_gun: '🔫 高压水枪',
      riot_shield: '🛡️ 防暴警盾',
      megaphone: '📢 恶搞大喇叭',
      water_sniper: '🎯 狙击水枪',
      rocket_launcher: '🚀 重型火箭筒',
      umbrella: '🌂 长柄雨伞',
      broom: '🧹 保洁长扫把',
      textbook: '📘 高数砖头书',
      cone: '🚧 反光交通锥',
      branch: '🌿 粗树枝',
    };
    const vNames: Record<string, string> = {
      gold_supercar: '🏎️ 黄金超跑',
      campus_tank: '🛡️ 重装坦克',
      reindeer_sleigh: '🦌 驯鹿雪橇车',
    };

    const itemsHtml: string[] = [];
    if (opts.hasSantaPack) {
      const wearingSanta = opts.currentAvatarId === 'santa-claus';
      itemsHtml.push(
        `<button type="button" class="bp-item-chip ${wearingSanta ? 'active' : ''}" data-bp-santa="1" style="border-color:#dc2626;background:${wearingSanta ? 'linear-gradient(135deg,#dc2626,#b91c1c)' : 'linear-gradient(135deg,#fef2f2,#fffbeb)'};color:${wearingSanta ? '#fff' : '#991b1b'};"><span>🎅 圣诞老人皮肤</span><small>${wearingSanta ? '已穿戴·切回' : '活动限定·穿戴'}</small></button>`
      );
      itemsHtml.push(
        `<button type="button" class="bp-item-chip vehicle" data-bp-veh="reindeer_sleigh" style="border-color:#d97706;background:linear-gradient(135deg,#fffbeb,#fef2f2);color:#92400e;"><span>🦌 驯鹿雪橇车</span><small>限定召唤</small></button>`
      );
    }
    const allBagWeapons: WeaponKind[] = [...opts.ownedWeapons];
    for (const pw of opts.carriedPickups) {
      if (!allBagWeapons.includes(pw)) allBagWeapons.push(pw);
    }
    if (opts.equippedWeaponKind && opts.equippedWeaponKind in WEAPON_DEFS) {
      const eqKind = opts.equippedWeaponKind as WeaponKind;
      if (!allBagWeapons.includes(eqKind)) allBagWeapons.push(eqKind);
    }
    for (const w of allBagWeapons) {
      const isEq = opts.equippedWeaponKind === w;
      const def = WEAPON_DEFS[w];
      const dmgText = def && def.damage > 0 ? `攻${def.damage}` : '特效';
      const label = wNames[w] || (def ? `${def.icon} ${def.label}` : w);
      itemsHtml.push(
        `<button type="button" class="bp-item-chip ${isEq ? 'active' : ''}" data-bp-eq="${w}"><span>${label}</span><small>${isEq ? `已装备·${dmgText}` : `切装·${dmgText}`}</small></button>`
      );
    }
    if (opts.equippedWeaponKind) {
      itemsHtml.push(
        `<button type="button" class="bp-item-chip unequip" data-bp-unequip="1"><span>✊ 收起武器</span><small>空手·留包</small></button>`
      );
    }
    for (const v of opts.ownedVehicles) {
      if (v === 'reindeer_sleigh') continue; // 已在上方限定卡片置顶展示
      itemsHtml.push(
        `<button type="button" class="bp-item-chip vehicle" data-bp-veh="${v}"><span>${vNames[v] || v}</span><small>召回身旁</small></button>`
      );
    }
    if (opts.hasGlider) {
      itemsHtml.push(`<div class="bp-item-chip passive"><span>🪂 便携滑翔翼</span><small>空中 Space</small></div>`);
    }
    if ((opts.smokeCharges ?? 0) > 0) {
      itemsHtml.push(
        `<button type="button" class="bp-item-chip consumable" data-bp-smoke="1"><span>💨 烟雾弹 ×${opts.smokeCharges}</span><small>释放</small></button>`
      );
    }
    if ((opts.nitroCharges ?? 0) > 0) {
      itemsHtml.push(`<div class="bp-item-chip passive"><span>🔥 氮气瓶 ×${opts.nitroCharges}</span><small>驾车按 N</small></div>`);
    }

    if (itemsHtml.length === 0) {
      this.backpackOwnedEl.innerHTML = `<div class="bp-empty">暂无已购高级装备（可前往电气学院北侧补给餐车选购）</div>`;
      return;
    }

    this.backpackOwnedEl.innerHTML = `<div class="bp-owned-grid">${itemsHtml.join('')}</div>`;
    this.backpackOwnedEl.querySelector<HTMLButtonElement>('[data-bp-santa]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onToggleSantaSkin?.();
    });
    this.backpackOwnedEl.querySelectorAll<HTMLButtonElement>('[data-bp-eq]').forEach((b) => {
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        const wId = b.dataset.bpEq as WeaponKind | undefined;
        if (wId && wId in WEAPON_DEFS) {
          this.callbacks.onEquipOwnedWeapon?.(wId);
        }
      });
    });
    this.backpackOwnedEl.querySelector<HTMLButtonElement>('[data-bp-unequip]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onUnequipWeapon?.();
    });
    this.backpackOwnedEl.querySelectorAll<HTMLButtonElement>('[data-bp-veh]').forEach((b) => {
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        this.toggleBackpack(false);
        this.callbacks.onRecallOwnedVehicle?.(b.dataset.bpVeh as 'gold_supercar' | 'campus_tank' | 'reindeer_sleigh');
      });
    });
    this.backpackOwnedEl.querySelector<HTMLButtonElement>('[data-bp-smoke]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleBackpack(false);
      this.callbacks.onUseSmoke?.();
    });
  }

  public updateArmory(opts: {
    ownedWeapons: ('water_gun' | 'water_sniper' | 'rocket_launcher' | 'megaphone' | 'riot_shield')[];
    carriedPickups?: WeaponKind[];
    ownedVehicles: ('gold_supercar' | 'campus_tank' | 'reindeer_sleigh')[];
    hasGlider: boolean;
    hasSantaPack?: boolean;
    currentAvatarId?: string;
    unlockedTitles: { id: string; label: string }[];
    activeTitle: string;
    badgesCount: number;
    equippedWeaponKind?: string | null;
    smokeCharges?: number;
    nitroCharges?: number;
  }): void {
    const carriedPickups = opts.carriedPickups ?? [];
    this.lastBackpackOpts = {
      ownedWeapons: opts.ownedWeapons,
      carriedPickups,
      ownedVehicles: opts.ownedVehicles,
      hasGlider: opts.hasGlider,
      hasSantaPack: Boolean(opts.hasSantaPack),
      currentAvatarId: opts.currentAvatarId ?? 'campus-student',
      equippedWeaponKind: opts.equippedWeaponKind ?? null,
      smokeCharges: opts.smokeCharges ?? 0,
      nitroCharges: opts.nitroCharges ?? 0,
    };
    if (this.isBackpackOpen) {
      this.renderBackpackContent();
    }
    if (!this.armoryBodyEl) return;
    const wNames: Record<string, string> = {
      water_gun: '🔫 高压水枪',
      riot_shield: '🛡️ 防暴警盾',
      megaphone: '📢 恶搞大喇叭',
      water_sniper: '🎯 狙击水枪',
      rocket_launcher: '🚀 重型火箭筒',
      umbrella: '🌂 长柄雨伞',
      broom: '🧹 保洁长扫把',
      textbook: '📘 高数砖头书',
      cone: '🚧 反光交通锥',
      branch: '🌿 粗树枝',
    };
    const vNames: Record<string, string> = {
      gold_supercar: '🏎️ 黄金超跑',
      campus_tank: '🛡️ 重装坦克',
      reindeer_sleigh: '🦌 驯鹿雪橇车',
    };
    const santaHtml = opts.hasSantaPack
      ? `<div class="armory-grid" style="margin-bottom:4px;"><button class="armory-chip ${opts.currentAvatarId === 'santa-claus' ? 'active' : ''}" data-arm-santa="1" style="border-color:#dc2626;">🎅 ${opts.currentAvatarId === 'santa-claus' ? '已穿戴圣诞老人（切回）' : '穿戴圣诞老人皮肤'}</button><button class="armory-chip" data-rc-v="reindeer_sleigh" style="border-color:#d97706;">🦌 召唤驯鹿雪橇车</button></div>`
      : '';
    const allArmoryWeapons: WeaponKind[] = [...opts.ownedWeapons];
    for (const pw of carriedPickups) {
      if (!allArmoryWeapons.includes(pw)) allArmoryWeapons.push(pw);
    }
    const wHtml = allArmoryWeapons.length > 0
      ? allArmoryWeapons.map((w) => {
          const def = WEAPON_DEFS[w];
          const dmgText = def && def.damage > 0 ? ` 攻${def.damage}` : '';
          const isEq = opts.equippedWeaponKind === w;
          return `<button class="armory-chip ${isEq ? 'active' : ''}" data-eq-w="${w}">${wNames[w] || w}${dmgText}</button>`;
        }).join('')
      : `<span style="font-size:11.5px;color:var(--ink-2)">暂未购买或拾取武器（可拾取校园物件或前往补给餐车选购）</span>`;
    const vHtml = opts.ownedVehicles.length > 0
      ? opts.ownedVehicles.map((v) => `<button class="armory-chip" data-rc-v="${v}">召回 ${vNames[v] || v}</button>`).join('')
      : `<span style="font-size:11.5px;color:var(--ink-2)">暂未购买专属载具</span>`;
    const tHtml = opts.unlockedTitles
      .map((t) => `<button class="armory-chip ${t.id === opts.activeTitle ? 'active' : ''}" data-title-id="${t.id}">${t.label}</button>`)
      .join('');
    this.armoryBodyEl.innerHTML = `
      <div style="font-size:11.5px;color:var(--ink-2);margin-bottom:4px;">探索金徽章：<strong>${opts.badgesCount}/10</strong> · 滑翔翼：<strong>${opts.hasGlider ? '已拥有（空中按 Space）' : '未拥有'}</strong>${opts.hasSantaPack ? ' · <strong style="color:#dc2626;">🎅 圣诞限定套餐已解锁</strong>' : ''}</div>
      ${santaHtml}
      <div class="armory-grid">${wHtml}</div>
      <div class="armory-grid">${vHtml}</div>
      <div style="font-size:11px;color:var(--ink-2);margin-top:6px;">切换头顶荣誉称号：</div>
      <div class="armory-grid">${tHtml}</div>
    `;
    this.armoryBodyEl.querySelector<HTMLButtonElement>('[data-arm-santa]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onToggleSantaSkin?.();
    });
    this.armoryBodyEl.querySelectorAll<HTMLButtonElement>('[data-eq-w]').forEach((b) => {
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        const wId = b.dataset.eqW as WeaponKind | undefined;
        if (wId && wId in WEAPON_DEFS) {
          this.callbacks.onEquipOwnedWeapon?.(wId);
        }
      });
    });
    this.armoryBodyEl.querySelectorAll<HTMLButtonElement>('[data-rc-v]').forEach((b) => {
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        this.callbacks.onRecallOwnedVehicle?.(b.dataset.rcV as 'gold_supercar' | 'campus_tank' | 'reindeer_sleigh');
      });
    });
    this.armoryBodyEl.querySelectorAll<HTMLButtonElement>('[data-title-id]').forEach((b) => {
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        this.callbacks.onSelectTitle?.(b.dataset.titleId || 'campus_newbie');
      });
    });
  }
}
