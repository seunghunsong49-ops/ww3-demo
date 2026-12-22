// 지도 그리기와 터치/마우스 조작.
'use strict';

const SQ3 = Math.sqrt(3);
const COL_OUT = '#070b11', COL_SEA = '#1c3452', COL_SEA_SHALLOW = '#24426a', COL_NOOWNER = '#96968c', COL_UNUSED = '#cdd6de';
const VECTOR_ZOOM = 9;

function hexToRgb(h) { const v = parseInt(h.slice(1), 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; }
// 동맹 보기 색(동맹 묶음마다 하나)
const BLOC_COLORS = ['#e8453c', '#f2b632', '#2fbf71', '#a259ff', '#ff7a1a', '#ff5fa2', '#1fc8d6', '#8bc34a', '#c48a5a', '#e0e0e0'];
function mixColor(hex, other, t) {
  const a = hexToRgb(hex), b = other;
  return `rgb(${Math.round(a[0] * (1 - t) + b[0] * t)},${Math.round(a[1] * (1 - t) + b[1] * t)},${Math.round(a[2] * (1 - t) + b[2] * t)})`;
}

class MapView {
  constructor(canvas) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d');
    this.camX = 0; this.camY = 0; this.zoom = 18;
    this.imgs = {};
    this.fx = [];
    this.anim = null;
    this.reach = null; this.attack = null; this.sel = null; this.mark = -1;
    this.onTap = null;
    this.pointers = new Map();
    this.dirty = true;
    window.addEventListener('resize', () => this.resize());
    this.resize();
    this.bindInput();
    const loop = (t) => { this.frame(t); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }

  // 동맹 묶음: 동맹으로 이어진 나라들(2개 이상)의 목록
  allianceBlocs() {
    const g = this.g, d = g.dip, seen = new Set(), blocs = [];
    for (const n of g.nations) {
      if (n.elim || seen.has(n) || !d.alliesOf(n).length) continue;
      const grp = [], q = [n]; seen.add(n);
      while (q.length) { const a = q.shift(); grp.push(a); for (const e of d.alliesOf(a)) if (!seen.has(e) && !e.elim) { seen.add(e); q.push(e); } }
      blocs.push(grp.sort((a, b) => b.cityCount - a.cityCount));
    }
    return blocs.sort((a, b) => b.reduce((s, n) => s + n.cityCount, 0) - a.reduce((s, n) => s + n.cityCount, 0));
  }
  // 나라 색 다시 계산. 동맹 보기면 동맹끼리 같은 색, 동맹 없는 나라는 회색
  recolor() {
    const g = this.g, P = g.player, E = g.battle ? g.battle.enemy : null;
    this.blocColor = null;
    if (this.warSides && !g.battle) { // 전쟁 보기: 한쪽 파랑, 다른 쪽 빨강, 나머지 회색
      const A = this.warSides.a, B = this.warSides.b, col = i => A.has(i) ? '#2f7fe0' : B.has(i) ? '#e0483a' : null;
      this.colorCache = this.m.countries.map((c, i) => col(i) ? mixColor(col(i), [92, 98, 86], 0.2) : 'rgb(118,120,114)');
      this.mtnCache = this.m.countries.map((c, i) => col(i) ? mixColor(col(i), [52, 54, 46], 0.45) : 'rgb(86,88,82)');
      this.baseDirty = true; this.dirty = true;
      return;
    }
    if (this.allianceMode && !g.battle) {
      const blocs = this.allianceBlocs();
      this.blocs = blocs;
      this.blocColor = new Map();
      blocs.forEach((b, i) => { const col = BLOC_COLORS[i % BLOC_COLORS.length]; for (const n of b) this.blocColor.set(n.id, col); });
      this.blocSig = blocs.map(b => b.map(n => n.id).join(',')).join('|');
      const col = i => this.blocColor.get(i);
      this.colorCache = this.m.countries.map((c, i) => col(i) ? mixColor(col(i), [92, 98, 86], 0.25) : 'rgb(118,120,114)');
      this.mtnCache = this.m.countries.map((c, i) => col(i) ? mixColor(col(i), [52, 54, 46], 0.5) : 'rgb(86,88,82)');
      this.baseDirty = true; this.dirty = true;
      return;
    }
    // 전투 지도: 우리 편·적만 색, 나머지 나라는 흐리게
    const side = i => g.battle && (i === P.id || i === E.id);
    const base = (c, i) => !g.battle ? c.color : i === P.id ? P.color : i === E.id ? E.color : c.color;
    this.colorCache = this.m.countries.map((c, i) => g.battle && !side(i) ? mixColor(c.color, [112, 114, 106], 0.93) : mixColor(base(c, i), [92, 98, 86], g.battle ? 0.3 : 0.42));
    this.mtnCache = this.m.countries.map((c, i) => g.battle && !side(i) ? mixColor(c.color, [78, 80, 72], 0.93) : mixColor(base(c, i), [52, 54, 46], 0.58));
    this.baseDirty = true; this.dirty = true;
  }
  // 동맹이 바뀌었으면 다시 칠함(동맹 보기일 때만)
  refreshAlliance() {
    if (!this.allianceMode || !this.g || this.g.battle) return;
    const sig = this.allianceBlocs().map(b => b.map(n => n.id).join(',')).join('|');
    if (sig !== this.blocSig) this.recolor();
  }

  setGame(g) {
    this.flagCache = null;
    this.g = g; this.m = g.map;
    this.wrapW = this.m.W * SQ3;
    this.box = null;
    if (g.region && g.battle) { // 잘라 낸 지역의 크기(세계 좌표)
      const [x, y] = this.cellXY(g.battle.center), sp = g.battle.spec;
      this.box = { x, y, w: (2 * sp.rx + 0.2) * SQ3, h: (2 * sp.ry) * 1.5 + 1.2 };
    }
    this.allianceMode = false; this.warSides = null; this.blocSig = '';
    this.recolor();
    this.isShallow = new Uint8Array(this.m.terrain.length);
    for (let i = 0; i < this.m.terrain.length; i++)
      if (this.m.isSea(i)) for (const n of this.m.neighbors(i)) if (this.m.isLand(n)) { this.isShallow[i] = 1; break; }
    this.buildBase();
    this.dirty = true;
  }

  loadImages(names) {
    return Promise.all(names.map(n => new Promise(res => {
      const im = new Image();
      im.onload = () => { this.imgs[n] = im; res(); };
      im.onerror = () => res();
      im.src = 'img/' + n + '.webp';
    })));
  }

  resize() {
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = window.innerWidth; this.h = window.innerHeight;
    this.cv.width = Math.round(this.w * this.dpr); this.cv.height = Math.round(this.h * this.dpr);
    this.cv.style.width = this.w + 'px'; this.cv.style.height = this.h + 'px';
    this.dirty = true;
  }

  // ---------- 좌표 ----------
  cellXY(i) { const c = i % this.m.W, r = (i / this.m.W) | 0; return [SQ3 * (c + 0.5 * (r & 1)), 1.5 * r]; }
  toScreen(x, y) {
    let dx = x - this.camX;
    dx -= Math.round(dx / this.wrapW) * this.wrapW;
    return [dx * this.zoom + this.w / 2, (y - this.camY) * this.zoom + this.h / 2];
  }
  cellScreen(i) { const [x, y] = this.cellXY(i); return this.toScreen(x, y); }
  screenToCell(sx, sy) {
    const x = (sx - this.w / 2) / this.zoom + this.camX, y = (sy - this.h / 2) / this.zoom + this.camY;
    const qf = SQ3 / 3 * x - y / 3, rf = 2 / 3 * y, sf = -qf - rf;
    let q = Math.round(qf), r = Math.round(rf); const s = Math.round(sf);
    const dq = Math.abs(q - qf), dr = Math.abs(r - rf), ds = Math.abs(s - sf);
    if (dq > dr && dq > ds) q = -r - s; else if (dr > ds) r = -q - s;
    if (r < 0 || r >= this.m.H) return -1;
    return this.m.idx(q + (r - (r & 1)) / 2, r);
  }
  centerOn(i, zoom) {
    const [x, y] = this.cellXY(i);
    this.camX = x; this.camY = y;
    if (zoom) this.zoom = zoom;
    this.clampCam(); this.dirty = true;
  }
  minZoom() {
    if (this.box) return Math.max(this.w / this.box.w, this.h / this.box.h);
    return Math.max(1.2, this.h / (1.5 * this.m.H + 4));
  }
  clampCam() {
    if (this.box) { // 전투 지도: 잘라 낸 지역 밖은 보이지 않게
      const b = this.box;
      this.zoom = Math.max(this.minZoom(), Math.min(70, this.zoom));
      const hw = this.w / 2 / this.zoom, hh = this.h / 2 / this.zoom;
      let dx = this.camX - b.x; dx -= Math.round(dx / this.wrapW) * this.wrapW;
      dx = Math.max(-b.w / 2 + hw, Math.min(b.w / 2 - hw, dx));
      this.camX = b.x + dx;
      this.camY = Math.max(b.y - b.h / 2 + hh, Math.min(b.y + b.h / 2 - hh, this.camY));
      return;
    }
    this.zoom = Math.max(this.minZoom(), Math.min(70, this.zoom));
    const half = this.h / 2 / this.zoom;
    const top = -1 + half, bot = 1.5 * (this.m.H - 1) + 1 - half;
    this.camY = top > bot ? (1.5 * (this.m.H - 1)) / 2 : Math.max(top, Math.min(bot, this.camY));
    this.camX = ((this.camX % this.wrapW) + this.wrapW) % this.wrapW;
  }

  // ---------- 색 ----------
  cellColor(i) {
    if (this.g.region && !this.g.region[i]) return COL_OUT;
    const t = this.m.terrain[i];
    if (t === SEA) return this.isShallow[i] ? COL_SEA_SHALLOW : COL_SEA;
    if (t === UNUSED) return COL_UNUSED;
    const c = this.m.country[i];
    if (c < 0) return this.m.mountain[i] ? '#7d7d74' : COL_NOOWNER;
    return this.m.mountain[i] ? this.mtnCache[c] : this.colorCache[c];
  }

  hexPath(p, x, y, s) {
    const a = s * SQ3 / 2, b = s / 2;
    p.moveTo(x, y - s); p.lineTo(x + a, y - b); p.lineTo(x + a, y + b);
    p.lineTo(x, y + s); p.lineTo(x - a, y + b); p.lineTo(x - a, y - b); p.closePath();
  }

  // 지도 전체를 한 장의 그림으로 미리 그려 둡니다(멀리서 볼 때 사용).
  buildBase() {
    const s = 6, m = this.m;
    this.baseScale = s;
    const W = Math.ceil((this.wrapW + SQ3) * s), H = Math.ceil((1.5 * m.H + 1) * s);
    if (!this.base) this.base = document.createElement('canvas');
    this.base.width = W; this.base.height = H;
    const c = this.base.getContext('2d');
    const bg = this.g.region ? COL_OUT : COL_SEA; // 전투 지도는 바깥을 배경색으로 두고 안쪽만 그림
    c.fillStyle = bg; c.fillRect(0, 0, W, H);
    const groups = new Map();
    for (let i = 0; i < m.terrain.length; i++) {
      if (this.g.region && !this.g.region[i]) continue;
      const col = this.cellColor(i);
      if (col === bg) continue;
      let p = groups.get(col); if (!p) { p = new Path2D(); groups.set(col, p); }
      const [x, y] = this.cellXY(i);
      this.hexPath(p, (x + SQ3 / 2) * s, (y + 1) * s, s * 1.04);
      if (m.col(i) === 0) this.hexPath(p, (x + SQ3 / 2 + this.wrapW) * s, (y + 1) * s, s * 1.04);
    }
    for (const [col, p] of groups) { c.fillStyle = col; c.fill(p); }
    c.strokeStyle = 'rgba(15,18,22,0.75)'; c.lineWidth = 1.1;
    c.stroke(this.borderPath((x, y) => [(x + SQ3 / 2) * s, (y + 1) * s], s, 0, m.terrain.length));
    this.baseDirty = false;
  }

  borderPath(tr, s, from, to, cells) {
    const p = new Path2D(), m = this.m;
    const edge = (i, d) => { // 방향 d 쪽 변의 두 꼭짓점(꼭짓점 0=위, 시계 방향)
      const corners = [[1, 2], [0, 1], [5, 0], [4, 5], [3, 4], [2, 3]][d];
      const [x, y] = this.cellXY(i);
      const pt = k => { const ang = Math.PI / 180 * (90 - 60 * k); return tr(x + Math.cos(ang), y - Math.sin(ang)); };
      const a = pt(corners[0]), b = pt(corners[1]);
      if (Math.abs(a[0] - b[0]) > s * 4) return; // 순환 경계에서 화면을 가로지르는 선 방지
      p.moveTo(a[0], a[1]); p.lineTo(b[0], b[1]);
    };
    const visit = i => {
      if (!m.isLand(i)) return;
      const a = m.country[i];
      for (let d = 0; d < 3; d++) {
        const j = m.neighbor(i, d);
        if (j < 0 || !m.isLand(j)) continue;
        if (m.country[j] !== a) edge(i, d);
      }
      for (let d = 3; d < 6; d++) {
        const j = m.neighbor(i, d);
        if (j < 0 || !m.isLand(j)) continue;
        if (m.country[j] !== a) edge(i, d);
      }
    };
    if (cells) cells.forEach(visit); else for (let i = from; i < to; i++) visit(i);
    return p;
  }

  // ---------- 그리기 ----------
  frame(t) {
    this.now = t;
    const animating = this.anim || this.fx.length;
    if (!this.g || (!this.dirty && !animating)) return;
    this.dirty = false;
    if (this.baseDirty) this.buildBase();
    const c = this.ctx;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.fillStyle = this.g.region ? COL_OUT : COL_SEA; c.fillRect(0, 0, this.w, this.h);
    if (this.zoom >= VECTOR_ZOOM) this.drawVector(c); else this.drawBase(c);
    this.drawHighlights(c);
    this.drawPorts(c);
    this.drawUnits(c, t);
    this.drawCities(c);
    this.drawFx(c, t);
    this.drawFlights(c, t);
  }

  drawBase(c) {
    const s = this.baseScale, z = this.zoom;
    const [sx0, sy0] = [(-SQ3 / 2 - this.camX) * z + this.w / 2, (-1 - this.camY) * z + this.h / 2];
    const bw = this.base.width / s * z, bh = this.base.height / s * z;
    c.imageSmoothingEnabled = true;
    for (let k = -1; k <= 2; k++) {
      const x = sx0 + k * this.wrapW * z;
      if (x > this.w || x + bw < 0) continue;
      c.drawImage(this.base, x, sy0, bw, bh);
    }
  }

  visibleCells() {
    const z = this.zoom, m = this.m;
    const y0 = this.camY - this.h / 2 / z, y1 = this.camY + this.h / 2 / z;
    const x0 = this.camX - this.w / 2 / z, x1 = this.camX + this.w / 2 / z;
    const r0 = Math.max(0, Math.floor(y0 / 1.5) - 1), r1 = Math.min(m.H - 1, Math.ceil(y1 / 1.5) + 1);
    const c0 = Math.floor(x0 / SQ3) - 1, c1 = Math.ceil(x1 / SQ3) + 1;
    const out = [];
    for (let r = r0; r <= r1; r++) for (let cc = c0; cc <= c1; cc++) out.push(m.idx(cc, r));
    return out;
  }

  drawVector(c) {
    const z = this.zoom, cells = this.visibleCells();
    const groups = new Map();
    const bg = this.g.region ? COL_OUT : COL_SEA;
    for (const i of cells) {
      const col = this.cellColor(i);
      if (col === bg) continue;
      let p = groups.get(col); if (!p) { p = new Path2D(); groups.set(col, p); }
      const [x, y] = this.cellScreen(i);
      this.hexPath(p, x, y, z * 1.02);
    }
    for (const [col, p] of groups) { c.fillStyle = col; c.fill(p); }
    if (z >= 14) { // 칸 격자
      const grid = new Path2D();
      for (const i of cells) if (this.m.isLand(i)) { const [x, y] = this.cellScreen(i); this.hexPath(grid, x, y, z); }
      c.strokeStyle = 'rgba(0,0,0,0.10)'; c.lineWidth = 1; c.stroke(grid);
    }
    c.strokeStyle = 'rgba(15,18,22,0.8)'; c.lineWidth = Math.max(1.2, z / 9);
    c.stroke(this.borderPath((x, y) => this.toScreen(x, y), z, 0, 0, cells));
    if (z >= 16) { // 산
      c.fillStyle = 'rgba(30,28,24,0.45)';
      const p = new Path2D();
      for (const i of cells) {
        if (!this.m.mountain[i] || !this.m.isLand(i)) continue;
        const [x, y] = this.cellScreen(i), s = z * 0.42;
        p.moveTo(x - s, y + s * 0.55); p.lineTo(x - s * 0.25, y - s * 0.6); p.lineTo(x + s * 0.15, y + s * 0.05);
        p.lineTo(x + s * 0.45, y - s * 0.3); p.lineTo(x + s, y + s * 0.55); p.closePath();
      }
      c.fill(p);
    }
  }

  onScreen(x, y, pad) { return x > -pad && x < this.w + pad && y > -pad && y < this.h + pad; }

  drawHighlights(c) {
    const z = this.zoom;
    if (this.reach) {
      const p = new Path2D();
      for (const i of this.reach.keys()) { const [x, y] = this.cellScreen(i); if (this.onScreen(x, y, z)) this.hexPath(p, x, y, z * 0.92); }
      c.fillStyle = 'rgba(255,255,255,0.28)'; c.fill(p);
      c.strokeStyle = 'rgba(255,255,255,0.75)'; c.lineWidth = Math.max(1, z / 14); c.stroke(p);
    }
    if (this.attack) {
      const p = new Path2D();
      for (const i of this.attack) { const [x, y] = this.cellScreen(i); this.hexPath(p, x, y, z * 0.92); }
      const pulse = 0.35 + 0.15 * Math.sin((this.now || 0) / 180);
      c.fillStyle = `rgba(230,60,50,${pulse})`; c.fill(p);
      c.strokeStyle = 'rgba(255,120,110,0.95)'; c.lineWidth = Math.max(1.5, z / 10); c.stroke(p);
      this.dirty = true;
    }
    if (this.mark >= 0) {
      const [x, y] = this.cellScreen(this.mark);
      const p = new Path2D(); this.hexPath(p, x, y, z * 0.95);
      c.strokeStyle = '#5a8ae6'; c.lineWidth = Math.max(2, z / 8); c.stroke(p);
    }
  }

  drawPorts(c) {
    const z = this.zoom;
    if (z < 10) return;
    for (const p of this.g.rules.ports) {
      if (this.g.region && !this.g.region[p.cell]) continue;
      const [x, y] = this.cellScreen(p.cell);
      if (!this.onScreen(x, y, z * 2)) continue;
      const lv = this.g.portLevel[p.id];
      const north = p.facing === 1 || p.facing === 2;
      const im = this.imgs[(north ? 'port_north_lv' : 'port_lv') + lv];
      if (!im) continue;
      const flip = p.facing === 3 || p.facing === 4 || p.facing === 2;
      const s = z * (0.9 + lv * 0.12) * 1.15;
      const k = s / Math.max(im.width, im.height);
      const w = im.width * k, h = im.height * k;
      c.save(); c.translate(x, y + z * 0.25);
      if (flip) c.scale(-1, 1);
      c.globalAlpha = 0.95; c.drawImage(im, -w / 2, -h / 2, w, h);
      c.restore();
    }
  }

  drawCities(c) {
    const z = this.zoom, g = this.g;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    for (const city of g.map.cities) {
      if (g.region && !g.region[city.cell]) continue;
      if (!city.capital && z < 5) continue;
      if (!city.capital && city.level < 3 && z < 8) continue;
      const [x, y] = this.cellScreen(city.cell);
      if (!this.onScreen(x, y, 80)) continue;
      const owner = g.cityOwnerOf(city);
      const s = g.cs(city);
      const ownerCol = this.blocColor ? (owner && this.blocColor.get(owner.id)) || '#9a9a92' : owner && (!g.battle || owner === g.player || owner === g.battle.enemy) ? owner.color : '#9a9a92';
      const occupied = z >= 14 && g.unitAt.has(city.cell) && !(this.anim && this.anim.unit.cell === city.cell);
      const r = occupied ? z * 0.24 : Math.max(3, z * (0.22 + 0.05 * s.lv.city_level));
      const mx = occupied ? x - z * 0.66 : x, my = occupied ? y - z * 0.62 : y; // 부대가 있으면 왼쪽 위에 작게
      const isOrigCap = owner && owner.capital === city;
      if (city.capital) {
        this.star(c, mx, my, r * 1.35, isOrigCap ? '#f2c14e' : '#b8b8b8', ownerCol);
      } else {
        c.beginPath(); c.arc(mx, my, r, 0, Math.PI * 2);
        c.fillStyle = '#f4f1e6'; c.fill();
        c.lineWidth = Math.max(1.5, r * 0.4); c.strokeStyle = ownerCol; c.stroke();
        if (z >= 14) { c.fillStyle = '#222'; c.font = `700 ${Math.round(r * 1.1)}px sans-serif`; c.fillText(s.lv.city_level, mx, my + 0.5); }
      }
      if (s.hp < s.maxHp && z >= 10) this.hpBar(c, x, y - (occupied ? z * 1.05 : r * 1.9), z * 1.3, s.hp / s.maxHp, s.hp <= 0 ? '#e0706a' : '#e8c65a');
      const showName = z >= 24 || (z >= 14 && (city.capital || s.lv.city_level >= 4)) || (z >= 6 && city.capital && z < 14 && owner && owner.capital === city && city.level >= 5);
      if (showName) {
        const fs = Math.round(Math.max(10, Math.min(16, z * 0.55)));
        c.font = `700 ${fs}px -apple-system, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif`;
        const ty = occupied ? y + z * 0.78 + fs * 0.95 : y + r + fs * 0.85 + (z >= 14 ? z * 0.45 : 0);
        c.lineWidth = 3; c.strokeStyle = 'rgba(10,12,16,0.85)'; c.strokeText(city.ko, x, ty);
        c.fillStyle = '#fff'; c.fillText(city.ko, x, ty);
      }
    }
  }

  star(c, x, y, r, fill, stroke) {
    c.beginPath();
    for (let k = 0; k < 10; k++) {
      const rr = k % 2 ? r * 0.45 : r, a = -Math.PI / 2 + k * Math.PI / 5;
      k ? c.lineTo(x + rr * Math.cos(a), y + rr * Math.sin(a)) : c.moveTo(x + rr * Math.cos(a), y + rr * Math.sin(a));
    }
    c.closePath(); c.fillStyle = fill; c.fill();
    c.lineWidth = Math.max(1.5, r * 0.2); c.strokeStyle = stroke; c.stroke();
  }

  hpBar(c, x, y, w, ratio, col) {
    const h = Math.max(3, w * 0.09);
    c.fillStyle = 'rgba(10,12,16,0.85)'; c.fillRect(x - w / 2 - 1, y - h / 2 - 1, w + 2, h + 2);
    c.fillStyle = col || (ratio > 0.5 ? '#7cc77a' : ratio > 0.25 ? '#e8c65a' : '#e0706a');
    c.fillRect(x - w / 2, y - h / 2, w * Math.max(0, ratio), h);
  }

  unitPos(u, t) {
    if (this.anim && this.anim.unit === u) {
      const a = this.anim, k = Math.min(1, (t - a.t0) / a.dur) * (a.cells.length - 1);
      const i = Math.floor(k), f = k - i;
      const p0 = this.cellScreen(a.cells[i]), p1 = this.cellScreen(a.cells[Math.min(a.cells.length - 1, i + 1)]);
      if (Math.abs(p1[0] - p0[0]) > this.w) return p1;
      return [p0[0] + (p1[0] - p0[0]) * f, p0[1] + (p1[1] - p0[1]) * f];
    }
    return this.cellScreen(u.cell);
  }

  drawUnits(c, t) {
    const z = this.zoom, g = this.g;
    if (this.anim && t - this.anim.t0 >= this.anim.dur) { const done = this.anim.done; this.anim = null; this.dirty = true; if (done) done(); }
    if (z < 5) return;
    const morQ = [];
    for (const u of g.units) {
      const [x, y] = this.unitPos(u, t);
      if (!this.onScreen(x, y, z * 2)) continue;
      const mine = u.owner === g.player;
      if (z < 14) {
        const r = Math.max(2.5, z * 0.32);
        c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2);
        c.fillStyle = u.owner.color; c.fill();
        c.lineWidth = mine ? 2 : 1.2; c.strokeStyle = mine ? '#fff' : 'rgba(0,0,0,.7)'; c.stroke();
        if (mine && u.moves > 0 && !u.attacked) { // 아직 행동 안 한 부대: 반짝이는 테두리
          const k = 0.5 + 0.5 * Math.sin(t / 260);
          c.beginPath(); c.arc(x, y, r + 2 + 2 * k, 0, Math.PI * 2);
          c.strokeStyle = `rgba(255,230,130,${0.35 + 0.55 * k})`; c.lineWidth = 2; c.stroke();
          this.dirty = true;
        }
        if (this.sel === u) { c.beginPath(); c.arc(x, y, r + 3, 0, Math.PI * 2); c.strokeStyle = '#d9a55a'; c.lineWidth = 2.5; c.stroke(); }
        continue;
      }
      const R = z * 0.78;
      if (mine && u.moves > 0 && !u.attacked && !(this.anim && this.anim.unit === u)) { // 아직 행동 안 한 부대: 발밑 원이 반짝임
        const k = 0.5 + 0.5 * Math.sin(t / 260);
        const ey = y + R * 0.98, rx = R * (1.3 + 0.12 * k), ry = R * (0.46 + 0.05 * k);
        c.save();
        c.beginPath(); c.ellipse(x, ey, rx, ry, 0, 0, Math.PI * 2);
        c.fillStyle = `rgba(255,226,120,${0.18 + 0.3 * k})`; c.fill();
        c.lineWidth = Math.max(2, z * 0.09); c.strokeStyle = `rgba(255,236,150,${0.45 + 0.5 * k})`;
        c.shadowColor = 'rgba(255,220,110,0.9)'; c.shadowBlur = z * 0.5 * k; c.stroke();
        c.restore();
        this.dirty = true;
      }
      c.beginPath(); c.arc(x, y, R, 0, Math.PI * 2);
      c.fillStyle = 'rgba(14,18,24,0.72)'; c.fill();
      c.lineWidth = Math.max(2, z * 0.11); c.strokeStyle = u.owner.color; c.stroke();
      const im = this.imgs[u.embarked ? 'unit_transport' : u.type.img];
      if (im) {
        const k = (R * 1.72) / Math.max(im.width, im.height);
        const w = im.width * k, h = im.height * k;
        c.save();
        c.beginPath(); c.arc(x, y, R * 0.98, 0, Math.PI * 2); c.clip();
        if (mine && u.moves <= 0 && u.attacked) c.globalAlpha = 0.55;
        c.drawImage(im, x - w / 2, y - h / 2 + (u.type.cat === 'infantry' && !u.embarked ? R * 0.08 : 0), w, h);
        c.restore();
      }
      if (this.sel === u) {
        c.beginPath(); c.arc(x, y, R + z * 0.12, 0, Math.PI * 2);
        c.strokeStyle = '#d9a55a'; c.lineWidth = Math.max(3, z * 0.13); c.stroke();
      }
      this.hpBar(c, x, y + R + z * 0.12, R * 1.5, u.hp / u.maxHp);
      if (u.n > 1) { // 중첩 수
        const bx = x - R * 0.78, by = y + R * 0.55, br = Math.max(6, z * 0.2);
        c.beginPath(); c.arc(bx, by, br, 0, Math.PI * 2); c.fillStyle = '#d9a55a'; c.fill();
        c.lineWidth = 1.5; c.strokeStyle = '#0f141b'; c.stroke();
        c.fillStyle = '#1a1408'; c.font = `800 ${Math.round(br * 1.2)}px sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
        c.fillText(u.n, bx, by + 0.5);
      }
      if (u.gen) { // 장군이 있는 부대: 위쪽 가운데에 작은 초상화
        const gn = Generals.get(u.gen), fim = gn && this.genFace(gn);
        const pr = Math.max(7, R * 0.4), px = x, py = y - R - pr * 0.55;
        c.save();
        c.beginPath(); c.arc(px, py, pr + 1.5, 0, Math.PI * 2); c.fillStyle = '#ffd23d'; c.fill();
        c.beginPath(); c.arc(px, py, pr, 0, Math.PI * 2); c.fillStyle = '#1a1f28'; c.fill();
        if (fim) { c.clip(); c.drawImage(fim, px - pr, py - pr, pr * 2, pr * 2); }
        c.restore();
        c.beginPath(); c.arc(px, py, pr + 1.5, 0, Math.PI * 2); c.lineWidth = 1.2; c.strokeStyle = '#1a1408'; c.stroke();
      }
      const mor = this.g.moraleOf(u); // 사기: 왼쪽 위에 크게
      if (mor) morQ.push([x, y, R, mor]); // 다른 부대에 가리지 않도록 마지막에 그림
      const fl = this.flagImg(u.owner); // 오른쪽 아래 국기
      if (fl) {
        const fh = Math.max(9, R * 0.62), fw = fh * fl.width / fl.height;
        const fx = x + R * 0.62 - fw / 2, fy = y + R * 0.56 - fh / 2;
        c.fillStyle = 'rgba(10,14,20,0.85)';
        c.beginPath(); c.roundRect ? c.roundRect(fx - 1.5, fy - 1.5, fw + 3, fh + 3, 3) : c.rect(fx - 1.5, fy - 1.5, fw + 3, fh + 3); c.fill();
        c.drawImage(fl, fx, fy, fw, fh);
      }
      if (mine && (u.moves > 0 || !u.attacked)) { // 아직 행동할 수 있는 부대 표시
        c.beginPath(); c.arc(x + R * 0.74, y - R * 0.74, Math.max(3, z * 0.13), 0, Math.PI * 2);
        c.fillStyle = u.moves > 0 ? '#7cc77a' : '#e8c65a'; c.fill();
        c.lineWidth = 1.5; c.strokeStyle = '#0f141b'; c.stroke();
      }
    }
    for (const [x, y, R, mor] of morQ) {
      const mi = this.imgs[mor === 'high' ? 'mor_up' : mor === 'low' ? 'mor_down' : 'mor_broken'];
      if (mi) { const ms = R * 1.3; c.drawImage(mi, x - R * 0.8 - ms / 2, y - R * 0.72 - ms / 2, ms, ms); }
    }
  }

  // 장군 얼굴 그림: 처음 쓸 때 한 번 불러 두고 다시 씀
  genFace(gn) {
    this.faceCache = this.faceCache || {};
    const key = gn.face;
    if (key in this.faceCache) return this.faceCache[key];
    this.faceCache[key] = null;
    const im = new Image();
    im.onload = () => { this.faceCache[key] = im; this.dirty = true; };
    im.src = Generals.face(gn);
    return null;
  }

  // 나라 국기(이모지)를 작은 그림으로 한 번만 그려 두고 다시 씀
  flagImg(n) {
    this.flagCache = this.flagCache || new Map();
    if (this.flagCache.has(n.id)) return this.flagCache.get(n.id);
    let img = null;
    const info = this.g.map.countries[n.id];
    const em = info && typeof flagEmoji === 'function' ? flagEmoji(info.a2) : '';
    if (em) {
      const cv = document.createElement('canvas'); cv.width = 72; cv.height = 54;
      const x = cv.getContext('2d');
      x.font = '60px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
      x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillText(em, 36, 30);
      // 이모지 국기가 안 그려지는 기기(글자만 나옴)면 국기를 빼고 나라 색 네모로
      const d = x.getImageData(0, 0, 72, 54).data; let colored = 0;
      for (let i = 0; i < d.length; i += 16) if (d[i + 3] > 0 && (Math.abs(d[i] - d[i + 1]) > 30 || Math.abs(d[i + 1] - d[i + 2]) > 30)) colored++;
      if (colored > 20) {
        // 투명한 가장자리 잘라내기
        let x0 = 72, y0 = 54, x1 = 0, y1 = 0;
        for (let yy = 0; yy < 54; yy++) for (let xx = 0; xx < 72; xx++) if (d[(yy * 72 + xx) * 4 + 3] > 20) { x0 = Math.min(x0, xx); y0 = Math.min(y0, yy); x1 = Math.max(x1, xx); y1 = Math.max(y1, yy); }
        const out = document.createElement('canvas'); out.width = x1 - x0 + 1; out.height = y1 - y0 + 1;
        out.getContext('2d').drawImage(cv, -x0, -y0);
        img = out;
      }
    }
    if (!img) {
      const cv = document.createElement('canvas'); cv.width = 24; cv.height = 16;
      const x = cv.getContext('2d'); x.fillStyle = n.color; x.fillRect(0, 0, 24, 16);
      img = cv;
    }
    this.flagCache.set(n.id, img);
    return img;
  }

  // ---------- 효과 ----------
  // 공항 기체가 도시에서 목표까지 날아가는 모습
  flyBy(img, from, to) {
    const [ax, ay] = this.cellScreen(from), [bx, by] = this.cellScreen(to);
    const dur = Math.min(1400, 500 + Math.hypot(bx - ax, by - ay) * 1.2);
    (this.flights = this.flights || []).push({ img, from, to, t0: performance.now(), dur });
    this.dirty = true;
    return dur;
  }
  drawFlights(c, t) {
    if (!this.flights || !this.flights.length) return;
    this.flights = this.flights.filter(f => t - f.t0 < f.dur + 250);
    for (const f of this.flights) {
      const im = this.imgs[f.img]; if (!im) continue;
      const k = Math.min(1, (t - f.t0) / f.dur);
      const [ax, ay] = this.cellScreen(f.from); let [bx, by] = this.cellScreen(f.to);
      if (Math.abs(bx - ax) > this.w) bx = ax + (bx > ax ? -1 : 1) * Math.abs(this.w - Math.abs(bx - ax)); // 지도 끝을 넘어가는 경우
      const x = ax + (bx - ax) * k, y = ay + (by - ay) * k - Math.sin(k * Math.PI) * 40;
      const sz = Math.max(72, this.zoom * 3.4), ang = Math.atan2(by - ay, bx - ax);
      c.save(); c.globalAlpha = k > 1 ? 0 : Math.min(1, (1 - k) * 4 + 0.2);
      c.translate(x, y); if (bx < ax) c.scale(-1, 1);
      c.rotate((bx < ax ? -1 : 1) * Math.max(-0.5, Math.min(0.5, bx < ax ? Math.PI - ang : ang)) * 0.5);
      c.drawImage(im, -sz / 2, -sz / 2, sz, sz); c.restore();
    }
    this.dirty = true;
  }
  boom(target, dmg, from, opts) {
    this.fx.push(Object.assign({ target, dmg, from, t0: performance.now() }, opts || {}));
  }
  drawFx(c, t) {
    const z = Math.max(this.zoom, 8);
    this.fx = this.fx.filter(f => t - f.t0 < 1100);
    for (const f of this.fx) {
      const k = (t - f.t0) / 1100;
      const [x, y] = this.cellScreen(f.target);
      if (!this.onScreen(x, y, 100)) continue;
      if (f.from >= 0 && k < 0.25) { // 탄도
        const [fx, fy] = this.cellScreen(f.from);
        if (Math.abs(fx - x) < this.w) {
          const q = k / 0.25;
          c.beginPath(); c.arc(fx + (x - fx) * q, fy + (y - fy) * q - Math.sin(q * Math.PI) * z * 0.8, Math.max(2, z * 0.1), 0, Math.PI * 2);
          c.fillStyle = '#ffe08a'; c.fill();
        }
      }
      if (k >= 0.2) {
        const q = (k - 0.2) / 0.8;
        const r = z * (0.3 + q * 0.9);
        c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2);
        c.fillStyle = `rgba(255,${Math.round(180 - q * 120)},60,${0.7 * (1 - q)})`; c.fill();
        c.beginPath(); c.arc(x, y, r * 0.55, 0, Math.PI * 2);
        c.fillStyle = `rgba(255,240,200,${0.8 * (1 - q)})`; c.fill();
        if (f.dmg) {
          c.font = `800 ${Math.round(Math.max(14, z * 0.6))}px sans-serif`; c.textAlign = 'center';
          c.lineWidth = 3; c.strokeStyle = 'rgba(0,0,0,.8)';
          const ty = y - z * 0.6 - q * z * 0.9;
          c.globalAlpha = 1 - q * 0.6;
          c.strokeText('-' + f.dmg, x, ty); c.fillStyle = f.mine ? '#ffd27a' : '#ff8a80'; c.fillText('-' + f.dmg, x, ty);
          c.globalAlpha = 1;
        }
      }
    }
  }
  animateMove(u, cells, done) {
    if (!cells || cells.length < 2) { done && done(); return; }
    this.anim = { unit: u, cells, t0: performance.now(), dur: Math.min(900, 140 * (cells.length - 1)), done };
    this.dirty = true;
  }

  // ---------- 조작 ----------
  bindInput() {
    const cv = this.cv;
    let drag = null, pinch = null, moved = false;
    const pts = this.pointers;
    cv.addEventListener('pointerdown', e => {
      cv.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 1) { drag = { x: e.clientX, y: e.clientY, cx: this.camX, cy: this.camY }; moved = false; }
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: this.zoom, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, cx: this.camX, cy: this.camY };
        moved = true;
      }
    });
    cv.addEventListener('pointermove', e => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size >= 2 && pinch) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        const nz = Math.max(this.minZoom(), Math.min(70, pinch.z * d / pinch.d));
        // 두 손가락 가운데 지점이 같은 지도 위치를 가리키도록
        const wx = (pinch.mx - this.w / 2) / pinch.z + pinch.cx, wy = (pinch.my - this.h / 2) / pinch.z + pinch.cy;
        this.zoom = nz;
        this.camX = wx - (mx - this.w / 2) / nz; this.camY = wy - (my - this.h / 2) / nz;
        this.clampCam(); this.dirty = true;
      } else if (drag) {
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (!moved && Math.hypot(dx, dy) > 8) moved = true;
        if (moved) { this.camX = drag.cx - dx / this.zoom; this.camY = drag.cy - dy / this.zoom; this.clampCam(); this.dirty = true; }
      }
    });
    const end = e => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      if (pts.size === 1) { const [a] = [...pts.values()]; drag = { x: a.x, y: a.y, cx: this.camX, cy: this.camY }; pinch = null; return; }
      if (pts.size === 0) {
        if (!moved && e.type === 'pointerup' && this.onTap) {
          const cell = this.screenToCell(e.clientX, e.clientY);
          if (cell >= 0) this.onTap(cell);
        }
        drag = null; pinch = null;
      }
    };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);
    cv.addEventListener('wheel', e => {
      e.preventDefault();
      const f = Math.exp(-e.deltaY * 0.0015);
      const wx = (e.clientX - this.w / 2) / this.zoom + this.camX, wy = (e.clientY - this.h / 2) / this.zoom + this.camY;
      this.zoom = Math.max(this.minZoom(), Math.min(70, this.zoom * f));
      this.camX = wx - (e.clientX - this.w / 2) / this.zoom; this.camY = wy - (e.clientY - this.h / 2) / this.zoom;
      this.clampCam(); this.dirty = true;
    }, { passive: false });
  }
}
