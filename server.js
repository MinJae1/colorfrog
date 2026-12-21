import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomInt } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { COLORS, SIZES, fixColors, createGame, play, cpuPick, pname } from './public/game.js';

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), 'public');
const PORT = Number(process.env.PORT) || 3000;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

const CPU_DELAY = 750;          // 컴퓨터가 한 번 뛰는 간격
const TAKEOVER_MS = 45_000;     // 접속이 끊긴 사람 차례를 컴퓨터가 대신하기까지
const ROOM_IDLE_MS = 30 * 60_000;
const MAX_ROOMS = 500;

// ---------- 정적 파일 ----------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/healthz') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('ok'); }
  let p = url.pathname === '/' ? '/index.html' : url.pathname;
  const file = normalize(join(PUBLIC, p));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('없는 페이지예요.');
  }
});

// ---------- 방 ----------
const rooms = new Map();   // code -> room
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

function newCode() {
  for (;;) {
    let c = '';
    for (let i = 0; i < 4; i++) c += CODE_CHARS[randomInt(CODE_CHARS.length)];
    if (!rooms.has(c)) return c;
  }
}

const cleanName = s => String(s ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 12);

function roomView(room, pid) {
  return {
    type: 'room',
    code: room.code,
    n: room.n,
    size: room.size,
    colors: room.colors,
    you: room.seats.findIndex(s => s.pid === pid),
    host: room.hostPid === pid,
    seats: room.seats.map(s => ({ type: s.type, color: s.color, name: s.name, taken: !!s.pid, connected: !!s.pid && sockets(room, s.pid).length > 0, auto: !!s.auto })),
    game: room.game
  };
}

function sockets(room, pid) {
  return [...room.clients].filter(ws => ws.pid === pid && ws.readyState === 1);
}

function broadcast(room) {
  room.updated = Date.now();
  for (const ws of room.clients) if (ws.readyState === 1) ws.send(JSON.stringify(roomView(room, ws.pid)));
  scheduleCpu(room);
}

function seatIsCpu(room, k) {
  const s = room.seats[k];
  return s.type === 'cpu' || s.auto;
}

function scheduleCpu(room) {
  clearTimeout(room.cpuTimer);
  const g = room.game;
  if (!g || g.winner >= 0) return;
  const k = g.turn;
  if (seatIsCpu(room, k)) {
    room.cpuTimer = setTimeout(() => {
      if (room.game !== g || g.turn !== k) return;
      const m = cpuPick(g);
      if (m) play(g, m.to);
      broadcast(room);
    }, CPU_DELAY);
    return;
  }
  // 사람 차례인데 접속이 끊겨 있으면 잠시 기다렸다가 컴퓨터가 대신한다
  const s = room.seats[k];
  if (!sockets(room, s.pid).length) {
    room.cpuTimer = setTimeout(() => {
      if (room.game !== g || g.turn !== k || sockets(room, s.pid).length) return;
      s.auto = true;
      g.log.push(`${pname(g, k)}: 접속이 끊겨 컴퓨터가 대신 움직여요.`);
      broadcast(room);
    }, TAKEOVER_MS);
  }
}

function leaveRoom(ws) {
  const room = ws.room;
  if (!room) return;
  room.clients.delete(ws);
  ws.room = null;
  if (!room.game && !sockets(room, ws.pid).length) {
    // 시작 전이면 자리를 비워 준다
    const s = room.seats.find(s => s.pid === ws.pid);
    if (s) { s.pid = null; s.name = ''; }
    if (room.hostPid === ws.pid) room.hostPid = room.seats.find(s => s.pid)?.pid ?? null;
  }
  broadcast(room);
}

function joinRoom(ws, room, name) {
  if (ws.room && ws.room !== room) leaveRoom(ws);
  let seat = room.seats.find(s => s.pid === ws.pid);
  if (!seat) {
    seat = room.seats.find(s => s.type === 'human' && !s.pid);
    if (!seat) return send(ws, { type: 'error', msg: '빈 자리가 없어요.' });
    seat.pid = ws.pid;
    seat.name = cleanName(name) || `손님${randomInt(10, 100)}`;
    if (!room.hostPid) room.hostPid = ws.pid;
  } else {
    seat.auto = false;  // 돌아왔으면 다시 직접 움직인다
    if (name) seat.name = cleanName(name) || seat.name;
  }
  room.clients.add(ws);
  ws.room = room;
  broadcast(room);
}

const send = (ws, m) => ws.readyState === 1 && ws.send(JSON.stringify(m));

// ---------- 메시지 처리 ----------
const handlers = {
  hello(ws, m) {
    ws.pid = String(m.pid || '').slice(0, 40) || `p${randomInt(1e9)}`;
    send(ws, { type: 'hello', pid: ws.pid });
  },
  create(ws, m) {
    if (rooms.size >= MAX_ROOMS) return send(ws, { type: 'error', msg: '서버에 방이 너무 많아요. 잠시 후 다시 해 주세요.' });
    const n = [2, 3, 4].includes(+m.n) ? +m.n : 2;
    const cpu = Array.isArray(m.cpu) ? m.cpu : [];
    const colors = fixColors(m.colors, n);
    const want = colors.includes(m.color) ? m.color : colors[0];
    const order = [want, ...colors.filter(i => i !== want)];
    const seats = Array.from({ length: n }, (_, i) => ({ type: i > 0 && cpu[i] ? 'cpu' : 'human', color: order[i], name: '', pid: null, auto: false }));
    const size = SIZES.includes(+m.size) ? +m.size : 7;
    const room = { code: newCode(), n, size, colors, seats, hostPid: null, game: null, clients: new Set(), cpuTimer: null, updated: Date.now() };
    rooms.set(room.code, room);
    joinRoom(ws, room, m.name);
  },
  join(ws, m) {
    const room = rooms.get(String(m.code || '').toUpperCase().trim());
    if (!room) return send(ws, { type: 'error', msg: '그런 방이 없어요. 코드를 확인해 주세요.', gone: true });
    joinRoom(ws, room, m.name);
  },
  start(ws) {
    const room = ws.room;
    if (!room || room.hostPid !== ws.pid) return;
    if (room.game && room.game.winner < 0) return send(ws, { type: 'error', msg: '게임이 끝난 뒤에 다시 시작할 수 있어요.' });
    if (room.seats.some(s => s.type === 'human' && !s.pid)) return send(ws, { type: 'error', msg: '아직 빈 자리가 있어요.' });
    room.seats.forEach(s => (s.auto = false));
    room.game = createGame(room.seats, Math.random, room.size, room.colors);
    broadcast(room);
  },
  move(ws, m) {
    const room = ws.room, g = room?.game;
    if (!g || g.winner >= 0) return;
    const k = room.seats.findIndex(s => s.pid === ws.pid);
    if (k !== g.turn || seatIsCpu(room, k)) return send(ws, { type: 'error', msg: '지금은 내 차례가 아니에요.' });
    if (!play(g, Number(m.to))) return send(ws, { type: 'error', msg: '거기로는 갈 수 없어요.' });
    broadcast(room);
  },
  leave(ws) { leaveRoom(ws); send(ws, { type: 'left' }); }
};

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });
wss.on('connection', ws => {
  ws.pid = null; ws.room = null; ws.alive = true;
  ws.on('pong', () => (ws.alive = true));
  ws.on('message', raw => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m.type !== 'string' || !Object.hasOwn(handlers, m.type)) return;
    if (m.type !== 'hello' && !ws.pid) return send(ws, { type: 'error', msg: '접속 준비 중이에요.' });
    handlers[m.type](ws, m);
  });
  ws.on('close', () => {
    const room = ws.room;
    if (!room) return;
    room.clients.delete(ws);
    if (!room.game) leaveRoomAfterClose(room, ws.pid);
    else broadcast(room);
  });
});

function leaveRoomAfterClose(room, pid) {
  // 새로고침으로 잠깐 끊긴 경우를 위해 조금 기다렸다가 자리를 비운다
  setTimeout(() => {
    if (room.game || sockets(room, pid).length) return;
    const s = room.seats.find(s => s.pid === pid);
    if (s) { s.pid = null; s.name = ''; }
    if (room.hostPid === pid) room.hostPid = room.seats.find(s => s.pid)?.pid ?? null;
    broadcast(room);
  }, 10_000);
}

// 끊긴 연결 정리, 오래된 방 정리
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false; ws.ping();
  }
  const now = Date.now();
  for (const [code, room] of rooms) {
    const live = [...room.clients].some(ws => ws.readyState === 1);
    if (!live && now - room.updated > ROOM_IDLE_MS) { clearTimeout(room.cpuTimer); rooms.delete(code); }
  }
}, 30_000).unref();

server.listen(PORT, () => console.log(`개구리 연못 서버: http://localhost:${PORT}`));
