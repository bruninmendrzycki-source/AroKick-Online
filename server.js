const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml'
};

const server = http.createServer((req, res) => {
  let urlPath = decodeURIComponent((req.url || '/').split('?')[0]);

  if (urlPath === '/healthz' || urlPath === '/health') {
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    res.end(JSON.stringify({
      ok: true,
      name: 'AroKick Online',
      uptime: Math.round(process.uptime()),
      rooms: rooms.size,
      players: sockets.size
    }));
    return;
  }

  if (urlPath === '/') urlPath = '/index.html';
  const filePath = path.normalize(path.join(PUBLIC_DIR, urlPath));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    res.end(data);
  });
});


const rooms = new Map();
const sockets = new Map();

const MODES = {
  '1v1': { label: '1 vs 1', maxTeam: 1, width: 2200, height: 1280, goal: 340, depth: 150, areaW: 360, areaH: 560, smallW: 150, smallH: 360 },
  '2v2': { label: '2 vs 2', maxTeam: 2, width: 2700, height: 1500, goal: 420, depth: 165, areaW: 440, areaH: 680, smallW: 180, smallH: 430 },
  '3v3': { label: '3 vs 3', maxTeam: 3, width: 3200, height: 1760, goal: 500, depth: 180, areaW: 520, areaH: 820, smallW: 215, smallH: 500 },
  '4v4': { label: '4 vs 4', maxTeam: 4, width: 3900, height: 2100, goal: 580, depth: 210, areaW: 630, areaH: 980, smallW: 260, smallH: 580 }
};

function now() { return Date.now(); }
function randCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  do {
    code = '';
    for (let i = 0; i < 5; i++) code += chars[Math.floor(Math.random() * chars.length)];
  } while (rooms.has(code));
  return code;
}
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function hypot(x, y) { return Math.hypot(x, y) || 1; }
function safeName(name) {
  const n = String(name || 'Player').replace(/[^\p{L}\p{N}\s_.-]/gu, '').trim();
  return n.slice(0, 18) || 'Player';
}
function fieldForMode(mode) {
  const m = MODES[mode] || MODES['4v4'];
  return {
    mode,
    label: m.label,
    width: m.width,
    height: m.height,
    left: -m.width / 2,
    right: m.width / 2,
    top: -m.height / 2,
    bottom: m.height / 2,
    goalH: m.goal,
    goalDepth: m.depth,
    areaW: m.areaW,
    areaH: m.areaH,
    smallW: m.smallW,
    smallH: m.smallH,
    centerCircle: Math.round(Math.min(m.width, m.height) * 0.165)
  };
}
function resetBall(room) {
  room.ball.x = 0;
  room.ball.y = 0;
  room.ball.vx = 0;
  room.ball.vy = 0;
  room.ball.spin = 0;
  room.ball.lastTouch = null;
}
function spawnPlayers(room) {
  const f = room.field;
  const byTeam = { red: [], blue: [] };
  for (const p of Object.values(room.players)) {
    if (p.team === 'red' || p.team === 'blue') byTeam[p.team].push(p);
  }
  const place = (arr, side) => {
    const x = side === 'red' ? f.left + f.width * 0.22 : f.right - f.width * 0.22;
    const gap = Math.min(190, f.height / (arr.length + 1));
    arr.forEach((p, i) => {
      p.x = x;
      p.y = (i - (arr.length - 1) / 2) * gap;
      p.vx = 0; p.vy = 0;
      p.contactTime = 0;
      p.kickCooldown = 0;
    });
  };
  place(byTeam.red, 'red');
  place(byTeam.blue, 'blue');
}
function newRoom(mode, adminId) {
  const code = randCode();
  const field = fieldForMode(mode);
  const room = {
    code,
    mode,
    field,
    createdAt: now(),
    phase: 'lobby',
    adminId,
    players: {},
    score: { red: 0, blue: 0 },
    clockMs: 0,
    ball: { x: 0, y: 0, r: 24, vx: 0, vy: 0, spin: 0, lastTouch: null },
    history: [],
    lastHistoryAt: 0,
    replay: null,
    lastTick: now(),
    lastBroadcast: 0
  };
  rooms.set(code, room);
  return room;
}
function roomList() {
  const list = [];
  for (const room of rooms.values()) {
    const count = Object.keys(room.players).length;
    if (count > 0) {
      list.push({
        code: room.code,
        mode: room.mode,
        label: room.field.label,
        players: count,
        phase: room.phase,
        createdAt: room.createdAt
      });
    }
  }
  list.sort((a, b) => b.createdAt - a.createdAt);
  return list;
}
function encodeFrame(data) {
  const payload = Buffer.from(data);
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}
function sendFrame(client, data) {
  if (!client || client.closed || !client.socket || !client.socket.writable) return;
  try { client.socket.write(encodeFrame(data)); } catch {}
}
function send(client, obj) {
  sendFrame(client, JSON.stringify(obj));
}
function broadcast(room, obj) {
  const msg = JSON.stringify(obj);
  for (const id of Object.keys(room.players)) {
    const client = sockets.get(id);
    if (client) sendFrame(client, msg);
  }
}
function publicPlayer(p) {
  return {
    id: p.id,
    nickname: p.nickname,
    team: p.team,
    admin: !!p.admin,
    color: p.color,
    x: p.x, y: p.y,
    vx: p.vx, vy: p.vy,
    r: p.r,
    ping: p.ping || 0
  };
}
function roomInfo(room) {
  return {
    code: room.code,
    mode: room.mode,
    field: room.field,
    phase: room.phase,
    adminId: room.adminId,
    players: Object.values(room.players).map(publicPlayer),
    score: room.score,
    clockMs: Math.floor(room.clockMs)
  };
}
function statePacket(room) {
  return {
    type: 'state',
    room: room.code,
    phase: room.phase,
    adminId: room.adminId,
    field: room.field,
    score: room.score,
    clockMs: Math.floor(room.clockMs),
    ball: room.ball,
    players: Object.values(room.players).map(publicPlayer),
    replay: room.replay ? { scorerId: room.replay.scorerId, goalTeam: room.replay.goalTeam, endsAt: room.replay.endsAt } : null
  };
}
function recordHistory(room, t) {
  if (t - room.lastHistoryAt < 66) return;
  room.lastHistoryAt = t;
  room.history.push({
    t,
    ball: { x: room.ball.x, y: room.ball.y, r: room.ball.r, spin: room.ball.spin },
    players: Object.values(room.players).map(p => ({ id: p.id, nickname: p.nickname, team: p.team, color: p.color, x: p.x, y: p.y, r: p.r })),
    score: { ...room.score }
  });
  while (room.history.length > 180) room.history.shift();
}
function startReplay(room, goalTeam, scorerId) {
  const t = now();
  const frames = room.history.slice(-120);
  room.phase = 'replay';
  room.replay = {
    frames,
    scorerId,
    goalTeam,
    startedAt: t,
    endsAt: t + 5500
  };
  broadcast(room, { type: 'replayStart', scorerId, goalTeam, frames, duration: 5500 });
}
function endReplay(room) {
  room.phase = 'playing';
  room.replay = null;
  resetBall(room);
  spawnPlayers(room);
  room.history = [];
  broadcast(room, { type: 'replayEnd' });
}
function startMatch(room) {
  room.phase = 'playing';
  room.score = { red: 0, blue: 0 };
  room.clockMs = 0;
  room.replay = null;
  resetBall(room);
  spawnPlayers(room);
  room.history = [];
  broadcast(room, { type: 'matchStarted', info: roomInfo(room) });
}
function restartMatch(room) {
  startMatch(room);
}
function movePlayerToTeam(room, targetId, team) {
  const p = room.players[targetId];
  if (!p) return false;
  if (team !== 'red' && team !== 'blue' && team !== 'spectators') return false;
  if (team === 'red' || team === 'blue') {
    const max = MODES[room.mode]?.maxTeam || 4;
    const current = Object.values(room.players).filter(x => x.team === team).length;
    if (p.team !== team && current >= max) return false;
  }
  p.team = team;
  if (team === 'red') p.color = '#ff4949';
  if (team === 'blue') p.color = '#229dff';
  if (team === 'spectators') p.color = '#f6f6f6';
  if (room.phase === 'playing') spawnPlayers(room);
  return true;
}
function transferAdmin(room, targetId) {
  if (!room.players[targetId]) return;
  for (const p of Object.values(room.players)) p.admin = false;
  room.adminId = targetId;
  room.players[targetId].admin = true;
}
function removePlayerFromRoom(id) {
  const client = sockets.get(id);
  const code = client?.roomCode;
  if (!code) return;
  const room = rooms.get(code);
  if (!room) return;
  delete room.players[id];
  client.roomCode = null;
  if (Object.keys(room.players).length === 0) {
    rooms.delete(code);
    return;
  }
  if (room.adminId === id) {
    const next = Object.values(room.players)[0];
    transferAdmin(room, next.id);
  }
  broadcast(room, { type: 'roomInfo', info: roomInfo(room) });
}
function addToRoom(client, room, nickname) {
  if (!client) return;
  if (client.roomCode) removePlayerFromRoom(client.id);
  const isFirst = Object.keys(room.players).length === 0;
  const p = {
    id: client.id,
    nickname: safeName(nickname),
    team: 'spectators',
    admin: isFirst || room.adminId === client.id,
    color: '#f6f6f6',
    x: 0, y: 0, vx: 0, vy: 0,
    r: 39,
    input: { x: 0, y: 0, kick: false },
    kickCooldown: 0,
    contactTime: 0,
    ping: 0,
    lastPong: now()
  };
  room.players[client.id] = p;
  if (p.admin) transferAdmin(room, client.id);
  client.roomCode = room.code;
  send(client, { type: 'joinedRoom', info: roomInfo(room), selfId: client.id });
  broadcast(room, { type: 'roomInfo', info: roomInfo(room) });
}

function handlePlayerWall(room, p) {
  const f = room.field;
  const margin = 55;
  p.x = clamp(p.x, f.left - f.goalDepth - margin, f.right + f.goalDepth + margin);
  p.y = clamp(p.y, f.top + p.r, f.bottom - p.r);

  // Campo principal bloqueia fora das linhas, mas permite região do gol pela abertura.
  if (p.x < f.left + p.r) {
    const inGoalMouth = Math.abs(p.y) < f.goalH / 2 - p.r * 0.4;
    if (!inGoalMouth) p.x = f.left + p.r;
  }
  if (p.x > f.right - p.r) {
    const inGoalMouth = Math.abs(p.y) < f.goalH / 2 - p.r * 0.4;
    if (!inGoalMouth) p.x = f.right - p.r;
  }

  // Laterais do gol/postes como cápsulas verticais curtas.
  const postR = 17;
  const posts = [
    { x: f.left, y: -f.goalH / 2 }, { x: f.left, y: f.goalH / 2 },
    { x: f.right, y: -f.goalH / 2 }, { x: f.right, y: f.goalH / 2 }
  ];
  for (const post of posts) {
    const dx = p.x - post.x, dy = p.y - post.y;
    const d = Math.hypot(dx, dy);
    const minD = p.r + postR;
    if (d > 0 && d < minD) {
      const nx = dx / d, ny = dy / d;
      const push = minD - d;
      p.x += nx * push;
      p.y += ny * push;
      const vn = p.vx * nx + p.vy * ny;
      if (vn < 0) {
        p.vx -= vn * nx;
        p.vy -= vn * ny;
      }
    }
  }

  // Rede física para o jogador: bloqueio macio, não é linha dura do fundo.
  const netPads = [
    { side: 'left', x: f.left - f.goalDepth * 0.72 },
    { side: 'right', x: f.right + f.goalDepth * 0.72 }
  ];
  for (const n of netPads) {
    if (Math.abs(p.y) < f.goalH / 2 + p.r * 0.2) {
      if (n.side === 'left' && p.x - p.r < n.x && p.x > f.left - f.goalDepth - p.r) {
        const pen = n.x - (p.x - p.r);
        p.x += pen * 0.55;
        p.vx = Math.max(0, p.vx * 0.18);
      }
      if (n.side === 'right' && p.x + p.r > n.x && p.x < f.right + f.goalDepth + p.r) {
        const pen = (p.x + p.r) - n.x;
        p.x -= pen * 0.55;
        p.vx = Math.min(0, p.vx * 0.18);
      }
    }
  }
}

function handleBallWalls(room) {
  const f = room.field;
  const b = room.ball;
  const r = b.r;
  const inMouth = Math.abs(b.y) < f.goalH / 2 - r * 0.2;

  // Top/bottom.
  if (b.y - r < f.top) { b.y = f.top + r; b.vy = Math.abs(b.vy) * 0.46; }
  if (b.y + r > f.bottom) { b.y = f.bottom - r; b.vy = -Math.abs(b.vy) * 0.46; }

  // Laterais do campo, exceto abertura do gol.
  if (b.x - r < f.left && !inMouth) { b.x = f.left + r; b.vx = Math.abs(b.vx) * 0.5; }
  if (b.x + r > f.right && !inMouth) { b.x = f.right - r; b.vx = -Math.abs(b.vx) * 0.5; }

  // Postes.
  const postR = 15;
  const posts = [
    { x: f.left, y: -f.goalH / 2 }, { x: f.left, y: f.goalH / 2 },
    { x: f.right, y: -f.goalH / 2 }, { x: f.right, y: f.goalH / 2 }
  ];
  for (const post of posts) {
    const dx = b.x - post.x, dy = b.y - post.y;
    const d = Math.hypot(dx, dy);
    const minD = r + postR;
    if (d > 0 && d < minD) {
      const nx = dx / d, ny = dy / d;
      b.x = post.x + nx * minD;
      b.y = post.y + ny * minD;
      const vn = b.vx * nx + b.vy * ny;
      if (vn < 0) {
        b.vx -= (1.72 * vn) * nx;
        b.vy -= (1.72 * vn) * ny;
      }
      b.spin += (b.vx * -ny + b.vy * nx) * 0.012;
      room._postHit = true;
    }
  }

  // Rede: termina antes do fundo; absorve a bola.
  const leftNetX = f.left - f.goalDepth * 0.72;
  const rightNetX = f.right + f.goalDepth * 0.72;
  if (Math.abs(b.y) < f.goalH / 2 + r * 0.6) {
    if (b.x - r < leftNetX && b.x > f.left - f.goalDepth - r) {
      b.x = leftNetX + r;
      b.vx = Math.abs(b.vx) * 0.08;
      b.vy *= 0.58;
      room._netHit = true;
    }
    if (b.x + r > rightNetX && b.x < f.right + f.goalDepth + r) {
      b.x = rightNetX - r;
      b.vx = -Math.abs(b.vx) * 0.08;
      b.vy *= 0.58;
      room._netHit = true;
    }
  }

  // Laterais internas do gol para não vazar por cima/baixo.
  const insideLeftGoal = b.x < f.left && b.x > f.left - f.goalDepth - r;
  const insideRightGoal = b.x > f.right && b.x < f.right + f.goalDepth + r;
  if (insideLeftGoal || insideRightGoal) {
    const topG = -f.goalH / 2, bottomG = f.goalH / 2;
    if (b.y - r < topG) { b.y = topG + r; b.vy = Math.abs(b.vy) * 0.45; }
    if (b.y + r > bottomG) { b.y = bottomG - r; b.vy = -Math.abs(b.vy) * 0.45; }
  }
}

function checkGoal(room) {
  const f = room.field;
  const b = room.ball;
  if (room.phase !== 'playing') return;
  const yOk = Math.abs(b.y) < f.goalH / 2 - b.r * 0.15;
  if (!yOk) return;
  if (b.x + b.r < f.left) {
    room.score.blue++;
    startReplay(room, 'blue', b.lastTouch);
  } else if (b.x - b.r > f.right) {
    room.score.red++;
    startReplay(room, 'red', b.lastTouch);
  }
}

function physicsTick(room, dt) {
  if (room.phase !== 'playing') return;
  room.clockMs += dt * 1000;
  room._postHit = false;
  room._netHit = false;

  const f = room.field;
  const b = room.ball;
  const players = Object.values(room.players).filter(p => p.team === 'red' || p.team === 'blue');

  for (const p of players) {
    p.kickCooldown = Math.max(0, p.kickCooldown - dt);
    const ix = clamp(p.input.x || 0, -1, 1);
    const iy = clamp(p.input.y || 0, -1, 1);
    let len = Math.hypot(ix, iy);
    let nx = 0, ny = 0;
    if (len > 0.08) { nx = ix / len; ny = iy / len; len = Math.min(1, len); }

    const dxB = b.x - p.x;
    const dyB = b.y - p.y;
    const dB = Math.hypot(dxB, dyB);
    const touching = dB < p.r + b.r + 8;
    if (touching) p.contactTime += dt;
    else p.contactTime = Math.max(0, p.contactTime - dt * 2.8);

    const handlingSlow = p.contactTime > 0.05 ? 0.84 : 1.0;
    const speed = 430 * handlingSlow;
    p.vx = nx * speed * len;
    p.vy = ny * speed * len;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    handlePlayerWall(room, p);
  }

  // Jogador-jogador.
  for (let i = 0; i < players.length; i++) {
    for (let j = i + 1; j < players.length; j++) {
      const a = players[i], c = players[j];
      const dx = c.x - a.x, dy = c.y - a.y;
      const d = Math.hypot(dx, dy) || 1;
      const minD = a.r + c.r + 2;
      if (d < minD) {
        const nx = dx / d, ny = dy / d;
        const push = (minD - d) * 0.5;
        a.x -= nx * push; a.y -= ny * push;
        c.x += nx * push; c.y += ny * push;
      }
    }
  }

  // Bola e jogadores.
  for (const p of players) {
    const dx = b.x - p.x, dy = b.y - p.y;
    const d = Math.hypot(dx, dy) || 1;
    const minD = p.r + b.r;
    if (d < minD) {
      const nx = dx / d, ny = dy / d;
      const tx = -ny, ty = nx;
      const overlap = minD - d;
      b.x += nx * (overlap + 0.4);
      b.y += ny * (overlap + 0.4);
      const pushPower = 0.42;
      const normalPlayerVel = p.vx * nx + p.vy * ny;
      if (normalPlayerVel > 0) {
        b.vx += nx * normalPlayerVel * pushPower;
        b.vy += ny * normalPlayerVel * pushPower;
      }
      // reduz quicada e escorregamento na condução
      const tangentVel = b.vx * tx + b.vy * ty;
      b.vx -= tx * tangentVel * 0.12;
      b.vy -= ty * tangentVel * 0.12;
      b.vx *= 0.988;
      b.vy *= 0.988;
      b.lastTouch = p.id;
    }

    // Chute por botão segurado ou toque.
    const ringRadius = p.r + 19;
    const canKick = d <= ringRadius + b.r + 7;
    if (p.input.kick && canKick && p.kickCooldown <= 0) {
      let kx = dx / d, ky = dy / d;
      if (!isFinite(kx) || !isFinite(ky)) { kx = p.team === 'red' ? 1 : -1; ky = 0; }
      const relVx = b.vx - p.vx;
      const relVy = b.vy - p.vy;
      const incoming = (relVx * (-kx) + relVy * (-ky)) > 160;
      const playerSpeed = Math.hypot(p.vx, p.vy);
      const pushForward = playerSpeed > 120 && (p.vx * kx + p.vy * ky) / (playerSpeed || 1) > 0.62;
      let strength = 1120;
      if (incoming) strength *= 0.72;
      if (p.contactTime > 2.0) strength *= 1.18;
      if (pushForward) strength *= 1.16;
      // efeito leve de curva pela lateral do movimento
      const lateral = (p.vx * -ky + p.vy * kx) / 430;
      b.vx = kx * strength + p.vx * 0.22 + (-ky * lateral * 115);
      b.vy = ky * strength + p.vy * 0.22 + (kx * lateral * 115);
      b.spin += lateral * 3.0;
      b.lastTouch = p.id;
      p.kickCooldown = 0.28;
      room._kick = { id: p.id, x: b.x, y: b.y };
    }
  }

  // Bola.
  b.x += b.vx * dt;
  b.y += b.vy * dt;
  b.vx += -b.vy * b.spin * 0.00092 * dt * 60;
  b.vy += b.vx * b.spin * 0.00012 * dt * 60;
  b.vx *= Math.pow(0.988, dt * 60);
  b.vy *= Math.pow(0.988, dt * 60);
  b.spin *= Math.pow(0.975, dt * 60);
  if (Math.hypot(b.vx, b.vy) < 4) { b.vx = 0; b.vy = 0; }
  const maxBall = 1700;
  const sp = Math.hypot(b.vx, b.vy);
  if (sp > maxBall) { b.vx = b.vx / sp * maxBall; b.vy = b.vy / sp * maxBall; }

  handleBallWalls(room);
  checkGoal(room);
}

function tick() {
  const t = now();
  for (const room of rooms.values()) {
    const rawDt = (t - room.lastTick) / 1000 || 1/60;
    room.lastTick = t;
    const dt = clamp(rawDt, 1/120, 1/30);

    if (room.phase === 'replay' && room.replay && t >= room.replay.endsAt) {
      endReplay(room);
    } else if (room.phase === 'playing') {
      physicsTick(room, dt);
      recordHistory(room, t);
    }

    if (t - room.lastBroadcast > 33) {
      room.lastBroadcast = t;
      broadcast(room, statePacket(room));
      if (room._kick) {
        broadcast(room, { type: 'sound', name: 'kick', data: room._kick });
        room._kick = null;
      }
      if (room._postHit) broadcast(room, { type: 'sound', name: 'post' });
      if (room._netHit) broadcast(room, { type: 'sound', name: 'net' });
    }
  }
}
setInterval(tick, 1000 / 120);

let nextId = 1;

function acceptWebSocket(req, socket) {
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.destroy();
    return;
  }
  const accept = crypto
    .createHash('sha1')
    .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64');

  socket.write([
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Accept: ${accept}`,
    '',
    ''
  ].join('\r\n'));

  const client = {
    id: 'p' + (nextId++),
    socket,
    roomCode: null,
    buffer: Buffer.alloc(0),
    closed: false
  };
  sockets.set(client.id, client);
  send(client, { type: 'hello', id: client.id, rooms: roomList(), modes: MODES });

  socket.on('data', chunk => handleSocketData(client, chunk));
  socket.on('close', () => closeClient(client));
  socket.on('end', () => closeClient(client));
  socket.on('error', () => closeClient(client));
}

function handleSocketData(client, chunk) {
  if (client.closed) return;
  client.buffer = Buffer.concat([client.buffer, chunk]);
  while (client.buffer.length >= 2) {
    const b0 = client.buffer[0];
    const b1 = client.buffer[1];
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let len = b1 & 0x7f;
    let offset = 2;

    if (len === 126) {
      if (client.buffer.length < offset + 2) return;
      len = client.buffer.readUInt16BE(offset);
      offset += 2;
    } else if (len === 127) {
      if (client.buffer.length < offset + 8) return;
      const big = client.buffer.readBigUInt64BE(offset);
      if (big > BigInt(8 * 1024 * 1024)) { closeClient(client); return; }
      len = Number(big);
      offset += 8;
    }

    const maskOffset = offset;
    if (masked) offset += 4;
    if (client.buffer.length < offset + len) return;

    let payload = client.buffer.subarray(offset, offset + len);
    if (masked) {
      const mask = client.buffer.subarray(maskOffset, maskOffset + 4);
      const unmasked = Buffer.allocUnsafe(len);
      for (let i = 0; i < len; i++) unmasked[i] = payload[i] ^ mask[i % 4];
      payload = unmasked;
    }
    client.buffer = client.buffer.subarray(offset + len);

    if (opcode === 0x8) { closeClient(client); return; }
    if (opcode === 0x9) { continue; } // ping ignorado; navegador raramente usa aqui
    if (opcode !== 0x1) continue; // só texto

    let msg;
    try { msg = JSON.parse(payload.toString('utf8')); } catch { continue; }
    handleMessage(client, msg);
  }
}

function handleMessage(client, msg) {
  const room = client.roomCode ? rooms.get(client.roomCode) : null;

  if (msg.type === 'listRooms') {
    send(client, { type: 'rooms', rooms: roomList() });
    return;
  }

  if (msg.type === 'createRoom') {
    const mode = MODES[msg.mode] ? msg.mode : '4v4';
    const room = newRoom(mode, client.id);
    addToRoom(client, room, msg.nickname);
    return;
  }

  if (msg.type === 'joinRoom') {
    const code = String(msg.code || '').toUpperCase().trim();
    const r = rooms.get(code);
    if (!r) { send(client, { type: 'errorMsg', message: 'Sala não encontrada.' }); return; }
    addToRoom(client, r, msg.nickname);
    return;
  }

  if (msg.type === 'leaveRoom') {
    removePlayerFromRoom(client.id);
    send(client, { type: 'leftRoom' });
    return;
  }

  if (!room) return;
  const self = room.players[client.id];
  const isAdmin = self && room.adminId === client.id;

  if (msg.type === 'input' && self) {
    self.input = {
      x: Number(msg.x) || 0,
      y: Number(msg.y) || 0,
      kick: !!msg.kick
    };
    return;
  }

  if (msg.type === 'assignTeam' && isAdmin) {
    movePlayerToTeam(room, msg.playerId, msg.team);
    broadcast(room, { type: 'roomInfo', info: roomInfo(room) });
    return;
  }

  if (msg.type === 'passAdmin' && isAdmin) {
    transferAdmin(room, msg.playerId);
    broadcast(room, { type: 'roomInfo', info: roomInfo(room) });
    return;
  }

  if (msg.type === 'startMatch' && isAdmin) {
    startMatch(room);
    return;
  }

  if (msg.type === 'restartMatch' && isAdmin) {
    restartMatch(room);
    return;
  }

  if (msg.type === 'skipReplay') {
    if (room.phase === 'replay' && room.replay && room.replay.scorerId === client.id) {
      endReplay(room);
    }
    return;
  }

  if (msg.type === 'setName' && self) {
    self.nickname = safeName(msg.nickname);
    broadcast(room, { type: 'roomInfo', info: roomInfo(room) });
    return;
  }
}

function closeClient(client) {
  if (!client || client.closed) return;
  client.closed = true;
  removePlayerFromRoom(client.id);
  sockets.delete(client.id);
  try { client.socket.destroy(); } catch {}
}

server.on('upgrade', (req, socket) => {
  if ((req.headers.upgrade || '').toLowerCase() !== 'websocket') {
    socket.destroy();
    return;
  }
  acceptWebSocket(req, socket);
});

function shutdown(signal) {
  console.log(`${signal} recebido. Encerrando AroKick Online...`);
  for (const client of sockets.values()) {
    try { closeClient(client); } catch {}
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

server.listen(PORT, HOST, () => {
  console.log(`AroKick Online rodando em http://${HOST}:${PORT}`);
});
