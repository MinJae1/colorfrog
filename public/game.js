// 개구리 연못: 브라우저와 서버가 함께 쓰는 게임 규칙
export const SIZES = [7, 9, 12];
export const COLORS = [
  { name: '빨강', hex: '#f03c4b', dk: '#8f1520', petals: 5 },
  { name: '노랑', hex: '#ffd21f', dk: '#9a7400', petals: 6 },
  { name: '파랑', hex: '#2f7bff', dk: '#123f94', petals: 7 },
  { name: '보라', hex: '#a256ff', dk: '#55219b', petals: 4 },
  { name: '하양', hex: '#f6f3ea', dk: '#8e8a7c', petals: 8 },
  { name: '초록', hex: '#3cc35a', dk: '#17692b', petals: 3 },
  { name: '주황', hex: '#ff8a1f', dk: '#9c4a00', petals: 9 },
  { name: '분홍', hex: '#ff7ac8', dk: '#a3236e', petals: 2 },
  { name: '하늘', hex: '#5fd7e8', dk: '#16798a', petals: 10 }
];
export const DEFAULT_COLORS = [0, 1, 2, 3, 4, 5];
export const MIN_COLORS = 3;

// 판에 쓸 색 목록을 정리한다: 중복·잘못된 값 제거, 최소 개수(3개, 그리고 인원 수) 보장
export function fixColors(list, n = 2) {
  let c = [...new Set((Array.isArray(list) ? list : []).map(Number))].filter(i => Number.isInteger(i) && i >= 0 && i < COLORS.length).sort((a, b) => a - b);
  for (const i of [...DEFAULT_COLORS, ...COLORS.keys()]) { if (c.length >= Math.max(MIN_COLORS, n)) break; if (!c.includes(i)) c.push(i); }
  return c.sort((a, b) => a - b);
}
// 개구리 색이 판의 색 안에 있고 서로 겹치지 않게 맞춘다
export function fitSeats(seats, colors) {
  const used = new Set();
  return seats.map(s => {
    let c = s.color;
    if (!colors.includes(c) || used.has(c)) c = colors.find(i => !used.has(i));
    used.add(c);
    return { ...s, color: c };
  });
}
// 시작 자리: 모서리부터, 3명이면 아래쪽 가운데
export function starts(n, size) {
  const L = size - 1, tl = 0, tr = L, bl = L * size, br = size * size - 1, bm = L * size + Math.floor(size / 2);
  return { 2: [tl, br], 3: [tl, tr, bm], 4: [tl, tr, bl, br] }[n];
}

export const rc = (i, size) => [i % size, Math.floor(i / size)];
export const cellName = (i, size) => { const [x, y] = rc(i, size); return String.fromCharCode(65 + x) + (y + 1); };

function adj(i, N) {
  const [x, y] = rc(i, N), o = [];
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
    if (!dx && !dy) continue;
    const a = x + dx, b = y + dy;
    if (a >= 0 && a < N && b >= 0 && b < N) o.push(b * N + a);
  }
  return o;
}

// seats: [{type:'human'|'cpu', color, name?}]
export function createGame(seats, rnd = Math.random, size = 7, colorList = DEFAULT_COLORS) {
  const n = seats.length, N = SIZES.includes(size) ? size : 7;
  const colors = fixColors(colorList, n);
  seats = fitSeats(seats, colors);
  const st = {
    n, size: N, colors,
    seats: seats.map(s => ({ type: s.type, color: s.color, name: s.name || '' })),
    board: Array.from({ length: N * N }, () => colors[Math.floor(rnd() * colors.length)]),
    frogs: starts(n, N).map(p => ({ pos: p, alive: true })),
    turn: 0, chain: false, winner: -1, last: [],
    log: ['새 게임을 시작했어요.']
  };
  beginTurn(st);
  return st;
}

export function pname(st, k) {
  const s = st.seats[k];
  const base = s.name ? `${s.name}(${COLORS[s.color].name})` : `${COLORS[s.color].name} 개구리`;
  return base + (s.type === 'cpu' ? '(컴퓨터)' : '');
}

export const sz = st => st.size || 7;
const occ = st => new Set(st.frogs.filter(f => f.alive).map(f => f.pos));

export function moves(st, k, chain = st.chain && k === st.turn) {
  const f = st.frogs[k];
  if (!f || !f.alive) return [];
  const o = occ(st), res = new Map();
  if (chain) {
    const c = st.board[f.pos];
    for (const a of adj(f.pos, sz(st))) if (st.board[a] === c && !o.has(a)) res.set(a, 'chain');
  } else {
    for (const a of adj(f.pos, sz(st))) if (st.board[a] >= 0 && !o.has(a)) res.set(a, 'step');
    const col = st.seats[k].color;
    st.board.forEach((c, i) => { if (c === col && !o.has(i) && i !== f.pos && !res.has(i)) res.set(i, 'leap'); });
  }
  return [...res].map(([to, kind]) => ({ to, kind }));
}

export function beginTurn(st) {
  for (let g = 0; g < st.n + 1; g++) {
    const alive = st.frogs.filter(f => f.alive).length;
    if (alive <= 1) { st.winner = Math.max(0, st.frogs.findIndex(f => f.alive)); st.log.push(`${pname(st, st.winner)} 승리!`); return; }
    if (!st.frogs[st.turn].alive) { st.turn = (st.turn + 1) % st.n; continue; }
    if (moves(st, st.turn, false).length === 0) {
      st.frogs[st.turn].alive = false;
      st.log.push(`${pname(st, st.turn)}: 뛸 곳이 없어 탈락했어요.`);
      st.turn = (st.turn + 1) % st.n;
      continue;
    }
    return;
  }
}

// 현재 차례 개구리를 to로 옮긴다. 성공하면 true.
export function play(st, to) {
  if (st.winner >= 0) return false;
  const k = st.turn, m = moves(st, k).find(x => x.to === to);
  if (!m) return false;
  const f = st.frogs[k], from = f.pos;
  f.pos = to; st.board[from] = -1; st.last = [from];
  st.log.push(`${pname(st, k)}: ${{ leap: '멀리 뛰어', step: '옮겨', chain: '연쇄로 건너' }[m.kind]} ${cellName(to, sz(st))}로.`);
  if (st.log.length > 200) st.log.splice(0, st.log.length - 200);
  st.chain = true;
  if (moves(st, k).length) return true;
  st.chain = false;
  st.turn = (st.turn + 1) % st.n;
  beginTurn(st);
  return true;
}

export function cpuPick(st, rnd = Math.random) {
  const k = st.turn;
  let best = null, bs = -1e9;
  for (const m of moves(st, k)) {
    const t = { ...st, chain: false, board: st.board.slice(), frogs: st.frogs.map(f => ({ ...f })) };
    t.board[t.frogs[k].pos] = -1; t.frogs[k].pos = m.to;
    const mine = moves(t, k, false).length;
    let sc = mine;
    for (let j = 0; j < st.n; j++) {
      if (j === k || !t.frogs[j].alive) continue;
      const om = moves(t, j, false).length;
      sc -= om * 1.3; if (om === 0) sc += 40;
    }
    if (mine === 0) sc -= 60;
    sc += rnd() * 1.2;
    if (sc > bs) { bs = sc; best = m; }
  }
  return best;
}
