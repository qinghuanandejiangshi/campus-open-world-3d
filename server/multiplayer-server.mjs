/**
 * 校园风云（Campus Open World 3D）— 开源社区精简多人联机中继服务
 *
 * 设计定位（Community Open-Source Edition）：
 * - 纯内存无状态 WebSocket 联机中继，支持 20Hz 状态合批广播 + 185m AOI 视野裁剪
 * - 完整支持多人同屏漫游、公屏聊天、多人搭车/下车、载具鸣笛、武器互动、通缉/赏金与任务捷报
 * - 不包含管理后台、不保存任何用户数据库/账号密码/IP 日志，开箱即用、零配置启动
 *
 * 环境变量：
 * - PORT        监听端口（默认 18081）
 * - HOST        监听地址（默认 127.0.0.1；公网/局域网开放可设为 0.0.0.0）
 * - MAX_PLAYERS 单房最大同时在线人数（默认 80）
 */
import http from 'node:http';
import crypto from 'node:crypto';
import { WebSocketServer } from 'ws';

const PORT = Number(process.env.PORT || 18081);
const HOST = process.env.HOST || '127.0.0.1';
const MAX_PLAYERS = Math.max(2, Math.min(200, Number(process.env.MAX_PLAYERS || 80)));
const SERVER_STARTED_AT = Date.now();

const SEAT_CAPACITY = {
  bus: 6,
  suv: 3,
  sedan: 3,
  tank: 2,
  sleigh: 2,
  scooter: 1,
  bike: 1,
};

const ALLOWED_WEAPONS = new Set([
  'branch',
  'umbrella',
  'broom',
  'textbook',
  'cone',
  'water_gun',
  'water_sniper',
  'rocket_launcher',
  'megaphone',
  'riot_shield',
]);

const ALLOWED_VEHICLES = new Set(['bike', 'scooter', 'sedan', 'suv', 'bus', 'tank', 'sleigh']);

/** @type {Map<string, any>} */
const players = new Map();

function normalizeYaw(v) {
  return Number.isFinite(v) ? Math.atan2(Math.sin(v), Math.cos(v)) : 0;
}

function clampCoord(v, min, max, fallback) {
  return Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
}

function safeName(raw) {
  const s = String(raw || '').replace(/[\r\n\t<>]/g, '').trim().slice(0, 12);
  if (s) return s;
  return `校园同学#${Math.floor(1000 + Math.random() * 9000)}`;
}

function serializePlayer(p) {
  return {
    id: p.id,
    name: p.name,
    avatarId: p.avatarId,
    x: Math.round(p.x * 100) / 100,
    y: Math.round(p.y * 100) / 100,
    z: Math.round(p.z * 100) / 100,
    yaw: Math.round(p.yaw * 1000) / 1000,
    speed: Math.round(p.speed * 100) / 100,
    pose: p.pose,
    grounded: p.grounded,
    vehKind: p.vehKind,
    rideDriverId: p.rideDriverId || null,
    seatSlot: p.seatSlot || 0,
    wantedLevel: p.wantedLevel || 0,
    weaponKind: p.weaponKind || null,
    bounty: p.bounty || 0,
  };
}

function sendJson(ws, payload) {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcast(payload, excludeId = null) {
  const text = JSON.stringify(payload);
  for (const [id, p] of players.entries()) {
    if (excludeId && id === excludeId) continue;
    if (p.ws.readyState === 1) p.ws.send(text);
  }
}

function ejectPassengersOf(driverId) {
  for (const p of players.values()) {
    if (p.rideDriverId === driverId) {
      p.rideDriverId = null;
      p.seatSlot = 0;
      broadcast({ type: 'player_alight', passengerId: p.id, driverId });
      broadcast({ type: 'player_state', ...serializePlayer(p) });
    }
  }
}

function removePlayer(playerId) {
  if (!playerId || !players.has(playerId)) return;
  players.delete(playerId);
  ejectPassengersOf(playerId);
  broadcast({ type: 'player_leave', id: playerId });
}

// ==================== HTTP 轻量入口（仅健康检查，不含任何管理后台或数据库接口） ====================
const server = http.createServer((req, res) => {
  const reqUrl = req.url || '/';
  let pathname = '/';
  try {
    pathname = new URL(reqUrl, `http://${req.headers.host || 'localhost'}`).pathname;
  } catch {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }

  if (pathname === '/health' || pathname === '/ws/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(
      JSON.stringify({
        ok: true,
        mode: 'community-oss-relay',
        online: players.size,
        maxPlayers: MAX_PLAYERS,
        uptimeSec: Math.round((Date.now() - SERVER_STARTED_AT) / 1000),
      })
    );
    return;
  }

  // 开源精简版不启用云端账号与数据库持久化，返回友好提示让客户端自动使用本地浏览器存档
  if (pathname.startsWith('/ws/auth/')) {
    res.writeHead(501, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(
      JSON.stringify({
        ok: false,
        message: '当前为开源精简联机模式，未启用云端账号数据库，你的探索进度已自动保存在本地浏览器。',
      })
    );
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ ok: false, error: 'Not Found' }));
});

// ==================== WebSocket 多人实时中继 ====================
const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });

server.on('upgrade', (request, socket, head) => {
  const pathname = (request.url || '/').split('?')[0];
  if (pathname !== '/ws' && pathname !== '/ws/' && pathname !== '/') {
    socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
    socket.destroy();
    return;
  }
  wss.handleUpgrade(request, socket, head, (ws) => {
    wss.emit('connection', ws, request);
  });
});

wss.on('connection', (ws) => {
  if (players.size >= MAX_PLAYERS) {
    sendJson(ws, { type: 'error', message: '校园房间已满，请稍后再试' });
    ws.close(1013, 'Server full');
    return;
  }

  let playerId = null;

  ws.on('pong', () => {
    if (playerId && players.has(playerId)) {
      players.get(playerId).alive = true;
    }
  });

  ws.on('message', (rawBuf) => {
    let msg;
    try {
      msg = JSON.parse(rawBuf.toString('utf8'));
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'join') {
      if (!playerId) {
        playerId = crypto.randomBytes(5).toString('hex');
        const p = {
          id: playerId,
          ws,
          name: safeName(msg.name),
          avatarId: typeof msg.avatarId === 'string' ? msg.avatarId.slice(0, 32) : 'campus-student',
          x: clampCoord(msg.x, -500, 700, 0),
          y: clampCoord(msg.y, -30, 120, 0),
          z: clampCoord(msg.z, -400, 500, 54),
          yaw: normalizeYaw(msg.yaw),
          speed: 0,
          pose: 'normal',
          grounded: true,
          vehKind: null,
          rideDriverId: null,
          seatSlot: 0,
          wantedLevel: 0,
          weaponKind: null,
          bounty: 0,
          lastChatAt: 0,
          lastHitAt: 0,
          lastAttackAt: 0,
          lastNpcHitAt: 0,
          lastHornAt: 0,
          lastBustedAt: 0,
          lastBountyClaimAt: 0,
          lastMissionAt: 0,
          lastWaterShotAt: 0,
          lastRocketAt: 0,
          lastRedAlertAt: 0,
          lastEscapedAt: 0,
          dirty: false,
          alive: true,
        };
        const others = Array.from(players.values()).map(serializePlayer);
        players.set(playerId, p);
        sendJson(ws, { type: 'welcome', id: playerId, name: p.name, players: others });
        broadcast({ type: 'player_join', player: serializePlayer(p) }, playerId);
      } else {
        const p = players.get(playerId);
        if (p) {
          p.name = safeName(msg.name);
          if (typeof msg.avatarId === 'string') p.avatarId = msg.avatarId.slice(0, 32);
          broadcast({ type: 'player_state', ...serializePlayer(p) }, playerId);
        }
      }
      return;
    }

    if (!playerId || !players.has(playerId)) return;
    const me = players.get(playerId);

    // 开源精简模式忽略遥测/后台确认消息，零数据留存
    if (msg.type === 'telemetry' || msg.type === 'admin_asset_ack') {
      return;
    }

    if (msg.type === 'state') {
      const prevVeh = me.vehKind;
      const prevAvatar = me.avatarId;
      const prevWanted = me.wantedLevel || 0;
      const prevWeapon = me.weaponKind || null;
      const prevBounty = me.bounty || 0;

      if (Number.isFinite(msg.x)) me.x = clampCoord(msg.x, -500, 700, me.x);
      if (Number.isFinite(msg.y)) me.y = clampCoord(msg.y, -30, 120, me.y);
      if (Number.isFinite(msg.z)) me.z = clampCoord(msg.z, -400, 500, me.z);
      if (Number.isFinite(msg.yaw)) me.yaw = normalizeYaw(msg.yaw);
      if (Number.isFinite(msg.speed)) me.speed = Math.max(0, Math.min(40, msg.speed));
      if (typeof msg.pose === 'string') me.pose = msg.pose.slice(0, 16);
      me.grounded = msg.grounded !== false;
      if (typeof msg.avatarId === 'string') me.avatarId = msg.avatarId.slice(0, 32);
      me.vehKind = typeof msg.vehKind === 'string' && ALLOWED_VEHICLES.has(msg.vehKind) ? msg.vehKind : null;
      if (typeof msg.weaponKind === 'string' && ALLOWED_WEAPONS.has(msg.weaponKind)) {
        me.weaponKind = msg.weaponKind;
      } else if (msg.weaponKind === null || msg.weaponKind === '') {
        me.weaponKind = null;
      }
      if (Number.isFinite(msg.wantedLevel)) {
        me.wantedLevel = Math.max(0, Math.min(3, Math.round(msg.wantedLevel)));
      }
      me.bounty = me.wantedLevel >= 3 ? 100 : 0;

      if (prevVeh && !me.vehKind) {
        ejectPassengersOf(me.id);
      }

      if (
        prevVeh !== me.vehKind ||
        prevAvatar !== me.avatarId ||
        prevWanted !== me.wantedLevel ||
        prevWeapon !== me.weaponKind ||
        prevBounty !== me.bounty
      ) {
        me.dirty = false;
        broadcast({ type: 'player_state', ...serializePlayer(me) }, playerId);
        if (me.wantedLevel > prevWanted) {
          broadcast({
            type: 'chat',
            id: 'system',
            name: '保卫处通告',
            text:
              me.wantedLevel >= 3
                ? `🚨「${me.name}」触发 ★★★ 红色通缉！全服悬赏 ¥100 击杀赏金！`
                : `🚨「${me.name}」触发 ${'★'.repeat(me.wantedLevel)} 通缉，巡逻队正全力追捕！`,
          });
        }
      } else {
        me.dirty = true;
      }
      return;
    }

    if (msg.type === 'chat') {
      const now = Date.now();
      if (now - me.lastChatAt < 500) return;
      const text = String(msg.text || '').replace(/[\r\n\t]/g, ' ').trim().slice(0, 80);
      if (!text) return;
      me.lastChatAt = now;
      broadcast({ type: 'chat', id: me.id, name: me.name, text });
      return;
    }

    if (msg.type === 'kiss') {
      const target = players.get(typeof msg.targetId === 'string' ? msg.targetId : '');
      if (!target || target.id === me.id) return;
      broadcast({
        type: 'kiss',
        fromId: me.id,
        fromName: me.name,
        targetId: target.id,
        targetName: target.name,
      });
      return;
    }

    if (msg.type === 'hit') {
      const now = Date.now();
      if (now - me.lastHitAt < 250) return;
      const target = players.get(typeof msg.targetId === 'string' ? msg.targetId : '');
      if (!target || target.id === me.id) return;
      me.lastHitAt = now;
      broadcast({
        type: 'player_hit',
        fromId: me.id,
        fromName: me.name,
        targetId: target.id,
        targetName: target.name,
        damage: Math.max(5, Math.min(200, Math.round(Number(msg.damage) || 18))),
        weaponLabel: String(msg.weaponLabel || '拳头').slice(0, 16),
        dirX: Number.isFinite(msg.dirX) ? Math.max(-1, Math.min(1, msg.dirX)) : 0,
        dirZ: Number.isFinite(msg.dirZ) ? Math.max(-1, Math.min(1, msg.dirZ)) : 1,
      });
      return;
    }

    if (msg.type === 'attack') {
      const now = Date.now();
      if (now - me.lastAttackAt < 220) return;
      me.lastAttackAt = now;
      broadcast({ type: 'player_attack', fromId: me.id, weaponLabel: String(msg.weaponLabel || '拳头').slice(0, 16) }, playerId);
      return;
    }

    if (msg.type === 'water_shot') {
      const now = Date.now();
      if (now - me.lastWaterShotAt < 150) return;
      me.lastWaterShotAt = now;
      broadcast(
        {
          type: 'player_water_shot',
          fromId: me.id,
          fromName: me.name,
          ox: clampCoord(msg.ox, -500, 700, me.x),
          oy: clampCoord(msg.oy, -30, 120, me.y + 1.3),
          oz: clampCoord(msg.oz, -400, 500, me.z),
          tx: clampCoord(msg.tx, -500, 700, me.x),
          ty: clampCoord(msg.ty, -30, 120, me.y + 1.3),
          tz: clampCoord(msg.tz, -400, 500, me.z),
          isSniper: Boolean(msg.isSniper),
        },
        playerId
      );
      return;
    }

    if (msg.type === 'rocket_shot') {
      const now = Date.now();
      if (now - me.lastRocketAt < 2800) return;
      me.lastRocketAt = now;
      broadcast(
        {
          type: 'player_rocket_shot',
          fromId: me.id,
          fromName: me.name,
          ox: clampCoord(msg.ox, -500, 700, me.x),
          oy: clampCoord(msg.oy, -30, 120, me.y + 1.3),
          oz: clampCoord(msg.oz, -400, 500, me.z),
          tx: clampCoord(msg.tx, -500, 700, me.x),
          ty: clampCoord(msg.ty, -30, 120, me.y + 1.3),
          tz: clampCoord(msg.tz, -400, 500, me.z),
        },
        playerId
      );
      return;
    }

    if (msg.type === 'npc_hit') {
      const now = Date.now();
      if (now - me.lastNpcHitAt < 150) return;
      const npcId = typeof msg.npcId === 'string' ? msg.npcId.slice(0, 48) : '';
      if (!npcId) return;
      me.lastNpcHitAt = now;
      broadcast(
        {
          type: 'npc_hit',
          fromId: me.id,
          fromName: me.name,
          npcId,
          x: clampCoord(msg.x, -500, 700, me.x),
          y: clampCoord(msg.y, -30, 120, me.y),
          z: clampCoord(msg.z, -400, 500, me.z),
          pushX: clampCoord(msg.pushX, -20, 20, 1),
          pushZ: clampCoord(msg.pushZ, -20, 20, 0),
          speed: clampCoord(msg.speed, 0, 40, 4),
          damage: Math.max(0, Math.min(120, Math.round(Number(msg.damage) || 18))),
          knockdown: Boolean(msg.knockdown),
          quote: typeof msg.quote === 'string' ? msg.quote.slice(0, 32) : '',
        },
        playerId
      );
      return;
    }

    if (msg.type === 'horn') {
      const now = Date.now();
      if (now - me.lastHornAt < 380) return;
      me.lastHornAt = now;
      const vehKind = ALLOWED_VEHICLES.has(msg.vehKind) ? msg.vehKind : 'sedan';
      broadcast(
        {
          type: 'player_horn',
          fromId: me.id,
          fromName: me.name,
          vehKind,
          x: clampCoord(msg.x, -500, 700, me.x),
          y: clampCoord(msg.y, -30, 120, me.y),
          z: clampCoord(msg.z, -400, 500, me.z),
        },
        playerId
      );
      return;
    }

    if (msg.type === 'busted') {
      const now = Date.now();
      if (now - me.lastBustedAt < 3000) return;
      me.lastBustedAt = now;
      const stars = Math.max(1, Math.min(3, Math.round(Number(msg.stars) || me.wantedLevel || 1)));
      const droppedWeapon = typeof msg.droppedWeapon === 'string' && ALLOWED_WEAPONS.has(msg.droppedWeapon) ? msg.droppedWeapon : null;
      const weaponLabel = droppedWeapon ? String(msg.weaponLabel || droppedWeapon).replace(/[\r\n\t<>]/g, '').trim().slice(0, 16) : '';
      me.wantedLevel = 0;
      me.bounty = 0;
      me.dirty = false;
      broadcast({ type: 'player_state', ...serializePlayer(me) }, playerId);
      broadcast({
        type: 'player_busted',
        id: me.id,
        name: me.name,
        stars,
        droppedWeapon,
        weaponLabel,
        x: clampCoord(msg.x, -500, 700, me.x),
        y: clampCoord(msg.y, -30, 120, me.y),
        z: clampCoord(msg.z, -400, 500, me.z),
      });
      const dropPart = droppedWeapon ? `，现场掉落了【${weaponLabel}】` : '';
      broadcast({
        type: 'chat',
        id: 'system',
        name: '保卫处通告',
        text: `🚔 全服通报：「${me.name}」触发 ${'★'.repeat(stars)} 通缉已被巡逻队当场抓获${dropPart}，带回写 500 字检讨书！`,
      });
      return;
    }

    if (msg.type === 'red_alert') {
      const now = Date.now();
      if (now - me.lastRedAlertAt < 5000) return;
      me.lastRedAlertAt = now;
      me.wantedLevel = 3;
      me.bounty = 100;
      me.dirty = false;
      const reason = String(msg.reason || '校内发生重大突发事件').replace(/[\r\n\t<>]/g, '').trim().slice(0, 36);
      broadcast({ type: 'player_state', ...serializePlayer(me) }, playerId);
      broadcast({ type: 'global_red_alert', id: me.id, name: me.name, reason, bounty: 100 });
      broadcast({
        type: 'chat',
        id: 'system',
        name: '紧急红色通缉',
        text: `🚨 全服红警：「${me.name}」触发 ★★★ 红色通缉（${reason}），全服悬赏 ¥100 击杀赏金！`,
      });
      return;
    }

    if (msg.type === 'bounty_claim') {
      const now = Date.now();
      if (now - me.lastBountyClaimAt < 3000) return;
      const killer = players.get(typeof msg.killerId === 'string' ? msg.killerId : '');
      if (!killer || killer.id === me.id || !(me.bounty > 0)) return;
      me.lastBountyClaimAt = now;
      const amount = me.bounty;
      const scoreGain = 200;
      const droppedWeapon = typeof msg.droppedWeapon === 'string' && ALLOWED_WEAPONS.has(msg.droppedWeapon) ? msg.droppedWeapon : null;
      const weaponLabel = droppedWeapon ? String(msg.weaponLabel || droppedWeapon).replace(/[\r\n\t<>]/g, '').trim().slice(0, 16) : '';
      me.bounty = 0;
      me.wantedLevel = 0;
      me.dirty = false;
      broadcast({ type: 'player_state', ...serializePlayer(me) }, playerId);
      sendJson(killer.ws, { type: 'bounty_reward', amount, scoreGain, victimName: me.name });
      broadcast({
        type: 'bounty_claimed',
        killerId: killer.id,
        killerName: killer.name,
        victimId: me.id,
        victimName: me.name,
        amount,
        droppedWeapon,
        weaponLabel,
        x: clampCoord(msg.x, -500, 700, me.x),
        y: clampCoord(msg.y, -30, 120, me.y),
        z: clampCoord(msg.z, -400, 500, me.z),
      });
      return;
    }

    if (msg.type === 'police_killed') {
      const now = Date.now();
      if (now - me.lastBustedAt < 3000) return;
      me.lastBustedAt = now;
      const droppedWeapon = typeof msg.droppedWeapon === 'string' && ALLOWED_WEAPONS.has(msg.droppedWeapon) ? msg.droppedWeapon : null;
      const weaponLabel = droppedWeapon ? String(msg.weaponLabel || droppedWeapon).replace(/[\r\n\t<>]/g, '').trim().slice(0, 16) : '';
      me.wantedLevel = 0;
      me.bounty = 0;
      me.dirty = false;
      broadcast({ type: 'player_state', ...serializePlayer(me) }, playerId);
      broadcast({
        type: 'player_killed_by_police',
        id: me.id,
        name: me.name,
        droppedWeapon,
        weaponLabel,
        x: clampCoord(msg.x, -500, 700, me.x),
        y: clampCoord(msg.y, -30, 120, me.y),
        z: clampCoord(msg.z, -400, 500, me.z),
      });
      return;
    }

    if (msg.type === 'wanted_escaped') {
      const now = Date.now();
      if (now - me.lastEscapedAt < 4000) return;
      me.lastEscapedAt = now;
      const stars = Math.max(1, Math.min(3, Math.round(Number(msg.stars) || 1)));
      me.wantedLevel = 0;
      me.bounty = 0;
      me.dirty = false;
      broadcast({ type: 'player_state', ...serializePlayer(me) }, playerId);
      broadcast({ type: 'player_escaped', id: me.id, name: me.name, stars });
      return;
    }

    if (msg.type === 'mission_done') {
      const now = Date.now();
      if (now - me.lastMissionAt < 1500) return;
      me.lastMissionAt = now;
      const missionName = String(msg.missionName || '校园任务').replace(/[\r\n\t<>]/g, '').trim().slice(0, 24);
      const detail = String(msg.detail || '').replace(/[\r\n\t<>]/g, '').trim().slice(0, 24);
      const cashGain = Math.max(0, Math.min(500, Math.round(Number(msg.cashGain) || 0)));
      const scoreGain = Math.max(0, Math.min(2000, Math.round(Number(msg.scoreGain) || 0)));
      const parts = [];
      if (cashGain > 0) parts.push(`挣了 ¥${cashGain} 饭卡钱`);
      if (scoreGain > 0) parts.push(`+${scoreGain} 积分`);
      const text = `🎉 全服喜报：「${me.name}」完成【${missionName}】${detail ? `（${detail}）` : ''}，${parts.join('、') || '完成挑战'}！`;
      broadcast({ type: 'player_mission', id: me.id, name: me.name, text });
      broadcast({ type: 'chat', id: 'system', name: '校园捷报', text });
      return;
    }

    if (msg.type === 'board') {
      const driverId = typeof msg.driverId === 'string' ? msg.driverId : '';
      const driver = players.get(driverId);
      if (!driver) {
        sendJson(ws, { type: 'error', message: '该好友已离线，无法搭车' });
        return;
      }
      if (driverId === me.id) return;
      const cap = SEAT_CAPACITY[driver.vehKind] || 0;
      if (cap <= 0) {
        sendJson(ws, { type: 'error', message: `${driver.name} 已经下车啦` });
        return;
      }
      const used = new Set();
      for (const p of players.values()) {
        if (p.rideDriverId === driverId && p.id !== me.id) used.add(p.seatSlot);
      }
      let slot = -1;
      for (let i = 0; i < cap; i++) {
        if (!used.has(i)) {
          slot = i;
          break;
        }
      }
      if (slot < 0) {
        sendJson(ws, { type: 'error', message: `${driver.name} 的车已坐满啦` });
        return;
      }
      me.vehKind = null;
      me.rideDriverId = driverId;
      me.seatSlot = slot;
      broadcast({
        type: 'player_board',
        passengerId: me.id,
        passengerName: me.name,
        driverId: driver.id,
        driverName: driver.name,
        vehKind: driver.vehKind,
        seatSlot: slot,
      });
      broadcast({ type: 'player_state', ...serializePlayer(me) });
      return;
    }

    if (msg.type === 'alight') {
      if (me.rideDriverId) {
        const oldDriver = me.rideDriverId;
        me.rideDriverId = null;
        me.seatSlot = 0;
        broadcast({ type: 'player_alight', passengerId: me.id, driverId: oldDriver });
        broadcast({ type: 'player_state', ...serializePlayer(me) });
      }
    }
  });

  ws.on('close', () => removePlayer(playerId));
  ws.on('error', () => {
    try { ws.close(); } catch { /* ignore */ }
  });
});

// 20Hz 合批广播脏状态 + 185m AOI 视野裁剪
let tickSeq = 0;
const AOI_DIST_SQ = 185 * 185;
const tickBroadcast = setInterval(() => {
  if (players.size <= 1) {
    for (const p of players.values()) p.dirty = false;
    return;
  }
  tickSeq = (tickSeq + 1) % 20;
  const fullSyncTick = tickSeq === 0;
  const changed = [];
  for (const p of players.values()) {
    if (p.dirty) {
      p.dirty = false;
      changed.push(serializePlayer(p));
    }
  }
  if (changed.length === 0) return;
  for (const p of players.values()) {
    if (p.ws.readyState !== 1) continue;
    const filtered = changed.filter((c) => {
      if (c.id === p.id) return false;
      if (fullSyncTick || c.wantedLevel > 0) return true;
      if (p.rideDriverId === c.id || c.rideDriverId === p.id) return true;
      const dx = c.x - p.x;
      const dz = c.z - p.z;
      return dx * dx + dz * dz <= AOI_DIST_SQ;
    });
    if (filtered.length > 0) {
      p.ws.send(JSON.stringify({ type: 'world_tick', players: filtered }));
    }
  }
}, 50);

// 每 25 秒心跳清理僵尸连接
const heartbeat = setInterval(() => {
  for (const [id, p] of players.entries()) {
    if (!p.alive) {
      try { p.ws.terminate(); } catch { /* ignore */ }
      removePlayer(id);
      continue;
    }
    p.alive = false;
    try { p.ws.ping(); } catch { /* ignore */ }
  }
}, 25000);

server.listen(PORT, HOST, () => {
  console.log(`[campus-open-world-mp] community relay listening on http://${HOST}:${PORT} (ws: /ws, health: /health)`);
});

function shutdown() {
  clearInterval(tickBroadcast);
  clearInterval(heartbeat);
  try { wss.close(); } catch { /* ignore */ }
  try { server.close(); } catch { /* ignore */ }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
