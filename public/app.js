import { COLORS, SIZES, DEFAULT_COLORS, MIN_COLORS, fixColors, fitSeats, sz, rc, cellName, createGame, moves, play, cpuPick, pname } from './game.js';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k) { try { return localStorage.getItem('frog.' + k); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem('frog.' + k) : localStorage.setItem('frog.' + k, v); } catch {} }
};
const C = 100;
const svg = $('board');

let mode = 'local';
// 이 기기 모드
let S = null, cfg = null, hist = [], cpuTimer = null;
// 온라인 모드
let ws = null, pid = store.get('pid'), room = null, retry = 0, wantRoom = null, rippleKey = '';

if (!pid) { pid = 'p' + Math.random().toString(36).slice(2) + Date.now().toString(36); store.set('pid', pid); }

function toast(msg) {
  const t = $('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2800);
}

// ---------------- 그리기 ----------------
function flower(cx, cy, c) {
  const col = COLORS[c], n = col.petals, r = 17, out = [];
  for (let i = 0; i < n; i++) {
    const a = i / n * Math.PI * 2 - Math.PI / 2, px = cx + Math.cos(a) * r * .62, py = cy + Math.sin(a) * r * .62;
    out.push(`<ellipse cx="${px}" cy="${py}" rx="${r * .5}" ry="${r * .28}" transform="rotate(${a * 180 / Math.PI} ${px} ${py})" fill="${c === 4 ? col.dk : '#fff'}" opacity=".9"/>`);
  }
  out.push(`<circle cx="${cx}" cy="${cy}" r="5" fill="${col.dk}"/>`);
  return out.join('');
}
function padPath(cx, cy, i) {
  const r = 42, rot = (i * 67) % 360 * Math.PI / 180, w = .32, a1 = rot - w, a2 = rot + w;
  return `M${cx} ${cy} L${cx + Math.cos(a1) * r} ${cy + Math.sin(a1) * r} A${r} ${r} 0 1 0 ${cx + Math.cos(a2) * r} ${cy + Math.sin(a2) * r} Z`;
}
function frogSVG(c, k) {
  const h = COLORS[c].hex, st = 'stroke="#1a1a1a" stroke-width="3.5"';
  return `<g class="body">
   <ellipse cx="0" cy="26" rx="30" ry="9" fill="#0005"/>
   <ellipse cx="-22" cy="16" rx="12" ry="7" fill="${h}" ${st}/>
   <ellipse cx="22" cy="16" rx="12" ry="7" fill="${h}" ${st}/>
   <ellipse cx="0" cy="6" rx="27" ry="21" fill="${h}" ${st}/>
   <ellipse cx="-6" cy="-2" rx="16" ry="8" fill="#fff4"/>
   <circle cx="-13" cy="-13" r="10" fill="${h}" ${st}/>
   <circle cx="13" cy="-13" r="10" fill="${h}" ${st}/>
   <circle cx="-13" cy="-14" r="6.5" fill="#fff"/><circle cx="13" cy="-14" r="6.5" fill="#fff"/>
   <circle cx="-12" cy="-13" r="3.4" fill="#1a1a1a"/><circle cx="14" cy="-13" r="3.4" fill="#1a1a1a"/>
   <path d="M-11 10 Q0 18 11 10" stroke="#1a1a1a" stroke-width="2.5" fill="none" stroke-linecap="round"/>
   <circle cx="-18" cy="5" r="3.5" fill="#ff6b8a66"/><circle cx="18" cy="5" r="3.5" fill="#ff6b8a66"/>
   <text x="0" y="-30" text-anchor="middle" font-family="Jua,sans-serif" font-size="18" fill="#fff" stroke="#0008" stroke-width="3" paint-order="stroke">${k + 1}</text>
  </g>`;
}

// st: 게임 상태, canPlay: 지금 이 화면에서 클릭해 둘 수 있는지, info: 표시용 부가 정보
function draw(st, canPlay, info = {}) {
  const ms = canPlay ? new Map(moves(st, st.turn).map(m => [m.to, m.kind])) : new Map();
  let h = '';
  const N = sz(st);
  svg.setAttribute('viewBox', `0 0 ${N * C} ${N * C}`);
  svg.setAttribute('aria-label', `${N}×${N} 연못 보드`);
  for (let i = 0; i < N * N; i++) {
    const [x, y] = rc(i, N), cx = x * C + C / 2, cy = y * C + C / 2, c = st.board[i];
    if (c < 0) continue;
    const k = ms.get(i);
    h += `<g class="pad${k ? ' tgt' : ''}" data-i="${i}" ${k ? `role="button" tabindex="0" aria-label="${cellName(i, N)} ${COLORS[c].name} 연잎으로 ${{ leap: '멀리 뛰기', step: '옮기기', chain: '연쇄 이동' }[k]}"` : ''}>
      <ellipse cx="${cx + 4}" cy="${cy + 7}" rx="42" ry="40" fill="#0004"/>
      <path d="${padPath(cx, cy, i)}" fill="${COLORS[c].hex}" stroke="${COLORS[c].dk}" stroke-width="4"/>
      <path d="M${cx} ${cy} l-26 -14 M${cx} ${cy} l-20 22 M${cx} ${cy} l28 8" stroke="${COLORS[c].dk}" stroke-opacity=".35" stroke-width="2.5" fill="none"/>
      ${flower(cx, cy, c)}
      ${k ? `<circle class="ring" cx="${cx}" cy="${cy}" r="45" fill="none" stroke="#fff" stroke-width="5" ${k === 'leap' ? 'stroke-dasharray="10 8"' : ''}/><circle cx="${cx}" cy="${cy}" r="49" fill="none" stroke="#000" stroke-opacity=".45" stroke-width="2"/>` : ''}
      <rect x="${cx - 50}" y="${cy - 50}" width="100" height="100" fill="transparent"/>
    </g>`;
  }
  const key = st.log.length + ':' + st.last.join();
  if (key !== rippleKey) {
    for (const i of st.last || []) { const [x, y] = rc(i, N); h += `<circle class="rip" cx="${x * C + C / 2}" cy="${y * C + C / 2}" r="38" fill="none" stroke="#bfeff0" stroke-width="4"/>`; }
    rippleKey = key;
  }
  st.frogs.forEach((f, k) => {
    if (!f.alive) return;
    const [x, y] = rc(f.pos, N);
    h += `<g class="frog${k === st.turn && st.winner < 0 ? ' cur' : ''}" style="transform:translate(${x * C + C / 2}px,${y * C + C / 2 - 6}px)" pointer-events="none">${frogSVG(st.seats[k].color, k)}</g>`;
  });
  svg.innerHTML = h;

  const k = st.winner >= 0 ? st.winner : st.turn, col = COLORS[st.seats[k].color];
  const who = esc(pname(st, k));
  let hint;
  if (st.chain) hint = `연쇄 중! 이어진 ${COLORS[st.board[st.frogs[k].pos]].name} 연잎을 다 건널 때까지 계속 움직여요.`;
  else if (canPlay) hint = `흰 원은 옆 칸, 점선은 ${col.name} 연잎으로 멀리 뛰기예요.`;
  else hint = info.waitText || '생각하는 중…';
  $('status').innerHTML = st.winner >= 0
    ? `<div class="dot" style="background:${col.hex}"></div><div><b>${who} 승리!</b><span>${info.endText || '새 게임으로 다시 해보세요.'}</span></div>`
    : `<div class="dot" style="background:${col.hex}"></div><div><b>${k + 1}번 ${who} 차례${info.you === k ? ' (나)' : ''}</b><span>${hint}</span></div>`;
  $('players').innerHTML = st.seats.map((s, j) => {
    const extra = info.seatNote?.[j] || (s.type === 'cpu' ? '컴퓨터' : '사람');
    const cnt = st.frogs[j].alive ? moves(st, j, j === st.turn && st.chain).length : 0;
    return `<div class="pl${j === st.turn && st.winner < 0 ? ' on' : ''}${st.frogs[j].alive ? '' : ' out'}"><div class="dot" style="background:${COLORS[s.color].hex}"></div>${j + 1}번 ${esc(pname(st, j))}${info.you === j ? ' · 나' : ''}<small>${extra} · 갈 곳 ${cnt}</small></div>`;
  }).join('');
  const log = $('log'); log.textContent = '';
  for (const t of st.log.slice(-40).reverse()) { const li = document.createElement('li'); li.textContent = t; log.append(li); }

  const w = $('win');
  if (st.winner >= 0 && !info.hideWin) {
    $('winT').textContent = `${pname(st, st.winner)} 승리!`;
    $('winP').textContent = info.endText || `남은 연잎 ${st.board.filter(c => c >= 0).length}장`;
    $('again').hidden = info.againHidden || false;
    w.classList.add('show');
  } else w.classList.remove('show');
}

// ---------------- 이 기기 모드 ----------------
const defCfg = () => ({ colors: [...DEFAULT_COLORS], size: 9, n: 2, seats: [{ type: 'human', color: 0 }, { type: 'cpu', color: 2 }, { type: 'cpu', color: 1 }, { type: 'cpu', color: 3 }] });

function localNew() {
  S = createGame(cfg.seats.slice(0, cfg.n), Math.random, cfg.size || 7, cfg.colors);
  hist = []; winClosed = false;
  localRender();
}
let winClosed = false;
function localRender() {
  if (mode !== 'local') return;
  const canPlay = S.winner < 0 && S.seats[S.turn].type === 'human';
  draw(S, canPlay, { hideWin: winClosed });
  $('undo').disabled = !hist.length || !S.seats.some(s => s.type === 'human');
  clearTimeout(cpuTimer);
  if (S.winner < 0 && S.seats[S.turn].type === 'cpu') cpuTimer = setTimeout(() => { const m = cpuPick(S); if (m) localPlay(m.to); }, 750);
}
function localPlay(to) {
  const snap = JSON.stringify(S);
  if (play(S, to)) { hist.push(snap); localRender(); }
}
function localUndo() {
  while (hist.length) {
    S = JSON.parse(hist.pop());
    if (S.seats[S.turn].type === 'human') break;
  }
  rippleKey = ''; S.last = [];
  localRender();
}
function renderSetup() {
  const n = +$('count').value;
  $('seats').innerHTML = Array.from({ length: n }, (_, j) => {
    const s = cfg.seats[j];
    return `<div class="seat"><span>${j + 1}번</span>
      <select id="type${j}" aria-label="${j + 1}번 플레이어 종류"><option value="human"${s.type === 'human' ? ' selected' : ''}>사람</option><option value="cpu"${s.type === 'cpu' ? ' selected' : ''}>컴퓨터</option></select>
      <select id="color${j}" aria-label="${j + 1}번 개구리 색">${cfg.colors.map(i => `<option value="${i}"${s.color === i ? ' selected' : ''}>${COLORS[i].name}</option>`).join('')}</select></div>`;
  }).join('');
}
function readSetup() {
  const n = +$('count').value, seats = cfg.seats.map(s => ({ ...s }));
  for (let j = 0; j < n; j++) if ($('type' + j)) seats[j] = { type: $('type' + j).value, color: +$('color' + j).value };
  return { n, seats: [...fitSeats(seats.slice(0, n), cfg.colors), ...seats.slice(n)] };
}

// ---------------- 온라인 모드 ----------------
function connect() {
  if (ws && ws.readyState <= 1) return;
  setNet('서버에 연결하는 중…');
  ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
  ws.onopen = () => { retry = 0; sendMsg({ type: 'hello', pid }); };
  ws.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch { return; } onMsg(m); };
  ws.onclose = () => {
    if (mode !== 'online') return;
    const wait = Math.min(10000, 800 * 2 ** retry++);
    setNet(`서버와 연결이 끊겼어요. ${Math.round(wait / 1000)}초 뒤 다시 연결해요…`, true);
    setTimeout(() => mode === 'online' && connect(), wait);
  };
}
const sendMsg = m => ws?.readyState === 1 && ws.send(JSON.stringify(m));
function setNet(t, bad) { const n = $('net'); n.textContent = t; n.classList.toggle('bad', !!bad); }

function onMsg(m) {
  if (m.type === 'hello') {
    setNet('서버에 연결됐어요.');
    // 초대 링크로 처음 온 경우엔 이름을 넣고 직접 참가하게 하고, 원래 있던 방이면 바로 다시 들어간다
    const saved = store.get('room');
    const code = saved && (!wantRoom || wantRoom === saved) ? saved : null;
    if (wantRoom && !code) { $('code').value = wantRoom; $('name').focus(); toast(`${wantRoom} 방에 초대받았어요. 이름을 넣고 참가를 눌러 주세요.`); }
    wantRoom = null;
    if (code) sendMsg({ type: 'join', code, name: $('name').value });
    else onlineRender();
  } else if (m.type === 'room') {
    if (!room || room.code !== m.code) { winClosed = false; $('toast').classList.remove('show'); }
    room = m;
    store.set('room', m.code);
    history.replaceState(null, '', '?room=' + m.code);
    onlineRender();
  } else if (m.type === 'left') {
    room = null; store.set('room', null); history.replaceState(null, '', location.pathname); onlineRender();
  } else if (m.type === 'error') {
    if (m.gone) { store.set('room', null); room = null; history.replaceState(null, '', location.pathname); onlineRender(); }
    toast(m.msg);
  }
}

function seatList(r) {
  return r.seats.map((s, j) => {
    const who = s.type === 'cpu' ? '컴퓨터' : s.taken ? esc(s.name) + (s.connected ? '' : ' (연결 끊김)') : '빈 자리 · 기다리는 중';
    return `<div class="pl${s.taken || s.type === 'cpu' ? '' : ' out'}"><div class="dot" style="background:${COLORS[s.color].hex}"></div>${j + 1}번 ${COLORS[s.color].name}<small>${who}${r.you === j ? ' · 나' : ''}</small></div>`;
  }).join('');
}

function onlineRender() {
  if (mode !== 'online') return;
  const r = room, inGame = !!r?.game;
  $('lobby').hidden = !!r;
  $('wait').hidden = !r || inGame;
  $('play').hidden = !inGame;
  if (!r) { if (S) draw(S, false, { hideWin: true }); return; }
  if (!inGame) {
    $('wCode').textContent = r.code;
    const link = location.origin + '/?room=' + r.code;
    $('wLink').textContent = link;
    $('wSeats').innerHTML = seatList(r);
    const open = r.seats.filter(s => s.type === 'human' && !s.taken).length;
    $('oStart').hidden = !r.host;
    $('oStart').disabled = open > 0;
    $('wHint').textContent = `${r.size || 7}×${r.size || 7} 판 · 색 ${(r.colors || DEFAULT_COLORS).map(i => COLORS[i].name).join('·')} · ` + (r.host
      ? (open ? `친구 ${open}명이 더 들어와야 시작할 수 있어요. 코드나 링크를 보내 주세요.` : '모두 모였어요. 시작해 보세요!')
      : '방장이 게임을 시작하기를 기다리고 있어요.');
    if (S) draw(S, false, { hideWin: true });
    return;
  }
  const g = r.game;
  const mine = r.you >= 0 && g.turn === r.you && g.winner < 0 && !r.seats[r.you].auto;
  const seatNote = r.seats.map(s => s.type === 'cpu' ? '컴퓨터' : s.auto ? '컴퓨터가 대신' : s.connected ? '접속 중' : '연결 끊김');
  const cur = r.seats[g.turn];
  draw(g, mine, {
    you: r.you, seatNote, hideWin: winClosed,
    waitText: cur.type === 'cpu' || cur.auto ? '컴퓨터가 생각하는 중…' : cur.connected ? '상대가 고르는 중이에요.' : '상대의 연결이 끊겼어요. 잠시 뒤 컴퓨터가 대신 움직여요.',
    endText: r.host ? '방장인 내가 한 판 더 시작할 수 있어요.' : '방장이 한 판 더 시작할 수 있어요.',
    againHidden: !r.host
  });
  $('restart').hidden = !(r.host && g.winner >= 0);
}

// ---------------- 모드 전환, 이벤트 ----------------
function setMode(m) {
  mode = m;
  $('mLocal').setAttribute('aria-pressed', m === 'local');
  $('mOnline').setAttribute('aria-pressed', m === 'online');
  $('online').hidden = m !== 'online';
  $('setupBox').hidden = m !== 'local';
  $('undo').hidden = m !== 'local';
  $('leave').hidden = m !== 'online';
  $('restart').hidden = false;
  rippleKey = '';
  if (m === 'local') {
    $('play').hidden = false;
    if (ws) { ws.onclose = null; ws.close(); ws = null; }
    room = null;
    localRender();
  } else {
    clearTimeout(cpuTimer);
    connect();
    onlineRender();
  }
}

function renderCpuChecks() {
  const n = +$('oCount').value;
  $('oCpu').innerHTML = Array.from({ length: n - 1 }, (_, j) =>
    `<label class="check" for="cpu${j + 1}"><input type="checkbox" id="cpu${j + 1}"> ${j + 2}번 자리는 컴퓨터</label>`).join('');
}

svg.addEventListener('click', e => { const g = e.target.closest('.tgt'); if (g) choose(+g.dataset.i); });
svg.addEventListener('keydown', e => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const g = e.target.closest('.tgt'); if (g) { e.preventDefault(); choose(+g.dataset.i); }
});
function choose(i) { mode === 'local' ? localPlay(i) : sendMsg({ type: 'move', to: i }); }

$('mLocal').onclick = () => setMode('local');
$('mOnline').onclick = () => setMode('online');
$('undo').onclick = localUndo;
$('restart').onclick = () => { winClosed = false; mode === 'local' ? localNew() : sendMsg({ type: 'start' }); };
$('again').onclick = () => { winClosed = false; mode === 'local' ? localNew() : sendMsg({ type: 'start' }); };
$('win').onclick = e => { if (e.target === $('win')) { winClosed = true; $('win').classList.remove('show'); } };
$('count').onchange = () => { cfg.seats = readSetup().seats; renderLocalColors(); };

// 색 고르기 칩: sel은 고른 색 번호 목록, n은 인원(색은 최소 max(3, 인원)개)
function chips(el, sel, n, onChange) {
  const min = Math.max(MIN_COLORS, n);
  el.innerHTML = COLORS.map((c, i) => `<button type="button" class="chip" data-c="${i}" aria-pressed="${sel.includes(i)}"><span class="dot" style="background:${c.hex};border-color:${c.dk}"></span>${c.name}</button>`).join('')
    + `<p class="muted">${sel.length}가지 색 · 적을수록 같은 색이 자주 이어져 연쇄와 멀리 뛰기가 많아져요. 최소 ${min}가지.</p>`;
  el.onclick = e => {
    const b = e.target.closest('.chip'); if (!b) return;
    const i = +b.dataset.c, on = sel.includes(i);
    if (on && sel.length <= min) return toast(`색은 최소 ${min}가지가 필요해요.`);
    onChange(on ? sel.filter(x => x !== i) : [...sel, i].sort((a, b) => a - b));
  };
}
function renderLocalColors() {
  const n = +$('count').value;
  if ($('type0')) cfg.seats = readSetup().seats;
  cfg.colors = fixColors(cfg.colors, n);
  cfg.seats = [...fitSeats(cfg.seats.slice(0, n), cfg.colors), ...cfg.seats.slice(n)];
  chips($('colors'), cfg.colors, n, c => { cfg.colors = c; renderLocalColors(); });
  renderSetup();
}
let oColors = [...DEFAULT_COLORS];
function renderOnlineColors() {
  const n = +$('oCount').value, keep = +$('oColor').value;
  oColors = fixColors(oColors, n);
  chips($('oColors'), oColors, n, c => { oColors = c; renderOnlineColors(); });
  $('oColor').innerHTML = oColors.map(i => `<option value="${i}"${i === keep ? ' selected' : ''}>${COLORS[i].name}</option>`).join('');
}
$('start').onclick = () => { renderLocalColors(); const c = readSetup(); cfg.n = c.n; cfg.seats = c.seats; cfg.size = +$('size').value; $('setupBox').open = false; localNew(); };
$('oCount').onchange = () => { renderCpuChecks(); renderOnlineColors(); };
$('name').oninput = () => store.set('name', $('name').value);
$('create').onclick = () => {
  const n = +$('oCount').value;
  sendMsg({ type: 'create', n, size: +$('oSize').value, colors: oColors, color: +$('oColor').value, name: $('name').value, cpu: [false, ...Array.from({ length: n - 1 }, (_, j) => $('cpu' + (j + 1)).checked)] });
};
$('join').onclick = () => {
  const code = $('code').value.trim().toUpperCase();
  if (code.length !== 4) return toast('방 코드 4글자를 넣어 주세요.');
  sendMsg({ type: 'join', code, name: $('name').value });
};
$('code').onkeydown = e => { if (e.key === 'Enter') $('join').click(); };
$('oStart').onclick = () => sendMsg({ type: 'start' });
$('leave').onclick = $('wLeave').onclick = () => { sendMsg({ type: 'leave' }); };
$('copy').onclick = async () => {
  const link = $('wLink').textContent;
  try { await navigator.clipboard.writeText(link); toast('초대 링크를 복사했어요.'); }
  catch { toast('복사가 안 됐어요. 링크를 직접 길게 눌러 복사해 주세요.'); }
};

// ---------------- 시작 ----------------
renderOnlineColors();
$('name').value = store.get('name') || '';
renderCpuChecks();
cfg = defCfg();
$('count').value = cfg.n;
$('size').value = cfg.size;
renderLocalColors();
localNew();

const qs = new URLSearchParams(location.search).get('room');
if (qs) { wantRoom = qs.toUpperCase().slice(0, 4); $('code').value = wantRoom; }
if (qs || store.get('room')) setMode('online');
