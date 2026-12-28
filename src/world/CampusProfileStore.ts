export type OwnableWeaponId =
  | 'water_gun'
  | 'water_sniper'
  | 'rocket_launcher'
  | 'megaphone'
  | 'riot_shield';

export type OwnableVehicleId = 'gold_supercar' | 'campus_tank' | 'reindeer_sleigh';

export interface CampusProfileData {
  v: 1;
  cash: number;
  score: number;
  topSpeedKmh: number;
  deliveriesDone: number;
  taxiDone: number;
  ownedWeapons: OwnableWeaponId[];
  ownedVehicles: OwnableVehicleId[];
  hasGlider: boolean;
  hasSantaPack: boolean;
  badgesMask: number;
  activeTitle: string;
}

export interface TitleDef {
  id: string;
  label: string;
  desc: string;
}

export const TITLE_CATALOG: TitleDef[] = [
  { id: 'campus_newbie', label: '校园新生', desc: '默认初始称号' },
  { id: 'delivery_ace', label: '🛵 外卖战神', desc: '累计完成 5 单校园闪送' },
  { id: 'speed_demon', label: '🏎️ 东湖车神', desc: '最高测速达到 85 km/h' },
  { id: 'tycoon', label: '👑 校园首富', desc: '饭卡余额达到 ¥1,000' },
  { id: 'explorer_master', label: '🧭 探索大师', desc: '集齐全部 10 枚探索金徽章' },
  { id: 'tank_commander', label: '🛡️ 重装校霸', desc: '拥有重装主战坦克' },
  { id: 'sky_glider', label: '🪂 苍穹飞侠', desc: '拥有便携滑翔翼' },
  { id: 'santa_vip', label: '🎅 圣诞限定使者', desc: '获赠圣诞夜管理员限定套餐' },
  { id: 'story_legend', label: '🏆 校园传奇', desc: '通关主线第二卷（全部 8 章）' },
];

const PROFILE_KEY = 'campus_profile_v1';
const UID_KEY = 'campus_uid_v1';
const AUTH_KEY = 'campus_auth_v1';

export interface PlayerAuthSession {
  token: string;
  uid: string;
  username: string;
}

export function loadAuthSession(): PlayerAuthSession | null {
  try {
    const raw = localStorage.getItem(AUTH_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PlayerAuthSession>;
    if (parsed && typeof parsed.token === 'string' && typeof parsed.uid === 'string' && typeof parsed.username === 'string') {
      return { token: parsed.token, uid: parsed.uid, username: parsed.username };
    }
  } catch { /* ignore */ }
  return null;
}

export function saveAuthSession(session: PlayerAuthSession): void {
  try { localStorage.setItem(AUTH_KEY, JSON.stringify(session)); } catch { /* ignore */ }
}

export function clearAuthSession(): void {
  try { localStorage.removeItem(AUTH_KEY); } catch { /* ignore */ }
}

export function setPlayerUid(uid: string): void {
  if (!/^u_[a-z0-9]{8,20}$/.test(uid)) return;
  try { localStorage.setItem(UID_KEY, uid); } catch { /* ignore */ }
}

export function resetGuestUid(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let suffix = '';
  try {
    const buf = new Uint8Array(12);
    crypto.getRandomValues(buf);
    for (let i = 0; i < buf.length; i++) suffix += alphabet[buf[i] % alphabet.length];
  } catch {
    for (let i = 0; i < 12; i++) suffix += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  const uid = `u_${suffix}`;
  try { localStorage.setItem(UID_KEY, uid); } catch { /* ignore */ }
  return uid;
}

/** 获取或生成稳定的匿名设备玩家 UID（形如 u_xxxxxxxxxxxx） */
export function getOrCreatePlayerUid(): string {
  try {
    const existing = localStorage.getItem(UID_KEY);
    if (existing && /^u_[a-z0-9]{8,20}$/.test(existing)) return existing;
  } catch { /* ignore */ }
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let suffix = '';
  try {
    const buf = new Uint8Array(12);
    crypto.getRandomValues(buf);
    for (let i = 0; i < buf.length; i++) suffix += alphabet[buf[i] % alphabet.length];
  } catch {
    for (let i = 0; i < 12; i++) suffix += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  const uid = `u_${suffix}`;
  try { localStorage.setItem(UID_KEY, uid); } catch { /* ignore */ }
  return uid;
}
const VALID_WEAPONS = new Set<OwnableWeaponId>([
  'water_gun',
  'water_sniper',
  'rocket_launcher',
  'megaphone',
  'riot_shield',
]);
const VALID_VEHICLES = new Set<OwnableVehicleId>(['gold_supercar', 'campus_tank', 'reindeer_sleigh']);

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function createDefaultProfile(): CampusProfileData {
  return {
    v: 1,
    cash: 50,
    score: 0,
    topSpeedKmh: 0,
    deliveriesDone: 0,
    taxiDone: 0,
    ownedWeapons: [],
    ownedVehicles: [],
    hasGlider: false,
    hasSantaPack: false,
    badgesMask: 0,
    activeTitle: 'campus_newbie',
  };
}

/** 从 localStorage 读取受限结构的核心存档（体积恒定 < 500B，零无限增长） */
export function loadCampusProfile(): CampusProfileData {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (!raw) return createDefaultProfile();
    const parsed = JSON.parse(raw) as Partial<CampusProfileData>;
    const ownedWeapons = Array.isArray(parsed.ownedWeapons)
      ? Array.from(new Set(parsed.ownedWeapons.filter((w): w is OwnableWeaponId => VALID_WEAPONS.has(w as OwnableWeaponId)))).slice(0, 5)
      : [];
    const ownedVehicles = Array.isArray(parsed.ownedVehicles)
      ? Array.from(new Set(parsed.ownedVehicles.filter((v): v is OwnableVehicleId => VALID_VEHICLES.has(v as OwnableVehicleId)))).slice(0, 3)
      : [];
    const activeTitle =
      typeof parsed.activeTitle === 'string' && TITLE_CATALOG.some((t) => t.id === parsed.activeTitle)
        ? parsed.activeTitle
        : 'campus_newbie';
    const hasSantaPack = Boolean(parsed.hasSantaPack);
    return {
      v: 1,
      cash: clampInt(parsed.cash, 0, 999999, 50),
      score: clampInt(parsed.score, 0, 9999999, 0),
      topSpeedKmh: clampInt(parsed.topSpeedKmh, 0, 300, 0),
      deliveriesDone: clampInt(parsed.deliveriesDone, 0, 99999, 0),
      taxiDone: clampInt(parsed.taxiDone, 0, 99999, 0),
      ownedWeapons,
      ownedVehicles,
      hasGlider: Boolean(parsed.hasGlider),
      hasSantaPack,
      badgesMask: clampInt(parsed.badgesMask, 0, 1023, 0),
      activeTitle,
    };
  } catch {
    return createDefaultProfile();
  }
}

export function saveCampusProfile(data: CampusProfileData): void {
  try {
    const compact: CampusProfileData = {
      v: 1,
      cash: clampInt(data.cash, 0, 999999, 50),
      score: clampInt(data.score, 0, 9999999, 0),
      topSpeedKmh: clampInt(data.topSpeedKmh, 0, 300, 0),
      deliveriesDone: clampInt(data.deliveriesDone, 0, 99999, 0),
      taxiDone: clampInt(data.taxiDone, 0, 99999, 0),
      ownedWeapons: Array.from(new Set(data.ownedWeapons.filter((w) => VALID_WEAPONS.has(w)))).slice(0, 5),
      ownedVehicles: Array.from(new Set(data.ownedVehicles.filter((v) => VALID_VEHICLES.has(v)))).slice(0, 3),
      hasGlider: Boolean(data.hasGlider),
      hasSantaPack: Boolean(data.hasSantaPack),
      badgesMask: clampInt(data.badgesMask, 0, 1023, 0),
      activeTitle: TITLE_CATALOG.some((t) => t.id === data.activeTitle) ? data.activeTitle : 'campus_newbie',
    };
    localStorage.setItem(PROFILE_KEY, JSON.stringify(compact));
  } catch {
    // ignore storage quota errors
  }
}

export function countBits10(mask: number): number {
  let m = mask & 1023;
  let c = 0;
  while (m) {
    c += m & 1;
    m >>= 1;
  }
  return c;
}

export function getUnlockedTitles(data: CampusProfileData, storyCompleted: number): TitleDef[] {
  return TITLE_CATALOG.filter((t) => {
    if (t.id === 'campus_newbie') return true;
    if (t.id === 'delivery_ace') return data.deliveriesDone >= 5;
    if (t.id === 'speed_demon') return data.topSpeedKmh >= 85;
    if (t.id === 'tycoon') return data.cash >= 1000;
    if (t.id === 'explorer_master') return countBits10(data.badgesMask) >= 10;
    if (t.id === 'tank_commander') return data.ownedVehicles.includes('campus_tank');
    if (t.id === 'sky_glider') return data.hasGlider;
    if (t.id === 'santa_vip') return data.hasSantaPack;
    if (t.id === 'story_legend') return storyCompleted >= 8;
    return false;
  });
}

export function getTitleLabel(id: string): string {
  return TITLE_CATALOG.find((t) => t.id === id)?.label ?? '校园新生';
}
