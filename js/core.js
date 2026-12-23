// 게임 규칙(Unity 프로젝트 Scripts/Runtime/Core 를 자바스크립트로 옮긴 체험판용 판).
// 화면과 상관없는 부분만 있습니다. 칸은 줄*가로+열 하나의 숫자(index)로 다룹니다.
'use strict';

const RES = ['money', 'tech', 'oil', 'food'];
const RES_KO = { money: '자금', tech: '기술', oil: '석유', food: '식량' };
const BUILDINGS = ['city_level', 'factory', 'hospital', 'lab', 'ration_depot', 'airfield'];
const START_RES = { money: 1000, tech: 100, oil: 300, food: 500 };
const CITY_REGEN_PERCENT = 10;
const PORT_REPAIR_PERCENT = 10;
const AMPHIBIOUS_SCALE = 0.5;
const NAVAL_VS_TRANSPORT = 1.5;
const TRUCE_TURNS = 10;
const MAX_ALLIANCES = 20;
const SEA = 0, LAND = 1, UNUSED = 2;

// ---------- 한국어 조사 ----------
const Ko = {
  hasBatchim(word) {
    if (!word) return false;
    const ch = word.charCodeAt(word.length - 1);
    if (ch < 0xac00 || ch > 0xd7a3) return /[013678lmnr]$/i.test(word);
    return (ch - 0xac00) % 28 !== 0;
  },
  eulReul: w => w + (Ko.hasBatchim(w) ? '을' : '를'),
  iGa: w => w + (Ko.hasBatchim(w) ? '이' : '가'),
  eunNeun: w => w + (Ko.hasBatchim(w) ? '은' : '는'),
  waGwa: w => w + (Ko.hasBatchim(w) ? '과' : '와'),
};

function unRle(arr, n) {
  const out = new Int16Array(n);
  let p = 0;
  for (let i = 0; i < arr.length; i += 2) {
    out.fill(arr[i], p, p + arr[i + 1]);
    p += arr[i + 1];
  }
  return out;
}

// ---------- 지도 ----------
// 공항: 낙하산병(도시의 지상 병종을 2배 비용으로 먼 칸에 투하), 폭격기(먼 칸 폭격). 둘 다 한 번 쓰면 끝(일회용)
const AIR = {
  para: { ko: '낙하산병', plane: '수송기', img: 'air_transport', tier: 1, research: { money: 300, tech: 80 }, range: lv => 3 + 2 * lv },
  heli: { ko: '폭격헬기', img: 'air_heli', tier: 2, research: { money: 400, tech: 120 }, cost: { money: 180, oil: 60 }, range: lv => 3 + lv, atk: lv => 70 + 15 * lv },
  fighter: { ko: '전투기', img: 'air_fighter', tier: 3, research: { money: 600, tech: 200 }, cost: { money: 280, oil: 90, tech: 10 }, range: lv => 5 + 2 * lv, atk: lv => 80 + 20 * lv },
  b2: { ko: 'B-2 폭격기', img: 'air_b2', tier: 5, research: { money: 1200, tech: 400 }, cost: { money: 600, oil: 200, tech: 40 }, range: lv => 20, atk: lv => 220, splash: 40 },
};
const AIR_STRIKE = ['heli', 'fighter', 'b2'];
// 사기: 공격·방어 배율, 격파 시 사기 증가 확률과 지속 턴
const MORALE_MULT = { high: 1.15, low: 0.85, broken: 0.7 };
const MORALE_UP_CHANCE = 0.35, MORALE_UP_TURNS = 3;
const EVEN_OFF = [[1, 0], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1]];
const ODD_OFF = [[1, 0], [1, -1], [0, -1], [-1, 0], [0, 1], [1, 1]];

class WorldMap {
  constructor(d) {
    this.W = d.w; this.H = d.h;
    const n = this.W * this.H;
    this.terrain = new Uint8Array(n);
    for (let i = 0; i < n; i++) this.terrain[i] = d.terrain.charCodeAt(i) - 48;
    this.mountain = new Uint8Array(n);
    for (let i = 0; i < n; i++) this.mountain[i] = d.mountain.charCodeAt(i) === 49 ? 1 : 0;
    this.country = unRle(d.country, n);
    this.zone = unRle(d.zone, n);
    this.countries = d.countries;
    this.cities = d.cities.map(c => ({ id: c.id, ko: c.ko, code: c.code, capital: c.cap, level: c.lv, cell: this.idx(c.cell[0], c.cell[1]), island: c.isl }));
    this.cityAt = new Map();
    for (const c of this.cities) this.cityAt.set(c.cell, c);
    this.cityById = [];
    for (const c of this.cities) this.cityById[c.id] = c;
    this.nbInit();
  }
  nbInit() {
    // 이웃 표를 미리 만들어 둡니다(방향 순서: 동, 북동, 북서, 서, 남서, 남동; 없으면 -1).
    const n = this.W * this.H;
    this.nb = new Int32Array(n * 6);
    for (let r = 0; r < this.H; r++) for (let c = 0; c < this.W; c++) {
      const off = (r & 1) ? ODD_OFF : EVEN_OFF;
      for (let d = 0; d < 6; d++) {
        const rr = r + off[d][1];
        this.nb[(r * this.W + c) * 6 + d] = rr < 0 || rr >= this.H ? -1 : rr * this.W + ((c + off[d][0] + this.W) % this.W);
      }
    }
  }
  // 육지끼리 이어진 덩어리(대륙·섬) 번호. 바다·쓰지 않는 칸은 -1.
  continents() {
    if (this._cont) return this._cont;
    const n = this.terrain.length, cont = new Int32Array(n).fill(-1);
    let id = 0;
    for (let i = 0; i < n; i++) {
      if (this.terrain[i] !== LAND || cont[i] >= 0) continue;
      const stack = [i]; cont[i] = id;
      while (stack.length) {
        const c = stack.pop();
        for (let d = 0; d < 6; d++) { const j = this.nb[c * 6 + d]; if (j >= 0 && this.terrain[j] === LAND && cont[j] < 0) { cont[j] = id; stack.push(j); } }
      }
      id++;
    }
    return (this._cont = cont);
  }
  idx(col, row) { return row * this.W + ((col % this.W) + this.W) % this.W; }
  col(i) { return i % this.W; }
  row(i) { return (i / this.W) | 0; }
  isLand(i) { return this.terrain[i] === LAND; }
  isSea(i) { return this.terrain[i] === SEA; }
  isPassable(i) { return this.terrain[i] !== UNUSED; }
  neighbor(i, d) { return this.nb[i * 6 + d]; }
  neighbors(i) {
    const out = [];
    for (let d = 0; d < 6; d++) { const n = this.nb[i * 6 + d]; if (n >= 0) out.push(n); }
    return out;
  }
  axial(i) { const c = this.col(i), r = this.row(i); return [c - (r - (r & 1)) / 2, r]; }
  distance(a, b) {
    const [aq, ar] = this.axial(a);
    const br = this.row(b), bc = this.col(b);
    let best = 1e9;
    for (const shift of [0, this.W, -this.W]) {
      const bq = bc + shift - (br - (br & 1)) / 2;
      const dq = aq - bq, dr = ar - br;
      best = Math.min(best, (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2);
    }
    return best;
  }
  getCity(i) { return this.cityAt.get(i) || null; }
  countryInfo(id) { return id >= 0 ? this.countries[id] : null; }
}

// ---------- 규칙 ----------
class Rules {
  constructor(d, map) {
    this.unitTypes = d.units.units.map(u => ({
      id: u.id, ko: u.name_ko, cat: u.category, hp: u.hp, atk: u.attack, def: u.defense, moves: u.moves,
      range: Math.max(1, u.range || 1), tier: u.factory_tier || 0, portTier: u.port_tier || 0,
      cost: u.cost || {}, research: u.research || null,
      naval: u.category === 'ship', img: 'unit_' + u.id, splash: u.splash_percent || 0,
    }));
    this.unitById = {};
    for (const t of this.unitTypes) this.unitById[t.id] = t;
    // 보병·전차·포·함정 각각의 마지막 단계 부대는 부대 수를 2배로 셈
    const topTier = {};
    for (const t of this.unitTypes) topTier[t.cat] = Math.max(topTier[t.cat] || 0, t.naval ? t.portTier : t.tier);
    for (const t of this.unitTypes) t.top = (t.naval ? t.portTier : t.tier) === topTier[t.cat];
    this.startUnits = d.units.start_units.map(id => this.unitById[id]);
    this.buildings = d.buildings.buildings;
    this.capitalBase = d.economy.capital_base;
    this.bonusCities = [];
    const byName = new Map(map.cities.map(c => [c.code + '/' + c.ko, c]));
    for (const b of d.economy.bonus_cities) {
      const c = byName.get(b.country + '/' + b.city);
      if (c) this.bonusCities.push({ city: c, amt: b, reason: b.reason });
    }
    this.ports = d.ports.ports.map(p => ({ id: p.id, ko: p.name_ko, code: p.country, level: p.level, cell: map.idx(p.cell[0], p.cell[1]), facing: p.facing }));
    this.portMax = d.ports.max_level;
    this.portUpgrade = d.ports.upgrade_cost;
    this.transportMoves = d.ports.transport_moves || 5;
    this.startForces = d.start_forces;
  }
  bCost(type, targetLevel, res) {
    const arr = this.buildings[type].cost[res];
    return arr && targetLevel >= 1 ? arr[targetLevel - 1] || 0 : 0;
  }
  bEffect(type, name, level) {
    const arr = this.buildings[type].effects[name];
    return arr ? arr[Math.max(0, Math.min(arr.length - 1, level))] : 0;
  }
  portCost(targetLevel, res) {
    const arr = this.portUpgrade[res];
    return arr && targetLevel >= 2 ? arr[targetLevel - 2] || 0 : 0;
  }
}

// ---------- 게임 상태 ----------
class Game {
  constructor(data, playerCode, seed) {
    this.map = new WorldMap(data);
    this.rules = new Rules(data, this.map);
    this.turn = 1;
    this.seed = seed || (Date.now() & 0x7fffffff);
    this.events = [];
    this.nations = this.map.countries.map(info => ({
      id: info.id, code: info.code, ko: info.ko, color: info.color,
      res: { ...START_RES }, inc: { money: 0, tech: 0, oil: 0, food: 0 },
      capital: null, elim: false, researched: new Set(), cityCount: 0,
    }));
    this.byCode = {};
    for (const n of this.nations) this.byCode[n.code] = n;
    this.cityState = this.map.cities.map(c => {
      const lv = { city_level: Math.max(1, c.level) };
      for (const b of BUILDINGS) if (!(b in lv)) lv[b] = 0;
      const max = this.rules.bEffect('city_level', 'city_hp', lv.city_level);
      return { lv, hp: max, maxHp: max, lastAtk: -1, lastProd: -1, lastAir: -1 };
    });
    this.cityOwner = new Int16Array(this.map.cities.length).fill(-1);
    for (const c of this.map.cities) {
      const n = this.byCode[c.code];
      if (!n) continue;
      this.cityOwner[c.id] = n.id;
      n.cityCount++;
      if (c.capital && !n.capital) n.capital = c;
    }
    this.portAt = new Map();
    this.portLevel = {};
    this.portProduced = {};
    for (const p of this.rules.ports) {
      this.portAt.set(p.cell, p);
      const city = this.map.getCity(p.cell); // 도시에 붙은 항구는 도시 레벨을 넘지 않음
      this.portLevel[p.id] = city ? Math.min(p.level, this.cityState[city.id].lv.city_level) : p.level;
    }
    this.units = [];
    this.unitAt = new Map();
    this.nextUnitId = 1;
    this.player = this.byCode[playerCode];
    this.dip = new Diplomacy(this);
    this.recalcIncome();
  }

  rand() { // 재현 가능한 난수(저장·불러오기 뒤에도 이어짐)
    let t = (this.seed = (this.seed + 0x6d2b79f5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  roll100() { return Math.floor(this.rand() * 100); }

  log(kind, text, extra) { this.events.push(Object.assign({ kind, text, turn: this.turn }, extra || {})); }

  dateLabel(turn = this.turn) {
    const idx = turn - 1;
    return `${2030 + Math.floor(idx / 4)}년 ${['봄', '여름', '가을', '겨울'][idx % 4]}`;
  }

  nation(id) { return id >= 0 ? this.nations[id] : null; }
  cityOwnerOf(city) { return this.nation(this.cityOwner[city.id]); }
  cs(city) { return this.cityState[city.id]; }
  portOwner(p) { return this.nation(this.map.country[p.cell]); }
  getPortAt(i) { return this.portAt.get(i) || null; }
  unitAtCell(i) { return this.unitAt.get(i) || null; }
  maxMoves(u) { return u.embarked ? this.rules.transportMoves : u.type.moves + this.genMove(u); }
  // ----- 장군 -----
  // gen: { roster: {나라 id: [장군 id]}, ups: {장군 id: 업그레이드}, hurt: {장군 id: 돌아오는 턴} }
  initGenerals(owned, battlePair) {
    if (typeof Generals === 'undefined' || !Generals.list) { this.gen = null; return; }
    this.gen = { roster: {}, ups: {}, hurt: {} };
    for (const [id, up] of Object.entries(owned || {})) this.gen.ups[id] = up;
    const sum = id => Generals.stats(Generals.get(id), this.gen.ups).reduce((a, b) => a + b, 0);
    if (battlePair) { // 캠페인 전투: 그 전투의 장군 한 명씩
      this.gen.roster[this.player.id] = [battlePair[0]];
      this.gen.roster[this.battle.enemy.id] = [battlePair[1]];
    } else {
      // 우리: 보유 장군 전부 + 나라 장군. 우리가 데려온 다른 나라 장군은 그 나라에서 빠짐
      const mine = Object.keys(owned || {}).filter(id => Generals.get(id)).sort((a, b) => sum(b) - sum(a));
      const pr = [...new Set([...mine, ...Generals.ofCountry(this.player.code).map(x => x.id)])], taken = new Set(pr);
      for (const n of this.nations) this.gen.roster[n.id] = n === this.player ? pr : Generals.ofCountry(n.code).map(x => x.id).filter(id => !taken.has(id));
    }
    for (const n of this.nations) if (n !== this.player) this.autoAssignGenerals(n);
    if (!battlePair) this.autoAssignNative(owned); // 우리 나라 장군은 처음부터 배치, 보유 장군은 직접 배치
  }
  autoAssignNative(owned) {
    const own = new Set(Object.keys(owned || {}));
    this.autoAssignGenerals(this.player, Generals.ofCountry(this.player.code).map(x => x.id).filter(id => !own.has(id)));
  }
  // 이어 하기: 그 뒤에 얻은 보유 장군·업그레이드를 우리 군에 합침
  syncOwnedGenerals(owned) {
    if (!this.gen || typeof Generals === 'undefined') return;
    const pr = this.gen.roster[this.player.id] = this.gen.roster[this.player.id] || [];
    for (const [id, up] of Object.entries(owned || {})) {
      if (!Generals.get(id)) continue;
      const cur = this.gen.ups[id]; this.gen.ups[id] = cur ? up.map((x, i) => Math.max(x, cur[i] || 0)) : up;
      if (pr.includes(id) || this.genDead(id)) continue;
      const u = this.genUnit(id); if (u && u.owner !== this.player) continue;
      for (const n of this.nations) if (n !== this.player && this.gen.roster[n.id]) this.gen.roster[n.id] = this.gen.roster[n.id].filter(x => x !== id);
      pr.push(id);
    }
    this.autoAssignNative(owned);
  }
  genStatsOf(id) { const gn = typeof Generals !== 'undefined' && Generals.get(id); return gn ? Generals.stats(gn, this.gen && this.gen.ups) : null; }
  genCat(u) { return GEN_CAT_OF_UNIT[u.type.cat] ?? 0; }
  genMult(u) { if (!u.gen || !this.gen) return 1; const st = this.genStatsOf(u.gen); return st ? 1 + genBonus(st[this.genCat(u)]) : 1; }
  genMove(u) { if (!u.gen || !this.gen) return 0; const st = this.genStatsOf(u.gen); if (!st) return 0; return genMoveBonus(st[4]); }
  // 장군 체력 보너스: 계급에 따라(소위 +2% ~ 원수 +20%), 그 병종 다이아 별이면 +50% 더(늘어난 만큼 체력도 채움)
  genHpBonus(id, cat) {
    const gn = typeof Generals !== 'undefined' && Generals.get(id); if (!gn || !this.gen) return 0;
    const st = this.genStatsOf(id);
    return genRankHp(Generals.rankIdx(gn, this.gen.ups)) + (st && cat != null && st[cat] >= GEN_DIAMOND ? GEN_DIAMOND_HP : 0);
  }
  genHpMul(u) { return u.gen && this.gen ? 1 + this.genHpBonus(u.gen, this.genCat(u)) : 1; }
  applyGenHp(u, keepHp) {
    const m = this.genHpMul(u); if ((u.hpMul || 1) === m) return;
    const oldMax = u.maxHp; u.hpMul = m; u.maxHp = Math.round(u.type.hp * u.n * m);
    u.hp = keepHp ? Math.min(u.hp, u.maxHp) : Math.max(1, Math.min(u.maxHp, u.hp + (u.maxHp - oldMax)));
  }
  genUnit(id) { return this.units.find(u => u.gen === id && !u.dead); }
  genDead(id) { return !!this.gen && (this.gen.hurt[id] || 0) >= GEN_DEAD; }
  genFree(n) { // 배치할 수 있는 장군(전사하지 않았고 아직 어느 부대에도 없음)
    if (!this.gen) return [];
    return (this.gen.roster[n.id] || []).filter(id => !this.genUnit(id) && !this.genDead(id));
  }
  // 한 번 배치하면 바꿀 수 없음. 부대가 전멸하면 장군도 전사
  assignGeneral(u, id) {
    if (!this.gen || !(this.gen.roster[u.owner.id] || []).includes(id)) return '우리 장군이 아닙니다.';
    if (this.genDead(id)) return '전사한 장군입니다.';
    if (this.genUnit(id)) return '이미 다른 부대를 지휘하고 있어 바꿀 수 없습니다.';
    if (u.gen) return '이 부대에는 이미 장군이 있습니다.';
    const before = this.maxMoves(u);
    u.gen = id; this.applyGenHp(u);
    u.moves = Math.max(0, u.moves + this.maxMoves(u) - before);
    return null;
  }
  // 남은 장군을 그 부대 종류의 별이 높은 순으로, 센 부대에 붙임
  autoAssignGenerals(n, only) {
    if (!this.gen) return;
    // 장군마다 별이 가장 많은 병종을 골라 그 병종의 가장 센 부대에 붙임(그 병종 부대가 없으면 다음 병종)
    const ids = this.genFree(n).filter(id => (!only || only.includes(id)) && this.genStatsOf(id));
    const top = id => Math.max(...this.genStatsOf(id).slice(0, 4));
    ids.sort((x, y) => top(y) - top(x));
    for (const id of ids) {
      const st = this.genStatsOf(id);
      const cats = [0, 1, 2, 3].sort((x, y) => st[y] - st[x]);
      let best = null;
      for (const c of cats) {
        let bs = -1;
        for (const u of this.units) if (u.owner === n && !u.gen && !u.dead && this.genCat(u) === c) { const sc = u.maxHp * u.atk; if (sc > bs) { bs = sc; best = u; } }
        if (best) break;
      }
      if (best) { best.gen = id; this.applyGenHp(best); }
    }
  }

  cityMaxHp(level) { return this.rules.bEffect('city_level', 'city_hp', level); }
  isEnemy(a, b) { return a && b && a !== b && this.dip.fighting(a, b); }
  power(n) { const c = n.capital ? this.cs(n.capital) : null; return c ? Math.max(1, Math.min(5, c.lv.city_level)) : 1; }

  canAfford(n, cost) { return RES.every(r => (cost[r] || 0) <= n.res[r]); }
  pay(n, cost) { for (const r of RES) n.res[r] -= cost[r] || 0; }
  lackMsg(n, cost) {
    for (const r of RES) if ((cost[r] || 0) > n.res[r]) return `${RES_KO[r]}${r === 'oil' ? '가' : '이'} 부족합니다.`;
    return '';
  }

  // ----- 수입 -----
  recalcIncome() {
    for (const n of this.nations) {
      const inc = { money: 0, tech: 0, oil: 0, food: 0 };
      const cap = n.capital;
      if (cap && this.cityOwner[cap.id] === n.id) {
        const lv = Math.max(1, Math.min(5, this.cs(cap).lv.city_level));
        for (const r of RES) inc[r] += this.rules.capitalBase[r][lv - 1];
      }
      n.inc = inc;
    }
    for (const b of this.rules.bonusCities) {
      const n = this.cityOwnerOf(b.city);
      if (n) for (const r of RES) n.inc[r] += b.amt[r] || 0;
    }
    for (const c of this.map.cities) {
      const n = this.cityOwnerOf(c);
      if (!n) continue;
      const s = this.cs(c);
      n.inc.money += cityMoney(s.lv.city_level);
      n.inc.tech += this.rules.bEffect('lab', 'tech_per_turn', s.lv.lab);
      n.inc.food += this.rules.bEffect('ration_depot', 'food_per_turn', s.lv.ration_depot);
    }
    // 정복 모드 난이도: 다른 나라 수입 배율
    const k = this.mode === 'conquest' && this.cdiff != null && typeof CONQ_DIFFS !== 'undefined' ? CONQ_DIFFS[this.cdiff].aiInc : 1;
    if (k !== 1) for (const n of this.nations) if (n !== this.player) for (const r of RES) n.inc[r] = Math.round(n.inc[r] * k);
  }

  incomeBreakdown(n) {
    const rows = [];
    const cap = n.capital;
    if (cap && this.cityOwner[cap.id] === n.id) {
      const lv = Math.max(1, Math.min(5, this.cs(cap).lv.city_level));
      const amt = {}; for (const r of RES) amt[r] = this.rules.capitalBase[r][lv - 1];
      rows.push({ label: `수도 ${cap.ko} (Lv.${lv})`, amt });
    } else rows.push({ label: '수도를 잃어 기본 수입 없음', amt: {} });
    for (const b of this.rules.bonusCities)
      if (this.cityOwner[b.city.id] === n.id) rows.push({ label: `${b.city.ko} · ${b.reason}`, amt: b.amt });
    let tech = 0, food = 0, money = 0, cnt = 0;
    for (const c of this.map.cities) if (this.cityOwner[c.id] === n.id) {
      money += cityMoney(this.cs(c).lv.city_level); cnt++;
      tech += this.rules.bEffect('lab', 'tech_per_turn', this.cs(c).lv.lab);
      food += this.rules.bEffect('ration_depot', 'food_per_turn', this.cs(c).lv.ration_depot);
    }
    if (money) rows.push({ label: `도시 ${cnt}곳 세금`, amt: { money } });
    if (tech || food) rows.push({ label: '연구소·배급소', amt: { tech, food } });
    return rows;
  }

  // ----- 건물 -----
  canUpgrade(n, city, type) {
    const s = this.cs(city);
    const def = this.rules.buildings[type];
    if (this.cityOwner[city.id] !== n.id) return '우리 도시가 아닙니다.';
    const target = s.lv[type] + 1;
    if (target > def.max_level) return '최대 레벨입니다.';
    if (type !== 'city_level' && target > s.lv.city_level) return `도시 레벨(${s.lv.city_level})보다 높게 올릴 수 없습니다.`;
    const cost = this.upgradeCost(type, target);
    return this.lackMsg(n, cost) || null;
  }
  upgradeCost(type, target) { const c = {}; for (const r of RES) c[r] = this.rules.bCost(type, target, r); return c; }
  tryUpgrade(n, city, type) {
    const why = this.canUpgrade(n, city, type);
    if (why) return why;
    const s = this.cs(city);
    const target = s.lv[type] + 1;
    this.pay(n, this.upgradeCost(type, target));
    s.lv[type] = target;
    if (type === 'city_level') {
      const nm = this.cityMaxHp(target);
      s.hp += nm - s.maxHp; s.maxHp = nm;
    }
    this.recalcIncome();
    return null;
  }

  // ----- 부대 -----
  spawnUnit(type, owner, cell, embarked = false) { // embarked: 땅 부대를 배에 태운 채로 바다에 놓음
    if (type.naval ? !this.map.isSea(cell) : embarked ? !this.map.isSea(cell) : !this.map.isLand(cell)) return null;
    if (this.unitAt.has(cell)) return null;
    const u = { id: this.nextUnitId++, type, owner, cell, hp: type.hp, moves: type.moves, attacked: false, embarked: !!embarked && !type.naval };
    setStack(u, 1);
    this.units.push(u);
    this.unitAt.set(cell, u);
    return u;
  }
  removeUnit(u) {
    if (u.gen && this.gen) { // 부대가 전멸하면 장군도 전사
      this.gen.hurt[u.gen] = GEN_DEAD;
      const gn = typeof Generals !== 'undefined' && Generals.get(u.gen);
      if (gn) this.log('gen', `${u.owner.ko}의 ${gn.name} 장군이 전사했습니다.`, { a: u.owner.id });
      if (gn && u.owner === this.player) this.genFell = gn;
      u.gen = null;
    }
    const i = this.units.indexOf(u);
    if (i >= 0) this.units.splice(i, 1);
    if (this.unitAt.get(u.cell) === u) this.unitAt.delete(u.cell);
    u.dead = true;
  }

  startSlots(n) {
    const list = [];
    for (const c of this.map.cities) if (this.cityOwner[c.id] === n.id) list.push({ cell: c.cell, prio: c.capital ? 1000 : c.level * 2 + 1, id: c.id });
    for (const p of this.rules.ports) if (this.portOwner(p) === n) list.push({ cell: p.cell, prio: this.portLevel[p.id] * 2, id: 100000 + p.id });
    list.sort((a, b) => a.prio !== b.prio ? b.prio - a.prio : a.id - b.id);
    const seen = new Set(), out = [];
    for (const s of list) if (this.map.isLand(s.cell) && !seen.has(s.cell)) { seen.add(s.cell); out.push(s.cell); }
    return out;
  }
  // 현실 반영 시작: 나라의 경제(GDP 순위)·군사력(군사 순위)에 맞춰 도시 시설 레벨과 처음 군대를 정함
  startProfile(n) {
    const f = this.rules.startForces[n.code] || {};
    const rk = r => Math.max(0, Math.min(1, 1 - ((r || 120) - 1) / 70));
    return { s: f.score != null ? f.score : 0.2, eco: rk(f.gdp_rank), mil: rk(f.military_rank), units: f.units || 1 };
  }
  applyRealStart() {
    const lvOf = (L, x) => Math.max(0, Math.min(L, Math.round(L * x)));
    for (const c of this.map.cities) {
      const n = this.cityOwnerOf(c); if (!n) continue;
      const { s, eco, mil } = this.startProfile(n), st = this.cs(c), L = st.lv.city_level, cap = c.capital ? 0.15 : 0;
      st.lv.factory = Math.max(st.lv.factory || 0, lvOf(L, 0.2 + 0.4 * s + 0.4 * mil + cap));
      st.lv.lab = Math.max(st.lv.lab || 0, lvOf(L, 0.1 + 0.8 * eco + cap));
      st.lv.hospital = Math.max(st.lv.hospital || 0, lvOf(L, 0.1 + 0.7 * eco + cap));
      st.lv.ration_depot = Math.max(st.lv.ration_depot || 0, lvOf(L, 0.25 + 0.5 * s + cap));
      st.lv.airfield = Math.max(st.lv.airfield || 0, lvOf(L, 0.85 * mil + cap - 0.1));
    }
    this.recalcIncome();
  }
  placeStartUnits() {
    const su = this.rules.startUnits, T = this.rules.unitTypes;
    const best = (cat, tier) => T.filter(t => t.cat === cat && !t.naval && t.tier <= tier).sort((a, b) => b.tier - a.tier)[0];
    // 정복 어려움·지옥: 다른 나라 처음 부대는 중첩 +1(부대 한도와 상관없이)
    const D = this.mode === 'conquest' && typeof CONQ_DIFFS !== 'undefined' && CONQ_DIFFS[this.cdiff ?? 1];
    const up = n => (D && D.stackUp && n !== this.player ? D.stackUp : 0);
    for (const n of this.nations) {
      const slots = this.startSlots(n);
      const { s, mil, units: want } = this.startProfile(n);
      const strong = this.rules.startForces[n.code] ? Math.max(s, mil) : 0;
      // 강대국일수록 높은 단계 부대와 중첩(x2~x3) 부대로 시작
      const tmax = Math.max(1, Math.min(4, Math.round(strong * 4.4 - 0.4)));
      const mix = strong >= 0.45 ? [best('infantry', tmax), best('armor', tmax), best('infantry', tmax - 1), best('artillery', tmax - 1), best('armor', tmax - 1)] : null;
      const stackFor = i => strong >= 0.85 ? (i < want / 3 ? 3 : 2) : strong >= 0.7 ? (i < want / 2 ? 2 : 1) + (i < want / 6 ? 1 : 0) : strong >= 0.55 ? (i < want / 3 ? 2 : 1) : 1;
      let placed = 0;
      for (const cell of slots) {
        if (placed >= want) break;
        if (this.unitAt.has(cell)) continue;
        const t = (mix && mix[placed % mix.length]) || su[placed % su.length];
        const u = this.spawnUnit(t, n, cell);
        if (!u) continue;
        placed++;
        let k = stackFor(placed - 1);
        while (k > 1 && this.unitUsed(n) - unitSlots(t, 1) + unitSlots(t, k) > this.unitCap(n)) k--;
        if (k + up(n) > 1) setStack(u, k + up(n));
      }
      // 해군 강국은 함정도 가지고 시작
      const navy = strong >= 0.6 ? Math.round((strong - 0.5) * 10) : 0;
      if (!navy) continue;
      const ports = this.rules.ports.filter(p => this.portOwner(p) === n).sort((a, b) => this.portLevel[b.id] - this.portLevel[a.id]);
      for (let i = 0; i < navy && ports.length; i++) {
        const p = ports[i % ports.length], pl = this.portLevel[p.id];
        const t = T.filter(x => x.naval && x.portTier <= Math.min(pl, tmax)).sort((a, b) => b.portTier - a.portTier)[0];
        const cell = this.portLaunchCell(p);
        if (!t || cell < 0 || this.unitUsed(n) + unitSlots(t, 1) > this.unitCap(n)) continue;
        for (const x of T) if (x.naval && x.portTier <= t.portTier) n.researched.add(x.id);
        const u = this.spawnUnit(t, n, cell);
        if (u) { const k = (strong >= 0.85 && this.unitUsed(n) + unitSlots(t, 1) <= this.unitCap(n) ? 2 : 1) + up(n); if (k > 1) setStack(u, k); }
      }
    }
  }

  // ----- 이동 -----
  canEnterTerritory(n, cell) {
    const owner = this.map.country[cell];
    if (owner < 0 || owner === n.id) return true;
    if (this.region) return true; // 전투 지도에서는 중립 땅도 지나갈 수 있음(도시는 막힘)
    const o = this.nations[owner];
    // 동맹국 땅은 전쟁 중이 아니어도 지나갈 수 있음(동맹이 깨지면 서서히 빠져나감)
    // 휴전 중인 나라 땅에는 못 들어감(휴전하면 서서히 빠져나감)
    return this.dip.fighting(n, o) || this.dip.friendly(n, o);
  }
  isAlliedCity(n, cell) {
    const city = this.map.getCity(cell);
    if (!city) return false;
    const owner = this.cityOwnerOf(city);
    return !!owner && owner !== n && this.dip.friendly(n, owner);
  }
  isBlockingCity(n, cell) {
    const city = this.map.getCity(cell);
    if (!city) return false;
    const owner = this.cityOwnerOf(city);
    if (!owner || owner === n) return false;
    if (this.dip.friendly(n, owner)) return true; // 동맹국 땅은 지나갈 수 있어도 도시 칸에는 못 들어감
    return this.cs(city).hp > 0;
  }
  enterCost(u, from, cell) {
    const m = this.map;
    if (cell < 0 || !m.isPassable(cell)) return -1;
    if (this.region && !this.region[cell]) return -1;
    const other = this.unitAt.get(cell);
    if (other && other.owner !== u.owner && !this.dip.friendly(other.owner, u.owner)) return -1; // 우리·동맹 부대는 지나갈 수 있음(멈추지는 못함)
    const fromSea = m.isSea(from), toSea = m.isSea(cell);
    if (u.type.naval) return toSea ? 1 : -1;
    if (toSea) {
      if (fromSea) return 1;
      // 우리 항구나 동맹국 항구에서 배를 탈 수 있습니다.
      const port = this.getPortAt(from);
      if (!port) return -1;
      const po = this.portOwner(port);
      return po && (po === u.owner || this.dip.friendly(po, u.owner)) ? 1 : -1;
    }
    if (!this.canEnterTerritory(u.owner, cell)) return -1;
    if (this.isAlliedCity(u.owner, cell)) return fromSea ? -1 : 1; // 동맹 도시는 이동력 1로 지나가기만 함(멈출 수 없음)
    if (this.isBlockingCity(u.owner, cell)) return -1;
    if (fromSea) return 1;
    return m.mountain[cell] ? 2 : 1;
  }
  inEnemyZone(u, cell) {
    for (const n of this.map.neighbors(cell)) {
      const o = this.unitAt.get(n);
      if (o && this.isEnemy(u.owner, o.owner)) return true;
    }
    return false;
  }
  search(u) {
    const cost = new Map([[u.cell, 0]]);
    const prev = new Map();
    const budget = u.moves;
    if (budget <= 0) return { cost, prev };
    const open = [u.cell];
    while (open.length) {
      let best = 0;
      for (let i = 1; i < open.length; i++) if (cost.get(open[i]) < cost.get(open[best])) best = i;
      const cur = open[best];
      open.splice(best, 1);
      const cc = cost.get(cur);
      if (cur !== u.cell && this.inEnemyZone(u, cur)) continue;
      if (cur !== u.cell && this.map.isSea(prev.get(cur)) !== this.map.isSea(cur)) continue;
      for (let d = 0; d < 6; d++) {
        const next = this.map.neighbor(cur, d);
        const step = this.enterCost(u, cur, next);
        if (step < 0) continue;
        const nc = cc + step;
        if (nc > budget) continue;
        if (cost.has(next) && cost.get(next) <= nc) continue;
        if (!cost.has(next)) open.push(next);
        cost.set(next, nc);
        prev.set(next, cur);
      }
    }
    return { cost, prev };
  }
  reachable(u) {
    const { cost, prev } = this.search(u);
    const out = new Map();
    for (const [c, v] of cost) if (c !== u.cell && !this.unitAt.has(c) && !this.isAlliedCity(u.owner, c)) out.set(c, v);
    return { cells: out, prev };
  }
  pathTo(u, dest, prev) {
    const path = [];
    for (let c = dest; c !== u.cell; c = prev.get(c)) { path.push(c); if (path.length > 64) return null; }
    return path.reverse();
  }
  tryMove(u, dest) {
    if (u.moves <= 0) return { ok: false, msg: '이번 턴 이동력을 다 썼습니다.' };
    const { cells, prev } = this.reachable(u);
    if (!cells.has(dest)) return { ok: false, msg: '갈 수 없는 칸입니다.' };
    const path = this.pathTo(u, dest, prev);
    const from = u.cell;
    this.unitAt.delete(u.cell);
    u.cell = dest;
    this.unitAt.set(dest, u);
    const atSea = this.map.isSea(dest);
    if (!u.type.naval && atSea !== u.embarked) u.embarked = atSea;
    u.moves = 0; // 한 턴에 한 번만 이동
    const captured = this.tryCaptureAt(u, dest);
    return { ok: true, path, from, captured };
  }

  // ----- 전투 -----
  rangeOf(u) { return u.embarked ? 1 : u.type.range; }
  cellsWithin(center, radius) {
    const seen = new Set([center]); let frontier = [center]; const out = [];
    for (let d = 0; d < radius; d++) {
      const next = [];
      for (const c of frontier) for (const n of this.map.neighbors(c)) if (!seen.has(n)) { seen.add(n); next.push(n); out.push(n); }
      frontier = next;
    }
    return out;
  }
  canAttack(u, target) {
    if (u.attacked) return '이번 턴에 이미 공격했습니다.';
    const dist = this.map.distance(u.cell, target);
    const range = this.rangeOf(u);
    if (dist < 1 || dist > range) return range > 1 ? `${range}칸 안만 공격할 수 있습니다.` : '옆 칸만 공격할 수 있습니다.';
    if (this.region && !this.region[target]) return '전투 지역 밖입니다.';
    const e = this.unitAt.get(target);
    if (e) return this.isEnemy(u.owner, e.owner) ? null : this.dip.atWar(u.owner, e.owner) ? '휴전 중입니다.' : '전쟁 중인 나라가 아닙니다.';
    const city = this.map.getCity(target);
    if (!city) return '공격할 대상이 없습니다.';
    if (!this.isEnemy(u.owner, this.cityOwnerOf(city))) return '전쟁 중인 나라의 도시가 아닙니다.';
    if (this.cs(city).hp <= 0) return '이미 체력이 0입니다. 들어가서 점령하세요.';
    return null;
  }
  attackTargets(u) {
    if (u.attacked) return [];
    return this.cellsWithin(u.cell, this.rangeOf(u)).filter(c => !this.canAttack(u, c));
  }
  hpRatio(u, hp = u.hp) { return Math.max(0.3, hp / u.maxHp); }
  seaScale(u) { return u.embarked ? AMPHIBIOUS_SCALE : 1; }
  // ----- 사기 -----
  // 'broken' 6방향 모두 적에게 둘러싸임(전의 상실: 반격 못 함), 'low' 양쪽(마주 보는 두 칸)에 적, 'high' 적을 격파해 사기가 오름
  moraleOf(u) {
    if (!u || u.dead) return null;
    let n = 0; const side = [0, 0, 0, 0, 0, 0], nb = this.map.nb;
    for (let d = 0; d < 6; d++) {
      const c = nb[u.cell * 6 + d]; if (c < 0) continue;
      const e = this.unitAt.get(c);
      if (e && e !== u && this.isEnemy(u.owner, e.owner)) { side[d] = 1; n++; }
    }
    if (n >= 6) return 'broken';
    if ((side[0] && side[3]) || (side[1] && side[4]) || (side[2] && side[5])) return 'low';
    if ((u.morUp || 0) > this.turn) return 'high';
    return null;
  }
  morMult(u) { const m = this.moraleOf(u); return MORALE_MULT[m] || 1; }
  moraleBoost(u, r) { // 적 부대를 격파하면 일정 확률로 사기 증가
    if (!u || u.dead || Math.random() >= MORALE_UP_CHANCE) return;
    u.morUp = this.turn + MORALE_UP_TURNS;
    if (r) { r.moraleUp = true; r.msg += ' · 사기 증가'; }
  }
  cityDamage(a) { return Math.max(1, Math.round(a.atk * 1.5 * this.hpRatio(a) * this.seaScale(a) * this.genMult(a) * this.morMult(a))); }
  unitDamage(a, d) {
    let dmg = a.atk * this.hpRatio(a) * 100 / (100 + d.def * 2) * this.seaScale(a);
    if (a.type.naval && d.embarked) dmg *= NAVAL_VS_TRANSPORT;
    dmg *= this.genMult(a) / this.genMult(d); // 장군: 공격·방어 보너스
    dmg *= this.morMult(a) / this.morMult(d); // 사기
    return Math.max(5, Math.round(dmg));
  }
  counterDamage(d, a) {
    const dmg = d.atk * this.hpRatio(d) * 100 / (100 + a.def * 2) * 0.5 * this.seaScale(d) * this.genMult(d) / this.genMult(a) * this.morMult(d) / this.morMult(a);
    return Math.max(5, Math.round(dmg));
  }
  tryAttack(u, target) {
    const why = this.canAttack(u, target);
    if (why) return { ok: false, msg: why };
    u.attacked = true;
    u.moves = 0; // 공격하면 이번 턴 이동 끝(전차류는 적 부대를 격파하면 한 번 더 이동)
    const r = { ok: true, attacker: u, from: u.cell, target, damage: 0, counter: 0 };
    const d = this.unitAt.get(target);
    if (d) {
      const dmg = this.unitDamage(u, d);
      const cityHit = this.cityDamage(u); // 반격 전 체력 기준
      d.hp = Math.max(0, d.hp - dmg);
      r.defender = d; r.defNation = d.owner; r.damage = dmg; r.hpLeft = d.hp; r.maxHp = d.maxHp;
      r.msg = `${d.type.ko}에 피해 ${dmg}`;
      this.dip.noteCombat(u.owner, d.owner);
      // 다연장 로켓포처럼 범위 피해가 있으면 목표 옆 칸의 적 부대도 준 피해의 일부를 입습니다(반격 없음).
      if (u.type.splash > 0 && !u.embarked) {
        r.splash = [];
        for (const c of this.map.neighbors(target)) {
          const e = this.unitAt.get(c);
          if (!e || !this.isEnemy(u.owner, e.owner)) continue;
          const sd = Math.max(1, Math.round(dmg * u.type.splash / 100));
          e.hp = Math.max(0, e.hp - sd);
          r.splash.push({ cell: c, dmg: sd, killed: e.hp <= 0, unit: e });
          this.dip.noteCombat(u.owner, e.owner);
          if (e.hp <= 0) this.removeUnit(e);
        }
        if (r.splash.length) r.msg += ` · 주변 ${r.splash.length}부대에 ${r.splash.map(x => x.dmg).join('/')}${r.splash.some(x => x.killed) ? ' (격파 포함)' : ''}`;
      }
      if (d.hp <= 0) {
        this.removeUnit(d); r.msg += ' · 격파'; r.killed = true;
      }
      else if (this.moraleOf(d) === 'broken') { r.msg += ' · 전의 상실로 반격 못 함'; r.noCounter = true; }
      else if (this.map.distance(d.cell, u.cell) <= this.rangeOf(d)) {
        const back = this.counterDamage(d, u);
        u.hp = Math.max(0, u.hp - back);
        r.counter = back; r.msg += ` · 반격 ${back}`;
        if (u.hp <= 0) { this.removeUnit(u); r.msg += ' · 우리 부대 전멸'; r.lost = true; }
      }
      if ((r.killed || (r.splash && r.splash.some(x => x.killed))) && !u.dead) this.moraleBoost(u, r);
      if (r.killed && !u.dead && !u.embarked && u.type.cat === 'armor') { u.moves = this.maxMoves(u); r.msg += ' · 돌파: 한 번 더 이동'; r.breakthrough = true; }
      // 적 도시 위에 있는 부대를 치면 도시도 함께 피해를 입습니다(점령은 체력 0 + 빈 도시일 때만).
      const dCity = this.map.getCity(target);
      if (dCity && this.isEnemy(u.owner, this.cityOwnerOf(dCity)) && this.cs(dCity).hp > 0) {
        const cs = this.cs(dCity);
        cs.hp = Math.max(0, cs.hp - cityHit);
        cs.lastAtk = this.turn;
        r.city = dCity; r.cityDamage = cityHit; r.cityHpLeft = cs.hp;
        r.msg += ` · ${dCity.ko} 피해 ${cityHit} (남은 체력 ${cs.hp}/${cs.maxHp})`;
        this.dip.noteCombat(u.owner, this.cityOwnerOf(dCity));
      }
      // 상륙 돌격: 배 위 부대가 바로 옆 해안의 적을 격파하면 그 칸으로 상륙합니다(도시면 체력이 0일 때만).
      if (r.killed && !u.dead && u.embarked && this.map.isLand(target) && this.map.distance(u.cell, target) === 1 && !this.unitAt.has(target)
          && this.canEnterTerritory(u.owner, target) && !this.isBlockingCity(u.owner, target)) {
        this.unitAt.delete(u.cell); u.cell = target; this.unitAt.set(target, u);
        u.embarked = false; u.moves = 0;
        r.landed = true; r.msg += ' · 상륙';
        r.captured = this.tryCaptureAt(u, target);
      }
      return r;
    }
    const city = this.map.getCity(target);
    const s = this.cs(city);
    const dmg = this.cityDamage(u);
    s.hp = Math.max(0, s.hp - dmg);
    s.lastAtk = this.turn;
    r.city = city; r.defNation = this.cityOwnerOf(city); r.damage = dmg; r.hpLeft = s.hp; r.maxHp = s.maxHp;
    this.dip.noteCombat(u.owner, r.defNation);
    r.msg = s.hp > 0 ? `${city.ko}에 피해 ${dmg} (남은 체력 ${s.hp}/${s.maxHp})` : `${city.ko}의 체력이 0이 되었습니다. 부대를 들여보내 점령하세요.`;
    return r;
  }
  tryCaptureAt(u, cell) {
    const city = this.map.getCity(cell);
    if (!city) return null;
    const owner = this.cityOwnerOf(city);
    if (owner === u.owner || !this.isEnemy(u.owner, owner)) return null;
    if (this.cs(city).hp > 0) return null;
    this.captureCity(city, u.owner);
    return city;
  }
  captureCity(city, newOwner) {
    const s = this.cs(city);
    const before = this.cityOwnerOf(city);
    s.hp = Math.max(1, Math.floor(s.maxHp / 4));
    s.lastAtk = this.turn;
    const m = this.map;
    for (let i = 0; i < m.terrain.length; i++)
      if ((m.zone[i] === city.id || i === city.cell) && m.country[i] !== newOwner.id) m.country[i] = newOwner.id;
    if (before) before.cityCount--;
    newOwner.cityCount++;
    this.cityOwner[city.id] = newOwner.id;
    this.recalcIncome();
    this.mapDirty = true;
    this.expelTrespassers(); // 주인이 바뀐 땅에 들어갈 수 없게 된 제3국 부대는 자기 땅으로
    this.log('capture', `${Ko.iGa(newOwner.ko)} ${before ? before.ko + '의 ' : ''}${Ko.eulReul(city.ko)} 점령했습니다.`, { a: newOwner.id, b: before ? before.id : -1, cell: city.cell });
    this.checkEliminated(before, newOwner);
  }
  checkEliminated(loser, by) {
    if (!loser || loser.elim || loser.cityCount > 0) return;
    loser.elim = true;
    for (let i = this.units.length - 1; i >= 0; i--) if (this.units[i].owner === loser) this.removeUnit(this.units[i]);
    this.dip.removeNation(loser);
    this.expelTrespassers();
    this.log('elim', `${Ko.iGa(loser.ko)} 멸망했습니다.${by ? ` (마지막 도시를 ${Ko.iGa(by.ko)} 점령)` : ''}`, { a: by ? by.id : -1, b: loser.id });
  }
  // 들어갈 수 없게 된 남의 땅(휴전 등)에 남은 부대는 턴이 끝날 때마다 자기 이동력만큼 걸어서 빠져나갑니다.
  isTrespassing(u) { return !u.type.naval && this.map.isLand(u.cell) && !this.canEnterTerritory(u.owner, u.cell); }
  expelTrespassers() {} // 예전에는 즉시 순간이동. 이제는 withdrawTrespassers 가 턴마다 조금씩 옮김
  // 우리 땅(또는 들어갈 수 있는 땅)까지 가는 길. 먼저 땅으로만 찾고, 없으면 바다(수송선)도 씀
  withdrawPath(u, useSea, avoidUnits, home) {
    const seen = new Set([u.cell]), prev = new Map(), q = [u.cell];
    while (q.length) {
      const c = q.shift();
      for (const n of this.map.neighbors(c)) {
        if (seen.has(n) || !this.map.isPassable(n)) continue;
        if (this.map.isSea(n) && !useSea) continue;
        if (avoidUnits && this.unitAt.has(n)) continue; // 먼저 다른 부대를 피해 가는 길을 찾음
        if (home === 2 && this.map.isLand(n) && this.isWarLand(u.owner, n)) continue; // 다른 전쟁터 땅은 지나가지 않음
        seen.add(n); prev.set(n, c);
        if (this.map.isLand(n) && this.canEnterTerritory(u.owner, n) && !this.unitAt.has(n) && (!home || this.isHomeLand(u.owner, n))) {
          const path = [];
          for (let x = n; x !== u.cell; x = prev.get(x)) path.push(x);
          return path.reverse();
        }
        q.push(n);
      }
    }
    return null;
  }
  // 철수 목적지: 우리 땅이나 동맹국 땅(다른 전쟁터로 가지 않음)
  isWarLand(n, cell) { const o = this.map.country[cell]; return o >= 0 && o !== n.id && this.dip.fighting(n, this.nations[o]); }
  isHomeLand(n, cell) { const o = this.map.country[cell]; return o === n.id || (o >= 0 && this.dip.friendly(n, this.nations[o])); }
  // 한 턴에 이동력만큼만. 땅↔바다를 바꾸는 칸에서는 그 턴 이동이 끝남(일반 이동과 같은 규칙)
  withdrawStep(u, path, home) {
    let to = u.cell, cur = u.cell, budget = this.maxMoves(u), first = true;
    for (const c of path) {
      const switching = this.map.isSea(c) !== this.map.isSea(cur);
      if (switching && !first) break;
      const step = this.map.isLand(c) && this.map.mountain[c] && !switching ? 2 : 1;
      if (step > budget) break;
      budget -= step; cur = c; first = false;
      if (!this.unitAt.has(c)) to = c;
      if (switching) break;
      if (to === c && this.map.isLand(c) && (home ? this.isHomeLand(u.owner, c) : this.canEnterTerritory(u.owner, c))) break;
    }
    return to;
  }
  withdrawTrespassers() {
    const moved = [];
    for (const u of this.units.slice()) {
      if (u.dead || u.type.naval) continue;
      if (this.isTrespassing(u)) u.wd = true;
      // 싸울 상대가 없는 AI 수송선은 바다에 떠 있지 말고 집으로 돌아감
      if (u.embarked && u.owner !== this.player && !this.dip.activeEnemiesOf(u.owner).length) u.wd = true;
      if (!u.wd) continue;
      if (this.map.isLand(u.cell) && (this.isHomeLand(u.owner, u.cell) || (!u.wdHome && this.canEnterTerritory(u.owner, u.cell)))) { u.wd = false; u.wdHome = false; continue; }
      if (this.map.isSea(u.cell) && this.dip.activeEnemiesOf(u.owner).length) { u.wd = false; continue; } // 다시 전쟁이 나면 바다 위 부대는 직접 움직임
      // 땅길(부대 피해서) → 땅길 → 바닷길(부대 피해서) → 바닷길 순으로, 이번 턴에 실제로 움직일 수 있는 길을 씀
      // 우리 땅·동맹국 땅으로 먼저 돌아가고(다른 전쟁터 땅을 지나갈 수는 있음), 길이 없을 때만 가까운 들어갈 수 있는 땅으로
      const from = u.cell; let to = from;
      u.wdHome = true;
      for (const home of [2, 1, 0]) {
        for (const [sea, avoid] of [[false, true], [false, false], [true, true], [true, false]]) {
          const path = this.withdrawPath(u, sea, avoid, home);
          if (path) to = this.withdrawStep(u, path, home);
          if (to !== from) break;
        }
        if (to !== from) break;
      }
      if (to === from) continue;
      this.unitAt.delete(from); u.cell = to; this.unitAt.set(to, u);
      u.embarked = this.map.isSea(to);
      if (this.map.isLand(to) && this.isHomeLand(u.owner, to)) { u.wd = false; u.wdHome = false; }
      moved.push({ u, from, to });
    }
    return moved;
  }

  // ----- 생산 -----
  productionCell(n, city) {
    if (this.map.isLand(city.cell) && !this.unitAt.has(city.cell)) return city.cell;
    for (const c of this.map.neighbors(city.cell)) if (this.map.isLand(c) && this.map.country[c] === n.id && !this.unitAt.has(c)) return c;
    return -1;
  }
  unitCap(n) { let c = 0; for (const city of this.map.cities) if (this.cityOwner[city.id] === n.id) c += this.cs(city).lv.city_level * UNITS_PER_CITY_LEVEL; return c; }
  unitUsed(n) { let c = 0; for (const u of this.units) if (u.owner === n) c += unitSlots(u.type, u.n); return c; }
  capMsg(n, type, stack) {
    const used = this.unitUsed(n), cap = this.unitCap(n), need = unitSlots(type, stack);
    return used + need > cap ? `부대 수 한도 초과 (${used}+${need}/${cap})` : null;
  }
  canProduce(n, city, type, checkCost = true, stack = 1) {
    const s = this.cs(city);
    if (n.elim || this.cityOwner[city.id] !== n.id) return '우리 도시가 아닙니다.';
    if (type.naval) return '함정은 항구에서 생산';
    { const m = this.capMsg(n, type, stack); if (m) return m; }
    if (type.tier > s.lv.factory) return `공장 Lv.${type.tier} 필요`;
    if (s.lastProd === this.turn) return '이번 턴에 이미 생산함';
    if (s.hp <= 0) return '도시 체력이 0이라 생산할 수 없음';
    if (this.productionCell(n, city) < 0) return '도시 주변에 빈칸이 없음';
    if (checkCost) { const m = this.lackMsg(n, stackCost(type.cost, stack)); if (m) return m; }
    return null;
  }
  tryProduce(n, city, type, stack = 1) {
    stack = clampStack(stack);
    const why = this.canProduce(n, city, type, true, stack);
    if (why) return { ok: false, msg: why };
    const cell = this.productionCell(n, city);
    this.pay(n, stackCost(type.cost, stack));
    const u = this.spawnUnit(type, n, cell);
    setStack(u, stack);
    u.moves = 0; u.attacked = true;
    this.cs(city).lastProd = this.turn;
    return { ok: true, unit: u, msg: `${city.ko}에서 ${Ko.eulReul(type.ko + (stack > 1 ? ` x${stack}` : ''))} 생산했습니다. 다음 턴부터 움직일 수 있습니다.` };
  }
  // ----- 공항 -----
  airResearched(n, kind) { return n.researched.has('air_' + kind) || (kind === 'heli' && n.researched.has('air_bomber')); }
  canAirResearch(n, city, kind, checkCost = true) {
    const A = AIR[kind], s = this.cs(city);
    if (this.cityOwner[city.id] !== n.id) return '우리 도시가 아닙니다.';
    if (this.airResearched(n, kind)) return '연구 완료';
    if ((s.lv.airfield || 0) < A.tier) return `공항 Lv.${A.tier} 필요`;
    if (checkCost) { const m = this.lackMsg(n, A.research); if (m) return m; }
    return null;
  }
  tryAirResearch(n, city, kind) {
    const why = this.canAirResearch(n, city, kind); if (why) return { ok: false, msg: why };
    this.pay(n, AIR[kind].research); n.researched.add('air_' + kind);
    return { ok: true, msg: `${Ko.eulReul(AIR[kind].ko)} 연구했습니다. 이제 공항에서 쓸 수 있습니다.` };
  }
  airBase(n, city, kind) { // 공항 임무 공통 조건
    const A = AIR[kind], s = this.cs(city);
    if (this.cityOwner[city.id] !== n.id) return '우리 도시가 아닙니다.';
    if ((s.lv.airfield || 0) < A.tier) return `공항 Lv.${A.tier} 필요`;
    if (!this.airResearched(n, kind)) return '먼저 연구 필요';
    if (s.lastAir === this.turn) return '이번 턴에 이 공항은 이미 출격함';
    if (s.hp <= 0) return '도시 체력이 0이라 출격할 수 없음';
    return null;
  }
  airRange(city, kind) { return AIR[kind].range(this.cs(city).lv.airfield || 0); }
  paraCost(type, stack) { const c = stackCost(type.cost, stack); const out = {}; for (const r in c) out[r] = c[r] * 2; return out; }
  canPara(n, city, type, checkCost = true, stack = 1) {
    const b = this.airBase(n, city, 'para'); if (b) return b;
    if (type.naval) return '지상 부대만 투하';
    if (type.tier > this.cs(city).lv.factory) return `공장 Lv.${type.tier} 필요`;
    { const m = this.capMsg(n, type, stack); if (m) return m; }
    if (checkCost) { const m = this.lackMsg(n, this.paraCost(type, stack)); if (m) return m; }
    return null;
  }
  paraCells(n, city) {
    return this.cellsWithin(city.cell, this.airRange(city, 'para')).filter(c => this.map.isLand(c) && this.map.isPassable(c) && !this.unitAt.has(c)
      && (!this.region || this.region[c]) && this.canEnterTerritory(n, c) && !this.isBlockingCity(n, c) && !this.isAlliedCity(n, c));
  }
  tryPara(n, city, type, cell, stack = 1) {
    stack = clampStack(stack);
    const why = this.canPara(n, city, type, true, stack); if (why) return { ok: false, msg: why };
    if (!this.paraCells(n, city).includes(cell)) return { ok: false, msg: '그 칸에는 투하할 수 없습니다.' };
    this.pay(n, this.paraCost(type, stack));
    const u = this.spawnUnit(type, n, cell); setStack(u, stack);
    u.moves = 0; u.attacked = true;
    this.cs(city).lastAir = this.turn;
    const captured = this.tryCaptureAt(u, cell);
    return { ok: true, unit: u, captured, msg: `${city.ko} 공항에서 ${Ko.eulReul(type.ko + (stack > 1 ? ` x${stack}` : ''))} 낙하산으로 투하했습니다.` };
  }
  canBomb(n, city, kind, checkCost = true) {
    const b = this.airBase(n, city, kind); if (b) return b;
    if (checkCost) { const m = this.lackMsg(n, AIR[kind].cost); if (m) return m; }
    return null;
  }
  bombTargets(n, city, kind) {
    return this.cellsWithin(city.cell, this.airRange(city, kind)).filter(c => {
      const e = this.unitAt.get(c); if (e && this.isEnemy(n, e.owner)) return true;
      const ct = this.map.getCity(c); return ct && this.isEnemy(n, this.cityOwnerOf(ct)) && this.cs(ct).hp > 0;
    });
  }
  tryBomb(n, city, kind, cell) {
    const A = AIR[kind];
    const why = this.canBomb(n, city, kind); if (why) return { ok: false, msg: why };
    if (!this.bombTargets(n, city, kind).includes(cell)) return { ok: false, msg: '그 칸은 공격할 수 없습니다.' };
    this.pay(n, A.cost);
    this.cs(city).lastAir = this.turn;
    const atk = A.atk(this.cs(city).lv.airfield || 0);
    const r = { ok: true, cell, damage: 0, kind };
    const hitUnit = (d, a) => {
      const dmg = Math.max(5, Math.round(a * 100 / (100 + d.def * 2) / this.genMult(d)));
      d.hp = Math.max(0, d.hp - dmg); this.dip.noteCombat(n, d.owner);
      const killed = d.hp <= 0; if (killed) this.removeUnit(d);
      return { dmg, killed };
    };
    const d = this.unitAt.get(cell);
    if (d && this.isEnemy(n, d.owner)) {
      const h = hitUnit(d, atk); r.damage = h.dmg; r.defender = d; r.killed = h.killed;
      r.msg = `${A.ko}가 ${d.owner.ko}의 ${d.type.ko}에 피해 ${h.dmg}${h.killed ? ' · 격파' : ''}`;
    }
    const ct = this.map.getCity(cell);
    if (ct && this.isEnemy(n, this.cityOwnerOf(ct)) && this.cs(ct).hp > 0) {
      const cs = this.cs(ct), hit = Math.round(atk * 0.8);
      cs.hp = Math.max(0, cs.hp - hit); cs.lastAtk = this.turn;
      this.dip.noteCombat(n, this.cityOwnerOf(ct));
      r.city = ct; r.cityDamage = hit;
      r.msg = (r.msg ? r.msg + ' · ' : `${A.ko}가 `) + `${ct.ko} 피해 ${hit} (남은 체력 ${cs.hp}/${cs.maxHp})`;
      if (!r.damage) r.damage = hit;
    }
    if (A.splash) { // B-2: 주변 칸 적 부대도 피해
      r.splash = [];
      for (const c of this.map.neighbors(cell)) { const e = this.unitAt.get(c); if (!e || !this.isEnemy(n, e.owner)) continue; const h = hitUnit(e, atk * A.splash / 100); r.splash.push({ cell: c, dmg: h.dmg, killed: h.killed }); }
      if (r.splash.length) r.msg += ` · 주변 ${r.splash.length}부대 피해`;
    }
    r.msg += ' · 임무를 마쳤습니다.';
    return r;
  }
  isResearched(n, t) { return !t.research || n.researched.has(t.id); }
  canResearch(n, port, t, checkCost = true) {
    if (!t.research) return '연구할 것이 없습니다.';
    if (this.portOwner(port) !== n) return '우리 항구가 아닙니다.';
    if (n.researched.has(t.id)) return '연구 완료';
    if (this.portLevel[port.id] < t.portTier) return `항구 Lv.${t.portTier} 필요`;
    if (checkCost) { const m = this.lackMsg(n, t.research); if (m) return m; }
    return null;
  }
  tryResearch(n, port, t) {
    const why = this.canResearch(n, port, t);
    if (why) return { ok: false, msg: why };
    this.pay(n, t.research);
    n.researched.add(t.id);
    return { ok: true, msg: `${Ko.eulReul(t.ko)} 연구했습니다. 이제 항구에서 생산할 수 있습니다.` };
  }
  portLaunchCell(port) {
    const front = this.map.neighbor(port.cell, port.facing);
    if (front >= 0 && this.map.isSea(front) && !this.unitAt.has(front)) return front;
    for (const c of this.map.neighbors(port.cell)) if (this.map.isSea(c) && !this.unitAt.has(c)) return c;
    return -1;
  }
  canProduceAtPort(n, port, t, checkCost = true, stack = 1) {
    if (!t.naval) return '지상 부대는 도시 공장에서 생산';
    if (this.portOwner(port) !== n) return '우리 항구가 아닙니다.';
    if (this.portLevel[port.id] < t.portTier) return `항구 Lv.${t.portTier} 필요`;
    if (!this.isResearched(n, t)) return '먼저 연구 필요';
    { const m = this.capMsg(n, t, stack); if (m) return m; }
    if (this.portProduced[port.id] === this.turn) return '이번 턴에 이미 생산함';
    if (this.portLaunchCell(port) < 0) return '항구 앞바다에 빈칸이 없음';
    if (checkCost) { const m = this.lackMsg(n, stackCost(t.cost, stack)); if (m) return m; }
    return null;
  }
  tryProduceAtPort(n, port, t, stack = 1) {
    stack = clampStack(stack);
    const why = this.canProduceAtPort(n, port, t, true, stack);
    if (why) return { ok: false, msg: why };
    const cell = this.portLaunchCell(port);
    this.pay(n, stackCost(t.cost, stack));
    const u = this.spawnUnit(t, n, cell);
    setStack(u, stack);
    u.moves = 0; u.attacked = true;
    this.portProduced[port.id] = this.turn;
    return { ok: true, unit: u, msg: `${port.ko} 항구에서 ${Ko.eulReul(t.ko + (stack > 1 ? ` x${stack}` : ''))} 만들었습니다. 다음 턴부터 움직일 수 있습니다.` };
  }
  portUpgradeCost(port) { const t = this.portLevel[port.id] + 1; const c = {}; for (const r of RES) c[r] = this.rules.portCost(t, r); return c; }
  canUpgradePort(n, port, checkCost = true) {
    if (this.portOwner(port) !== n) return '우리 항구가 아닙니다.';
    if (this.portLevel[port.id] >= this.rules.portMax) return '최대 레벨입니다.';
    const city = this.map.getCity(port.cell); // 도시에 붙은 항구는 도시 레벨까지만
    if (city && this.portLevel[port.id] + 1 > this.cs(city).lv.city_level) return `도시 레벨(${this.cs(city).lv.city_level})보다 높게 올릴 수 없습니다.`;
    return checkCost ? this.lackMsg(n, this.portUpgradeCost(port)) || null : null;
  }
  tryUpgradePort(n, port) {
    const m = this.canUpgradePort(n, port); if (m) return m;
    const cost = this.portUpgradeCost(port);
    this.pay(n, cost);
    this.portLevel[port.id]++;
    return null;
  }

  // ----- 턴 -----
  endTurn() {
    for (const n of this.nations) if (!n.elim) for (const r of RES) n.res[r] = Math.max(0, n.res[r] + n.inc[r]);
    for (const s of this.cityState) {
      if (s.hp >= s.maxHp) continue; // 공격받은 턴에도 매 턴 회복
      s.hp = Math.min(s.maxHp, s.hp + Math.max(5, Math.floor(s.maxHp * CITY_REGEN_PERCENT / 100)));
    }
    for (const u of this.units) {
      if (u.hp >= u.maxHp) continue;
      if (u.type.naval) {
        for (const c of this.map.neighbors(u.cell)) {
          const p = this.getPortAt(c);
          if (p && this.portOwner(p) === u.owner) { u.hp = Math.min(u.maxHp, u.hp + Math.max(1, Math.floor(u.maxHp * PORT_REPAIR_PERCENT / 100))); break; }
        }
        continue;
      }
      const city = this.map.getCity(u.cell);
      if (!city || this.cityOwner[city.id] !== u.owner.id) continue;
      const pct = this.rules.bEffect('hospital', 'heal_percent_per_turn', this.cs(city).lv.hospital);
      if (pct > 0) u.hp = Math.min(u.maxHp, u.hp + Math.max(1, Math.floor(u.maxHp * pct / 100)));
    }
    this.dip.tickCeasefires();
    this.dip.splitWarringBlocs();
    this.withdrawTrespassers();
    for (const u of this.units) { u.moves = this.maxMoves(u); u.attacked = false; }
    this.turn++;
  }

  strength(n) { // 군사력(부대 체력×공격력 합). AI 판단과 화면 표시용
    let s = 0;
    for (const u of this.units) if (u.owner === n) s += u.hp * u.atk;
    return s / 1000;
  }
}

// ---------- 외교 ----------
class Diplomacy {
  constructor(game) {
    this.g = game;
    this.relation = new Map(); this.war = new Set(); this.alliance = new Set();
    this.lead = new Map(); // 동맹장: 동맹을 먼저 제안한 나라(key → 나라 id)
    this.warStart = new Map(); this.lastCombat = new Map(); this.truceUntil = new Map();
    this.ceasefire = new Map(); // 휴전: 전쟁은 그대로, 정해진 턴 동안 싸우지 않음
    this.asked = new Map(); // 협상은 상대마다 종류별로 한 턴에 한 번
  }
  key(a, b) { const x = Math.min(a.id, b.id), y = Math.max(a.id, b.id); return x * 1000 + y; }
  rel(a, b) { return a === b ? 100 : this.relation.get(this.key(a, b)) || 0; }
  changeRel(a, b, d) { if (a !== b) this.relation.set(this.key(a, b), Math.max(-100, Math.min(100, this.rel(a, b) + d))); }
  atWar(a, b) { return a !== b && this.war.has(this.key(a, b)); }
  allied(a, b) { return a !== b && this.alliance.has(this.key(a, b)); }
  // 같은 동맹 묶음(동맹의 동맹까지 이어진 나라)이면 동맹처럼 대함: 땅·부대 통과, 항구, 해안 경고 없음, 선전포고 불가
  friendly(a, b) {
    if (!a || !b || a === b) return false;
    if (this.allied(a, b)) return true;
    let sig = this.alliance.size; for (const k of this.alliance) sig = (sig * 31 + k) % 1000000007;
    if (this._blocSig !== sig) {
      this._blocSig = sig; this._blocId = new Map(); let id = 0;
      for (const n of this.g.nations) if (!this._blocId.has(n.id)) { id++; for (const x of this.blocOf(n)) this._blocId.set(x.id, id); }
    }
    return this._blocId.get(a.id) === this._blocId.get(b.id);
  }
  enemiesOf(a) { return this.g.nations.filter(n => this.atWar(a, n)); }
  hasWar(a) { for (const k of this.war) if (((k / 1000) | 0) === a.id || k % 1000 === a.id) return true; return false; }
  alliesOf(a) { return this.g.nations.filter(n => this.allied(a, n)); }
  // 동맹장: 동맹을 제안한 나라. 기록이 없으면(처음부터 있던 동맹) 군사력이 큰 나라
  leaderOf(a, b) {
    if (!this.allied(a, b)) return null;
    const id = this.lead.get(this.key(a, b));
    if (id === a.id) return a; if (id === b.id) return b;
    return this.g.strength(a) >= this.g.strength(b) ? a : b;
  }
  followersOf(n) { return this.alliesOf(n).filter(a => this.leaderOf(n, a) === n); }
  allianceCount(a) { return this.alliesOf(a).length; }
  cfLeft(a, b) { const u = this.ceasefire.get(this.key(a, b)); return u ? Math.max(0, u - this.g.turn) : 0; }
  fighting(a, b) { return this.atWar(a, b) && !this.cfLeft(a, b); }
  activeEnemiesOf(a) { return this.g.nations.filter(n => this.fighting(a, n)); }
  // 휴전: 전쟁은 끝나지 않고 몇 턴 쉼. 끝나면 다시 싸움
  makeCeasefire(a, b, turns = CEASEFIRE_TURNS) {
    if (!this.atWar(a, b)) return false;
    this.ceasefire.set(this.key(a, b), this.g.turn + turns);
    this.g.log('ceasefire', `${Ko.waGwa(a.ko)} ${Ko.iGa(b.ko)} ${turns}턴 휴전했습니다.`, { a: a.id, b: b.id });
    return true;
  }
  tickCeasefires() {
    for (const [k, until] of [...this.ceasefire]) if (until <= this.g.turn) {
      this.ceasefire.delete(k);
      const a = this.g.nations[(k / 1000) | 0], b = this.g.nations[k % 1000];
      if (this.war.has(k) && a && b && !a.elim && !b.elim) {
        this.lastCombat.set(k, this.g.turn);
        this.g.log('war', `${Ko.waGwa(a.ko)} ${b.ko}의 휴전이 끝나 다시 전쟁이 시작되었습니다.`, { a: a.id, b: b.id });
      }
    }
  }
  ceasefireChance(f, t) { return clampChance(this.peaceChance(f, t) + 20); }
  requestCeasefire(from, to) {
    if (!this.atWar(from, to)) return { ok: false, msg: '전쟁 중이 아닙니다.' };
    if (this.cfLeft(from, to)) return { ok: false, msg: '이미 휴전 중입니다.' };
    const len = this.g.turn - (this.warStart.get(this.key(from, to)) || this.g.turn);
    if (len < 2) return { ok: false, msg: '전쟁을 시작한 지 얼마 안 되어 휴전할 수 없습니다. (2턴 뒤부터)' };
    if (this.askedThisTurn('cf', from, to)) return { ok: false, msg: '이번 턴에 이미 휴전을 제안했습니다. 다음 턴에 다시 할 수 있습니다.' };
    const chance = this.ceasefireChance(from, to);
    this.markAsked('cf', from, to);
    if (this.g.roll100() < chance) { this.makeCeasefire(from, to); return { ok: true, accepted: true, msg: `${Ko.iGa(to.ko)} 휴전을 받아들였습니다. ${CEASEFIRE_TURNS}턴 동안 싸우지 않고, 끝나면 다시 전쟁입니다. 부대는 그 자리에 머뭅니다.` }; }
    return { ok: true, msg: `${Ko.iGa(to.ko)} 휴전을 거절했습니다. (확률 ${chance}%)` };
  }
  truceLeft(a, b) { const u = this.truceUntil.get(this.key(a, b)); return u ? Math.max(0, u - this.g.turn) : 0; }
  noteCombat(a, b) { if (a && b && this.atWar(a, b)) this.lastCombat.set(this.key(a, b), this.g.turn); }
  status(a, b) { return a.elim || b.elim ? '멸망' : this.atWar(a, b) ? (this.cfLeft(a, b) ? '휴전 중' : '전쟁 중') : this.allied(a, b) ? '동맹' : '중립'; }
  power(n) { return this.g.power(n); }

  aidCost(t) { const p = this.power(t); return { money: 60 * p, food: 20 * p }; }
  aidGain(t) { return 16 - 2 * this.power(t); }
  allianceCost(t) { const p = this.power(t); return { money: 100 * p, tech: 10 * p }; }
  allianceChance(f, t) { return clampChance(this.rel(f, t) + 60 - 15 * this.power(t)); }
  joinWarCost(t) { const p = this.power(t); return { money: 150 * p, oil: 30 * p }; }
  joinWarChance(f, t) {
    // 동맹국은 기본적으로 잘 들어줌. 상대가 미워하는 적이면 더 잘 들어줌
    const foes = this.joinWarTargets(f, t), grudge = foes.length ? Math.max(0, -Math.min(...foes.map(e => this.rel(t, e)))) / 4 : 0;
    return clampChance(Math.round(this.allied(f, t) ? 55 + this.rel(f, t) / 2 - 5 * this.power(t) + grudge : this.rel(f, t) + 30 - 15 * this.power(t) + grudge));
  }
  // 종전 협상 때 주는 자원: 0 없음, 1 조금, 2 보통, 3 많이 (가진 자금·식량의 일정 비율)
  tributeFor(from, lv) {
    const f = TRIBUTE_SHARE[lv] || 0;
    if (!f) return {};
    return { money: Math.round(from.res.money * f), food: Math.round(from.res.food * f * 0.5) };
  }
  peaceChance(f, t, lv = 0) {
    const g = this.g;
    const mine = g.strength(f) + 1, theirs = g.strength(t) + 1;
    const len = g.turn - (this.warStart.get(this.key(f, t)) || g.turn);
    return clampChance(Math.round(20 + (mine / theirs - 1) * 30 + len * 3 + (TRIBUTE_BONUS[lv] || 0)));
  }
  payTribute(from, to, cost) {
    for (const r of RES) if (cost[r]) { const x = Math.min(from.res[r], cost[r]); from.res[r] -= x; to.res[r] += x; }
  }

  startWar(a, b, isJoin) {
    const k = this.key(a, b);
    if (this.war.has(k)) return;
    if (this.alliance.has(k) || this.friendly(a, b)) return; // 동맹(으로 이어진 나라)끼리는 전쟁하지 않음
    this.war.add(k); this.truceUntil.delete(k); this.ceasefire.delete(k);
    this.warStart.set(k, this.g.turn); this.lastCombat.set(k, this.g.turn);
    this.relation.set(k, Math.max(-100, Math.min(this.rel(a, b), 0) - 50));
    this.g.log('war', isJoin ? `${Ko.iGa(a.ko)} ${Ko.waGwa(b.ko)}의 전쟁에 참전했습니다.` : `${Ko.iGa(a.ko)} ${b.ko}에 선전포고했습니다.`, { a: a.id, b: b.id });
  }
  // 선전포고. 상대 동맹국은 확률적으로 상대 편에 참전합니다.
  declareWar(from, to) {
    if (from === to) return '자기 나라입니다.';
    if (this.atWar(from, to)) return '이미 전쟁 중입니다.';
    if (this.allied(from, to)) return '동맹국에는 선전포고할 수 없습니다.';
    if (this.friendly(from, to)) return '같은 동맹으로 이어진 나라에는 선전포고할 수 없습니다.';
    if (from.elim || to.elim) return '이미 멸망한 나라입니다.';
    const t = this.truceLeft(from, to);
    if (t > 0) return `종전한 지 얼마 안 됐습니다. ${t}턴 뒤에 선전포고할 수 있습니다.`;
    this.startWar(from, to, false);
    // 동맹장이 선전포고하면 따르는 동맹국도 함께 참전(플레이어는 참전 요청으로 받음)
    for (const f of this.followersOf(from)) {
      if (f === to || this.atWar(f, to) || this.friendly(f, to) || this.truceLeft(f, to) > 0 || f.elim) continue;
      if (f === this.g.player) { (this.g.pendingOffers = this.g.pendingOffers || []).push({ type: 'joinwar', from: from.id, vs: to.id, lead: true }); continue; }
      this.startWar(f, to, true);
      this.g.log('war', `동맹장 ${from.ko}의 선전포고에 따라 ${Ko.iGa(f.ko)} ${to.ko}에 참전했습니다.`, { a: f.id, b: to.id });
    }
    for (const ally of this.alliesOf(to)) {
      if (ally === from || this.atWar(ally, from) || this.friendly(ally, from)) continue; // 양쪽 모두와 동맹이면 참전하지 않음
      if (ally === this.g.player) { (this.g.pendingOffers = this.g.pendingOffers || []).push({ type: 'joinwar', from: to.id, vs: from.id, defend: true }); continue; } // 플레이어는 턴 보고서에서 직접 정합니다
      if (this.g.roll100() < 80) this.startWar(ally, from, true);
    }
    this.splitWarringBlocs(from);
    return null;
  }
  breakAllianceSilently(a, b) { this.alliance.delete(this.key(a, b)); }
  makePeace(a, b, truce = TRUCE_TURNS) {
    if (!this.atWar(a, b)) return false;
    const k = this.key(a, b);
    this.war.delete(k); this.warStart.delete(k); this.lastCombat.delete(k); this.ceasefire.delete(k);
    if (truce > 0) this.truceUntil.set(k, this.g.turn + truce);
    this.relation.set(k, Math.min(100, Math.max(this.rel(a, b), -40) + 15));
    this.g.expelTrespassers();
    this.g.log('peace', `${Ko.waGwa(a.ko)} ${Ko.iGa(b.ko)} 종전했습니다. 이제 중립입니다.`, { a: a.id, b: b.id });
    return true;
  }
  // 동맹 묶음: 동맹을 건너건너 이어진 나라들 전체
  blocOf(n) {
    const seen = new Set([n]), q = [n];
    while (q.length) { const a = q.shift(); for (const e of this.alliesOf(a)) if (!seen.has(e) && !e.elim) { seen.add(e); q.push(e); } }
    return seen;
  }
  // 동맹을 맺으면 서로 싸우는 나라가 한 동맹 묶음에 들게 되는지(되면 그 적국을 돌려줌)
  allianceConflict(a, b) {
    const A = this.blocOf(a), B = this.blocOf(b);
    for (const x of A) for (const y of B) if (this.atWar(x, y)) return A.has(this.g.player) || x === a ? y : x;
    return null;
  }
  // 전쟁하는 두 나라가 한 동맹 묶음에 이어져 있으면, 그 사이를 잇는 동맹을 끊어서 묶음을 나눔
  splitWarringBlocs(first) {
    for (let guard = 0; guard < 200; guard++) {
      let cut = null;
      const wars = [...this.war].map(k => [this.g.nations[(k / 1000) | 0], this.g.nations[k % 1000]]);
      if (first) wars.sort((p, q) => (q[0] === first || q[1] === first) - (p[0] === first || p[1] === first));
      for (let [x, y] of wars) {
        if (first && y === first) [x, y] = [y, x]; // 전쟁을 건 쪽의 동맹부터 끊음
        const prev = new Map([[x, null]]), q = [x];
        while (q.length && !prev.has(y)) { const a = q.shift(); for (const e of this.alliesOf(a)) if (!prev.has(e)) { prev.set(e, a); q.push(e); } }
        if (!prev.has(y)) continue;
        let c = y; while (prev.get(c) !== x) c = prev.get(c);
        cut = [x, c, y]; break;
      }
      if (!cut) return;
      const [x, c, y] = cut;
      this.breakAllianceSilently(x, c);
      this.g.log('allyleave', `${Ko.iGa(x.ko)} ${Ko.waGwa(c.ko)}의 동맹에서 탈퇴했습니다. (${Ko.waGwa(y.ko)} 전쟁 중인데 같은 동맹으로 이어져 있어서)`, { a: x.id, b: c.id });
    }
  }
  formAlliance(a, b) { // a가 제안한 나라 → 동맹장
    if (a === b || this.atWar(a, b) || this.allied(a, b) || a.elim || b.elim) return false;
    if (this.allianceConflict(a, b)) return false;
    if (this.allianceCount(a) >= MAX_ALLIANCES || this.allianceCount(b) >= MAX_ALLIANCES) return false;
    this.alliance.add(this.key(a, b)); this.lead.set(this.key(a, b), a.id);
    this.changeRel(a, b, 10);
    this.g.log('alliance', `${Ko.iGa(b.ko)} ${a.ko}의 동맹에 합류했습니다.`, { a: a.id, b: b.id });
    return true;
  }
  removeNation(n) {
    for (const s of [this.war, this.alliance]) for (const k of [...s]) if (Math.floor(k / 1000) === n.id || k % 1000 === n.id) s.delete(k);
  }

  // ----- 플레이어 행동 -----
  aid(from, to) {
    if (from === to) return { ok: false, msg: '자기 나라입니다.' };
    if (this.atWar(from, to)) return { ok: false, msg: '전쟁 중인 나라에는 원조할 수 없습니다.' };
    const cost = this.aidCost(to);
    if (!this.g.canAfford(from, cost)) return { ok: false, msg: '자원이 부족합니다.' };
    this.g.pay(from, cost);
    for (const r of RES) to.res[r] += cost[r] || 0;
    const gain = this.aidGain(to);
    this.changeRel(from, to, gain);
    return { ok: true, msg: `${to.ko}에 원조했습니다. 관계 +${gain}` };
  }
  requestAlliance(from, to) {
    if (this.atWar(from, to)) return { ok: false, msg: '전쟁 중인 나라입니다.' };
    if (this.allied(from, to)) return { ok: false, msg: '이미 동맹입니다.' };
    if (this.allianceCount(from) >= MAX_ALLIANCES) return { ok: false, msg: `동맹은 ${MAX_ALLIANCES}개국까지 맺을 수 있습니다.` };
    { const x = this.allianceConflict(from, to); if (x) return { ok: false, msg: `${x.ko}와(과) 전쟁 중이라 동맹을 맺을 수 없습니다. (적과 같은 동맹에 들 수 없음)` }; }
    if (this.allianceCount(to) >= MAX_ALLIANCES) return { ok: false, msg: `${Ko.eunNeun(to.ko)} 이미 동맹이 ${MAX_ALLIANCES}개국입니다.` };
    if (this.askedThisTurn('ally', from, to)) return { ok: false, msg: '이번 턴에 이미 동맹을 요청했습니다. 다음 턴에 다시 할 수 있습니다.' };
    const cost = this.allianceCost(to);
    if (!this.g.canAfford(from, cost)) return { ok: false, msg: '자원이 부족합니다.' };
    const chance = this.allianceChance(from, to);
    this.markAsked('ally', from, to);
    this.g.pay(from, cost);
    if (this.g.roll100() < chance) { this.formAlliance(from, to); return { ok: true, msg: `${Ko.iGa(to.ko)} 동맹을 받아들였습니다.` }; }
    this.changeRel(from, to, -5);
    return { ok: true, msg: `${Ko.iGa(to.ko)} 동맹 요청을 거절했습니다. (확률 ${chance}%)` };
  }
  askedThisTurn(kind, from, to) { return this.asked.get(`${kind}:${from.id}:${to.id}`) === this.g.turn; }
  markAsked(kind, from, to) { this.asked.set(`${kind}:${from.id}:${to.id}`, this.g.turn); }
  // 전쟁 참가 요청이 안 되는 까닭(되면 null)
  joinWarBlock(from, to) {
    const mine = this.enemiesOf(from);
    if (!mine.length) return '함께 싸울 적이 없습니다(먼저 선전포고)';
    const why = mine.filter(e => e !== to).map(e => this.atWar(to, e) ? `이미 ${e.ko}와(과) 전쟁 중` : this.allied(to, e) ? `${e.ko}와(과)도 동맹이라 불가` : this.truceLeft(to, e) ? `${e.ko}와(과) 종전한 지 얼마 안 됨(${this.truceLeft(to, e)}턴)` : null).filter(Boolean);
    return this.joinWarTargets(from, to).length ? null : why.join(', ') || '함께 싸울 적이 없습니다';
  }
  joinWarTargets(from, to) {
    return this.enemiesOf(from).filter(e => e !== to && !this.friendly(to, e) && !this.atWar(to, e) && this.truceLeft(to, e) === 0);
  }
  requestJoinWar(from, to) {
    if (this.atWar(from, to)) return { ok: false, msg: '전쟁 중인 나라입니다.' };
    const targets = this.joinWarTargets(from, to);
    if (!targets.length) return { ok: false, msg: this.joinWarBlock(from, to) || '함께 싸울 적이 없습니다.' };
    if (this.askedThisTurn('join', from, to)) return { ok: false, msg: '이번 턴에 이미 참전을 요청했습니다. 다음 턴에 다시 할 수 있습니다.' };
    const cost = this.joinWarCost(to);
    if (!this.g.canAfford(from, cost)) return { ok: false, msg: '자원이 부족합니다.' };
    const chance = this.joinWarChance(from, to);
    this.markAsked('join', from, to);
    this.g.pay(from, cost);
    if (this.g.roll100() < chance) {
      for (const e of targets) this.startWar(to, e, true);
      this.changeRel(from, to, 10);
      return { ok: true, msg: `${Ko.iGa(to.ko)} 참전했습니다: ${targets.map(n => n.ko).join(', ')}` };
    }
    this.changeRel(from, to, -5);
    return { ok: true, msg: `${Ko.iGa(to.ko)} 참전을 거절했습니다. (확률 ${chance}%)` };
  }
  // 상대가 불리할 때: 자원(종류는 우리가 고름)을 받으며 종전
  canDemand(from, to) { return this.atWar(from, to) && this.g.strength(from) + 1 >= DEMAND_RATIO * (this.g.strength(to) + 1); }
  // 우리가 강할수록 더 많이 받아 냄: 1.5배일 때 기본 비율, 3배면 두 배, 6배 이상이면 세 배(최대 상대 보유량 전부)
  demandMult(from, to) { const r = (this.g.strength(from) + 1) / ((this.g.strength(to) + 1) * DEMAND_RATIO); return Math.max(1, Math.min(3, 1 + Math.log2(Math.max(1, r)))); }
  demandShare(from, to, lv) { return Math.min(1, (DEMAND_SHARE[lv] ?? DEMAND_SHARE[0]) * this.demandMult(from, to)); }
  demandFor(to, res, lv, from = this.g.player) { return { [res]: Math.max(1, Math.round((to.res[res] || 0) * this.demandShare(from, to, lv))) }; }
  demandChance(from, to, lv) { return clampChance(this.peaceChance(from, to) - (DEMAND_PENALTY[lv] ?? DEMAND_PENALTY[0])); }
  demandPeace(from, to, res, lv) {
    if (!this.atWar(from, to)) return { ok: false, msg: '전쟁 중이 아닙니다.' };
    if (!RES.includes(res)) return { ok: false, msg: '받을 자원을 고르세요.' };
    const len = this.g.turn - (this.warStart.get(this.key(from, to)) || this.g.turn);
    if (len < 2) return { ok: false, msg: '전쟁을 시작한 지 얼마 안 되어 종전할 수 없습니다. (2턴 뒤부터)' };
    if (!this.canDemand(from, to)) return { ok: false, msg: `상대보다 군사력이 ${DEMAND_RATIO}배 이상일 때만 배상을 요구할 수 있습니다.` };
    if (this.askedThisTurn('peace', from, to)) return { ok: false, msg: '이번 턴에 이미 종전을 제안했습니다. 다음 턴에 다시 할 수 있습니다.' };
    const chance = this.demandChance(from, to, lv), want = this.demandFor(to, res, lv, from);
    this.markAsked('peace', from, to);
    if (this.g.roll100() < chance) {
      this.payTribute(to, from, want);
      this.makePeace(from, to);
      this.g.log('tribute', `${Ko.iGa(to.ko)} ${from.ko}에 ${costText(want)}을(를) 배상하고 종전했습니다.`, { a: to.id, b: from.id });
      return { ok: true, accepted: true, msg: `${Ko.iGa(to.ko)} 배상 요구를 받아들였습니다. ${costText(want)}을(를) 받았습니다. 이제 중립이고 ${TRUCE_TURNS}턴 동안 다시 선전포고할 수 없습니다.` };
    }
    this.changeRel(from, to, -5);
    return { ok: true, msg: `${Ko.iGa(to.ko)} 배상 요구를 거절했습니다. (확률 ${chance}%)` };
  }
  requestPeace(from, to, lv = 0) {
    if (!this.atWar(from, to)) return { ok: false, msg: '전쟁 중이 아닙니다.' };
    const len = this.g.turn - (this.warStart.get(this.key(from, to)) || this.g.turn);
    if (len < 2) return { ok: false, msg: '전쟁을 시작한 지 얼마 안 되어 종전할 수 없습니다. (2턴 뒤부터)' };
    if (this.askedThisTurn('peace', from, to)) return { ok: false, msg: '이번 턴에 이미 종전을 제안했습니다. 다음 턴에 다시 할 수 있습니다.' };
    let chance = this.peaceChance(from, to, lv);
    // 이기고 있는 AI는 전쟁 초반에 쉽게 종전해 주지 않음
    if (to !== this.g.player && this.g.strength(to) > 1.5 * this.g.strength(from) && len < 12) chance = Math.round(chance / 2);
    const tribute = this.tributeFor(from, lv);
    this.markAsked('peace', from, to);
    this.payTribute(from, to, tribute); // 자원은 먼저 보냄(거절당해도 돌려받지 못함)
    if (this.g.roll100() < chance) {
      this.makePeace(from, to);
      const paid = lv ? ` ${costText(tribute)}을(를) 주었습니다.` : '';
      if (lv) this.g.log('tribute', `${Ko.iGa(from.ko)} ${to.ko}에 ${costText(tribute)}을(를) 주고 종전했습니다.`, { a: from.id, b: to.id });
      return { ok: true, accepted: true, msg: `${Ko.iGa(to.ko)} 종전을 받아들였습니다.${paid} 이제 중립이고 ${TRUCE_TURNS}턴 동안 다시 선전포고할 수 없습니다. 서로의 땅에 있던 부대는 몇 턴에 걸쳐 빠져나갑니다.` };
    }
    if (lv) this.changeRel(from, to, 5);
    return { ok: true, msg: `${Ko.iGa(to.ko)} 종전을 거절했습니다. (확률 ${chance}%)${lv ? ` 먼저 보낸 ${costText(tribute)}은(는) 돌려받지 못합니다.` : ''}` };
  }
}
const CEASEFIRE_TURNS = 5;
// 배상 요구 종전: 우리가 이만큼 더 강해야 요구할 수 있음. 정도별 상대 보유량 비율과 확률 감소
const DEMAND_RATIO = 1.5;
const DEMAND_SHARE = [0.15, 0.3, 0.5];
const DEMAND_PENALTY = [10, 20, 35];
const DEMAND_KO = ['조금', '보통', '많이'];
const TRIBUTE_SHARE = [0, 0.15, 0.3, 0.5];
const TRIBUTE_BONUS = [0, 15, 30, 50];
const TRIBUTE_KO = ['없음', '조금', '보통', '많이'];
function costText(c) { return RES.filter(r => c[r]).map(r => `${RES_KO[r]} ${c[r]}`).join(', ') || '무료'; }
function clampChance(c) { return Math.max(0, Math.min(95, c)); }

// ---------- 부대 중첩(생산할 때 1~4개를 겹쳐 한 부대로) ----------
// 비용·체력·공격·방어는 개수만큼 곱하고, 이동과 사거리는 그대로입니다.
// 도시마다 들어오는 돈(도시 레벨 1~5). 땅과 도시가 많은 나라일수록 돈이 많음
const CITY_MONEY = [8, 14, 22, 32, 45];
function cityMoney(lv) { return CITY_MONEY[Math.max(1, Math.min(5, lv | 0)) - 1]; }
// 부대 수 제한: 도시 레벨 1당 6. 겹친 부대는 개수만큼, 마지막 단계 부대는 2배로 셈
const UNITS_PER_CITY_LEVEL = 6;
function unitSlots(t, n) { return (n || 1) * (t.top ? 2 : 1); }
const MAX_STACK = 4;
function clampStack(n) { return Math.max(1, Math.min(MAX_STACK, n | 0 || 1)); }
function stackCost(cost, n) { const c = {}; for (const r of RES) if (cost[r]) c[r] = cost[r] * n; return c; }
function setStack(u, n) {
  const keepRatio = u.maxHp ? u.hp / u.maxHp : 1;
  u.n = clampStack(n);
  u.maxHp = Math.round(u.type.hp * u.n * (u.hpMul || 1)); u.atk = u.type.atk * u.n; u.def = u.type.def * u.n;
  u.hp = Math.max(1, Math.round(u.maxHp * keepRatio));
}
