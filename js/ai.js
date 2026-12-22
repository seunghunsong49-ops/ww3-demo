// 다른 나라 AI(체험판용으로 줄인 판). Unity 쪽 AiDirector의 큰 흐름만 따릅니다:
// 처음 10턴은 플레이어를 건드리지 않고, 전쟁 전에 경고하고, 전쟁 중인 나라만 군대를 움직입니다.
'use strict';

const AI_SET = {
  playerGraceTurns: 10, warnTurns: 2, firstThreatTurn: 8, threatGap: 14, threatChance: 0.2,
  minWarTurn: 3, warStrengthRatio: 1.3, maxWorldConflicts: 10, initialRivalries: 3, rivalryChance: 0.25,
  stalemateTurns: 6, minWarLength: 8, calmRelation: 10,
  peaceBuildChance: 0.3, warBuilds: 2, reserveMoney: 150, factoryUpgradeChance: 0.06,
  coastWarnAfter: 2, coastWarnTurns: 2, expandChance: 0.06,
  playerAllianceOfferChance: 0.06, amphibiousShare: 0.35, playerPeaceOfferChance: 0.15,
};
// 정복 모드: 유예가 짧고, 세계 곳곳에서 전쟁이 더 자주 일어납니다.
const AI_BASE = Object.assign({}, AI_SET);
const AI_CONQUEST = {
  playerGraceTurns: 4, firstThreatTurn: 3, threatGap: 8, threatChance: 0.35, minWarTurn: 1,
  maxWorldConflicts: 30, initialRivalries: 6, rivalryChance: 0.4, expandChance: 0.12, warBuilds: 3, playerPeaceOfferChance: 0.08,
};
const MODE_GOAL = { campaign: 10, conquest: 25 };
// 정복 모드 난이도: AI 수입 배율, 우리 시작 자원 배율, AI 설정, 승리 보상(명예메달)
const CONQ_DIFFS = [
  { key: 'easy', ko: '쉬움', medals: 1000, aiInc: 0.8, startRes: 1.5, ai: { playerGraceTurns: 8, threatChance: 0.25 } },
  { key: 'normal', ko: '보통', medals: 3000, aiInc: 1.0, startRes: 1, ai: {} },
  { key: 'hard', ko: '어려움', stackUp: 1, medals: 5000, aiInc: 1.25, startRes: 1, ai: { playerGraceTurns: 2, threatChance: 0.5, threatGap: 6 } },
  { key: 'hell', ko: '지옥', stackUp: 1, medals: 7000, aiInc: 1.4, startRes: 0.8, ai: { playerGraceTurns: 1, threatChance: 0.6, threatGap: 5, firstThreatTurn: 2 }, random: true },
];

class AI {
  constructor(g) {
    this.g = g;
    Object.assign(AI_SET, AI_BASE, g.mode === 'conquest' ? AI_CONQUEST : {}, g.mode === 'conquest' && g.cdiff != null ? CONQ_DIFFS[g.cdiff].ai : {});
    this.warnings = []; // {by, turn}
    this.lastThreat = -99;
    this.rivals = [];
    this.neighbors = this.computeNeighbors();
  }

  computeNeighbors() {
    const m = this.g.map;
    const sets = this.g.nations.map(() => new Set());
    for (let i = 0; i < m.terrain.length; i++) {
      const a = m.country[i];
      if (a < 0 || !m.isLand(i)) continue;
      for (let d = 0; d < 6; d++) {
        const j = m.neighbor(i, d);
        if (j < 0 || !m.isLand(j)) continue;
        const b = m.country[j];
        if (b >= 0 && b !== a) sets[a].add(b);
      }
    }
    // 바다 건너 이웃: 해안에서 바다로 7칸 안에 닿는 다른 나라 땅
    this.seaNeighbors = this.g.nations.map(() => new Set());
    for (let i = 0; i < m.terrain.length; i++) {
      const a = m.country[i];
      if (a < 0 || !m.isLand(i)) continue;
      let coast = false;
      for (let d = 0; d < 6; d++) { const j = m.neighbor(i, d); if (j >= 0 && m.isSea(j)) { coast = true; break; } }
      if (!coast) continue;
      let frontier = [i]; const seen = new Set([i]);
      for (let step = 0; step < 7 && frontier.length; step++) {
        const next = [];
        for (const c of frontier) for (let d = 0; d < 6; d++) {
          const j = m.neighbor(c, d);
          if (j < 0 || seen.has(j)) continue;
          seen.add(j);
          if (m.isSea(j)) next.push(j);
          else if (step > 0) { const b = m.country[j]; if (b >= 0 && b !== a && !sets[a].has(b)) this.seaNeighbors[a].add(b); }
        }
        frontier = next;
      }
    }
    return sets;
  }
  seaNeighborsOf(n) { return [...(this.seaNeighbors[n.id] || [])].map(id => this.g.nations[id]).filter(x => !x.elim); }
  neighborsOf(n) { return [...this.neighbors[n.id]].map(id => this.g.nations[id]).filter(x => !x.elim); }

  pick(arr) { return arr.length ? arr[Math.floor(this.g.rand() * arr.length)] : null; }
  pickWeighted(arr, w) {
    if (!arr.length) return null;
    const ws = arr.map(w), tot = ws.reduce((a, b) => a + b, 0);
    let r = this.g.rand() * tot;
    for (let i = 0; i < arr.length; i++) { r -= ws[i]; if (r <= 0) return arr[i]; }
    return arr[arr.length - 1];
  }

  // 게임 시작 때 이웃 AI 나라끼리 몇 군데 분쟁을 만들어 둡니다(세계가 살아 있도록).
  initialRivalries() {
    const g = this.g;
    let made = 0, tries = 0;
    while (made < AI_SET.initialRivalries && tries++ < 300) {
      const a = this.pick(g.nations.filter(n => !n.elim && n !== g.player && n.cityCount > 0));
      const b = a && this.pick(this.neighborsOf(a).filter(n => n !== g.player));
      if (!a || !b || g.dip.atWar(a, b)) continue;
      if (this.neighbors[g.player.id].has(a.id) || this.neighbors[g.player.id].has(b.id)) continue;
      g.dip.changeRel(a, b, -60);
      this.rivals.push([a, b]);
      made++;
    }
  }

  runTurn() {
    this.diplomacy();
    for (const n of this.g.nations) {
      if (n.elim || n === this.g.player) continue;
      this.produce(n);
      this.g.autoAssignGenerals(n);
      this.navy(n);
      this.military(n);
      this.air(n);
    }
  }
  // 공항: 전쟁 중이면 연구하고, 가끔 폭격기를 띄움(일회용이라 돈이 넉넉할 때만)
  air(n) {
    const g = this.g, d = g.dip;
    if (!d.activeEnemiesOf(n).length) return;
    const cities = g.map.cities.filter(c => g.cityOwner[c.id] === n.id && (g.cs(c).lv.airfield || 0) >= 2);
    for (const c of cities) {
      for (const k of AIR_STRIKE) if (!g.airResearched(n, k) && n.res.money > AIR[k].research.money + AI_SET.reserveMoney * 2 && !g.canAirResearch(n, c, k)) { g.tryAirResearch(n, c, k); break; }
      if (g.rand() > 0.35) continue;
      const kind = [...AIR_STRIKE].reverse().find(k => !g.canBomb(n, c, k) && n.res.money >= AIR[k].cost.money + AI_SET.reserveMoney);
      if (!kind) continue;
      const ts = g.bombTargets(n, c, kind); if (!ts.length) continue;
      let best = -1, bs = -1e9;
      for (const t of ts) { const e = g.unitAt.get(t); const sc = e ? 1000 - e.hp + (e.owner === g.player ? 50 : 0) : 100; if (sc > bs) { bs = sc; best = t; } }
      const r = g.tryBomb(n, c, kind, best);
      if (r.ok && r.defender && r.defender.owner === g.player) g.log('air', `${n.ko} ${AIR[kind].ko}가 우리 ${r.defender.type.ko}을(를) 공격했습니다 (피해 ${r.damage}${r.killed ? ', 격파' : ''}).`, { a: n.id, b: g.player.id, player: true });
    }
  }


  // ---------- 외교 ----------
  diplomacy() {
    const g = this.g, d = g.dip, P = g.player;
    // 1) AI끼리 전쟁
    const aiWars = [...d.war].length;
    // 1-0) 강대국의 팽창: 전쟁이 없는 강대국은 약한 이웃(바다 건너 포함)을 노림
    if (g.turn >= AI_SET.minWarTurn) {
      const big = g.nations.filter(n => !n.elim && n !== P && n.cityCount > 0).sort((x, y) => g.strength(y) - g.strength(x)).slice(0, 12);
      for (const a of big) {
        if (d.activeEnemiesOf(a).length || g.rand() >= AI_SET.expandChance) continue;
        const sa = g.strength(a) + 1;
        const cands = this.neighborsOf(a).concat(this.seaNeighborsOf(a)).filter(b => b !== P && !b.elim && !d.atWar(a, b) && !d.allied(a, b) && d.truceLeft(a, b) === 0 && sa > 1.5 * (g.strength(b) + 1) && d.rel(a, b) < 30);
        // 도시가 많고 약할수록 노림
        const b = cands.sort((x, y) => (y.cityCount / (g.strength(y) + 1)) - (x.cityCount / (g.strength(x) + 1)))[0];
        if (b) d.declareWar(a, b);
      }
    }
    for (let tries = 0; tries < 2; tries++)
    if (g.turn >= AI_SET.minWarTurn && [...d.war].length < AI_SET.maxWorldConflicts && g.rand() < AI_SET.rivalryChance) {
      const pool = g.nations.filter(n => !n.elim && n !== P && n.cityCount > 0);
      const a = this.pickWeighted(pool, n => Math.pow(g.strength(n) + 5, 0.6)); // 센 나라가 더 자주 전쟁을 일으킴
      const near = a ? this.neighborsOf(a).concat(g.rand() < 0.35 || !this.neighborsOf(a).length ? this.seaNeighborsOf(a) : []) : [];
      const cands = a ? near.filter(b => b !== P && !d.atWar(a, b) && !d.allied(a, b) && d.truceLeft(a, b) === 0) : [];
      const b = this.pick(cands);
      if (b && (g.strength(a) + 1) > AI_SET.warStrengthRatio * (g.strength(b) + 1) && d.rel(a, b) < 20) d.declareWar(a, b);
    }
    if (g.turn >= AI_SET.minWarTurn)
      for (const [a, b] of this.rivals.slice())
        if (g.rand() < 0.3) { this.rivals.splice(this.rivals.indexOf(this.rivals.find(r => r[0] === a && r[1] === b)), 1); if (!a.elim && !b.elim && !d.atWar(a, b)) d.declareWar(a, b); }
    // 2) 오래 끌고 싸움이 없는 전쟁은 종전
    for (const k of [...d.war]) {
      const a = g.nations[Math.floor(k / 1000)], b = g.nations[k % 1000];
      if (a === P || b === P) continue;
      const len = g.turn - (d.warStart.get(k) || g.turn);
      const quiet = g.turn - (d.lastCombat.get(k) || g.turn);
      if (len >= AI_SET.minWarLength && quiet >= AI_SET.stalemateTurns && g.rand() < 0.5) { d.makePeace(a, b); continue; }
      // 밀리는 쪽은 자원을 주고 종전을 청함(더 밀릴수록 더 많이 줌)
      if (len >= 3 && g.rand() < 0.3) {
        const sa = g.strength(a) + 1, sb = g.strength(b) + 1;
        const [lo, hi, r] = sa < sb ? [a, b, sa / sb] : [b, a, sb / sa];
        if (r < 0.65) d.requestPeace(lo, hi, this.tributeLevel(r)); // 종전(자원 지급)
        else if (r < 0.9 && !d.cfLeft(a, b) && g.rand() < 0.3) d.requestCeasefire(lo, hi); // 조금 밀리면 휴전으로 숨 돌리기
      }
    }
    // 2-1) 해안 감시: 남의 배가 우리 해안에 붙어 머물면 경고하고, 무시하면 선전포고
    this.coastWatch();
    // 3) 플레이어에 대한 경고와 선전포고
    for (const w of this.warnings.slice()) {
      if (g.turn < w.turn) continue;
      this.warnings.splice(this.warnings.indexOf(w), 1);
      if (w.by.elim || d.atWar(w.by, P) || d.allied(w.by, P)) continue;
      if (d.rel(w.by, P) >= AI_SET.calmRelation) { g.log('calm', `${Ko.iGa(w.by.ko)} 국경의 군대를 물렸습니다. (관계가 좋아져 전쟁을 피했습니다)`, { a: w.by.id, b: P.id, player: true }); continue; }
      d.declareWar(w.by, P);
    }
    const aiWarsOnPlayer = d.enemiesOf(P).length;
    if (g.turn >= Math.max(AI_SET.firstThreatTurn, AI_SET.playerGraceTurns - AI_SET.warnTurns) && g.turn - this.lastThreat >= AI_SET.threatGap
      && aiWarsOnPlayer === 0 && !this.warnings.length && g.rand() < AI_SET.threatChance) {
      const ps = g.strength(P) + 1;
      const cands = this.neighborsOf(P).filter(n => !d.allied(n, P) && d.truceLeft(n, P) === 0 && d.rel(n, P) < AI_SET.calmRelation && g.strength(n) + 1 > ps * 0.6);
      const by = this.pick(cands);
      if (by) {
        this.lastThreat = g.turn;
        this.warnings.push({ by, turn: g.turn + AI_SET.warnTurns });
        d.changeRel(by, P, -20);
        g.log('warn', `${Ko.iGa(by.ko)} 국경에 군대를 모으고 있습니다. ${AI_SET.warnTurns}턴 안에 관계를 ${AI_SET.calmRelation} 이상으로 올리지 않으면(원조 등) 침공할 수 있습니다.`, { a: by.id, b: P.id, player: true });
      }
    }
    // 4) 플레이어에게 오는 제안
    g.offers = (g.pendingOffers || []).filter(o => g.dip.allied(g.nations[o.from], P) && !g.dip.atWar(P, g.nations[o.vs])); g.pendingOffers = [];
    for (const e of d.enemiesOf(P)) {
      const len = g.turn - (d.warStart.get(d.key(e, P)) || g.turn);
      const r = (g.strength(e) + 1) / (g.strength(P) + 1);
      if (len >= 3 && r < 0.8 && g.rand() < AI_SET.playerPeaceOfferChance * (r < 0.5 ? 2.5 : 1)) {
        const lv = r < 0.65 ? this.tributeLevel(r) : 0; // 밀리면 자원을 주겠다고 함
        const tribute = lv ? d.tributeFor(e, lv) : null;
        g.offers.push(Object.assign({ type: 'peace', from: e.id }, tribute ? { tribute } : {}));
      } else if (len >= 3 && r < 1 && !d.cfLeft(e, P) && g.rand() < AI_SET.playerPeaceOfferChance) g.offers.push({ type: 'ceasefire', from: e.id });
    }
    if (g.turn >= 4 && d.allianceCount(P) < MAX_ALLIANCES && g.rand() < AI_SET.playerAllianceOfferChance) {
      const myEnemies = d.enemiesOf(P);
      const cands = g.nations.filter(n => !n.elim && n !== P && !d.atWar(n, P) && !d.allied(n, P) && !d.allianceConflict(n, P) && d.allianceCount(n) < MAX_ALLIANCES
        && (d.rel(n, P) >= 10 || myEnemies.some(e => d.atWar(n, e))));
      const n = this.pick(cands);
      if (n) g.offers.push({ type: 'alliance', from: n.id });
    }
    // 4-0) AI 동맹국이 전쟁 중이면 플레이어에게 참전을 요청
    for (const A of d.alliesOf(P)) {
      if (A.elim || g.rand() >= 0.25) continue;
      const foes = d.activeEnemiesOf(A).filter(e => e !== P && !d.atWar(P, e) && !d.allied(P, e) && d.truceLeft(P, e) === 0);
      const e = this.pick(foes);
      if (e && !g.offers.some(o => o.type === 'joinwar' && o.from === A.id)) g.offers.push({ type: 'joinwar', from: A.id, vs: e.id });
    }
    // 4-1) 한 나라와 둘 이상이 싸우면, 같은 적을 둔 나라끼리 확률적으로 동맹
    for (const a of g.nations) {
      if (a.elim) continue;
      const foes = d.enemiesOf(a);
      if (foes.length < 2) continue;
      for (let i = 0; i < foes.length; i++) for (let j = i + 1; j < foes.length; j++) {
        const x = foes[i], y = foes[j];
        if (x.elim || y.elim || d.allied(x, y) || d.atWar(x, y) || d.allianceConflict(x, y)) continue;
        if (d.allianceCount(x) >= MAX_ALLIANCES || d.allianceCount(y) >= MAX_ALLIANCES) continue;
        if (x === P || y === P) { // 플레이어에게는 제안으로
          const other = x === P ? y : x;
          if (g.rand() < 0.3 && !g.offers.some(o => o.from === other.id)) {
            g.offers.push({ type: 'alliance', from: other.id, vs: a.id });
          }
        } else if (g.rand() < 0.25) d.formAlliance(x, y);
      }
    }
    // 5) AI끼리 동맹(같은 적이 있으면)
    if (g.rand() < 0.15) {
      const a = this.pick(g.nations.filter(n => !n.elim && n !== P && d.enemiesOf(n).length));
      if (a) {
        const foes = d.enemiesOf(a);
        const b = this.pick(g.nations.filter(n => n !== a && n !== P && !n.elim && foes.some(f => d.atWar(n, f)) && !d.allied(a, n)));
        if (b) d.formAlliance(a, b);
      }
    }
  }

  // ---------- 생산 ----------
  produce(n) {
    const g = this.g, d = g.dip;
    const atWar = d.activeEnemiesOf(n).length > 0;
    const base = (g.rules.startForces[n.code] || { units: 1 }).units;
    let army = 0; for (const u of g.units) if (u.owner === n) army++;
    const cap = Math.ceil(base * (atWar ? 2.2 : 1.3)) + 2 + Math.floor(n.cityCount * (atWar ? 1 : 0.4)); // 도시가 많은 강대국은 군대도 더 큼(부대 수 한도 안에서)
    if (army >= cap) return;
    if (!atWar && g.rand() > AI_SET.peaceBuildChance) return;
    // 공장 올리기
    const cities = g.map.cities.filter(c => g.cityOwner[c.id] === n.id);
    if (!cities.length) return;
    // 돈이 넉넉하면 공장을 올립니다(도시가 많은 부자 나라일수록 자주). 수도 먼저, 다음은 아무 도시나
    if (n.res.money > 900 && g.rand() < AI_SET.factoryUpgradeChance * (n.res.money > 3000 ? 3 : 1)) {
      const capOk = n.capital && g.cityOwner[n.capital.id] === n.id;
      if (!(capOk && !g.tryUpgrade(n, n.capital, 'factory'))) {
        const c = cities[Math.floor(g.rand() * cities.length)];
        if (g.canUpgrade(n, c, 'city_level') === null && g.cs(c).lv.factory >= g.cs(c).lv.city_level) g.tryUpgrade(n, c, 'city_level');
        else g.tryUpgrade(n, c, 'factory');
      }
    }
    let order = cities;
    if (atWar) {
      const foes = d.activeEnemiesOf(n);
      const foeCities = g.map.cities.filter(c => foes.some(f => g.cityOwner[c.id] === f.id));
      const near = c => { let b = 1e9; for (const f of foeCities) b = Math.min(b, g.map.distance(c.cell, f.cell)); return b; };
      order = cities.map(c => [c, near(c)]).sort((a, b) => a[1] - b[1]).map(x => x[0]);
    } else order = cities.slice().sort(() => g.rand() - 0.5);
    let builds = (atWar ? AI_SET.warBuilds : 1) + Math.floor(cities.length / 15); // 도시가 많으면 한 턴에 더 많이 생산
    for (const city of order) {
      if (builds <= 0) break;
      const types = g.rules.unitTypes.filter(t => !t.naval && !g.canProduce(n, city, t, false)
        && g.canAfford(n, Object.assign({}, t.cost, { money: (t.cost.money || 0) + AI_SET.reserveMoney })));
      if (!types.length) continue;
      types.sort((a, b) => (b.atk + b.def + b.hp / 4) - (a.atk + a.def + a.hp / 4));
      const t = types[Math.floor(g.rand() * Math.min(2, types.length))];
      // 자원이 넉넉하면 겹쳐서 만듭니다(평소 3개, 전쟁 중 4개까지).
      let k = 1;
      for (let s = atWar ? 4 : 3; s > 1; s--)
        if (g.canAfford(n, Object.assign(stackCost(t.cost, s), { money: (t.cost.money || 0) * s + AI_SET.reserveMoney * 2 }))) { k = s; break; }
      if (g.tryProduce(n, city, t, k).ok) builds--;
    }
  }

  tributeLevel(ratio) { return ratio < 0.3 ? 3 : ratio < 0.45 ? 2 : 1; }

  coastWatch() {
    const g = this.g, d = g.dip, m = g.map, P = g.player;
    if (!this.coast) this.coast = new Map();
    const seen = new Set();
    for (const u of g.units) {
      if (!(u.type.naval || u.embarked) || !m.isSea(u.cell)) continue;
      const X = u.owner, near = new Set();
      let home = false;
      for (const c of m.neighbors(u.cell)) {
        if (!m.isLand(c)) continue;
        const o = m.country[c];
        if (o === X.id || (o >= 0 && d.friendly(X, g.nations[o]))) { home = true; break; }
        if (o >= 0) near.add(o);
      }
      if (home) continue; // 자기 나라·동맹국 앞바다는 괜찮음(옆에 다른 나라 해안이 있어도)
      for (const id of near) {
        const N = g.nations[id];
        if (!N || N.elim || N === P || N === X || d.atWar(N, X) || d.friendly(N, X)) continue;
        seen.add(N.id * 1000 + X.id);
      }
    }
    for (const k of [...this.coast.keys()]) if (!seen.has(k)) {
      const w = this.coast.get(k); this.coast.delete(k);
      const N = g.nations[(k / 1000) | 0], X = g.nations[k % 1000];
      if (w.warned && X === P && !N.elim) g.log('calm', `${N.ko} 해안에서 우리 배가 물러나 ${Ko.iGa(N.ko)} 경고를 거두었습니다.`, { a: N.id, b: P.id, player: true });
    }
    for (const k of seen) {
      const N = g.nations[(k / 1000) | 0], X = g.nations[k % 1000];
      const w = this.coast.get(k) || { t: 0, warned: 0 };
      w.t++; this.coast.set(k, w);
      if (!w.warned && w.t >= AI_SET.coastWarnAfter) {
        w.warned = g.turn;
        d.changeRel(N, X, -15);
        g.log('warn', `${Ko.iGa(N.ko)} 자기 해안 가까이 머무는 ${X.ko}${X === P ? '(우리)' : ''} 배에 경고했습니다. ${AI_SET.coastWarnTurns}턴 안에 물러나지 않으면 선전포고합니다.`, { a: N.id, b: X.id, player: X === P });
      } else if (w.warned && g.turn - w.warned >= AI_SET.coastWarnTurns && d.truceLeft(N, X) === 0) {
        this.coast.delete(k);
        d.declareWar(N, X);
        g.log('warn', `${N.ko}의 선전포고 이유: ${X.ko}${X === P ? '(우리)' : ''} 배가 경고를 무시하고 해안에 머물렀습니다.`, { a: N.id, b: X.id, player: X === P });
      }
    }
  }

  // ---------- 해군: 연구, 항구 올리기, 함정 생산 ----------
  navy(n) {
    const g = this.g, d = g.dip;
    const ports = g.rules.ports.filter(p => g.portOwner(p) === n);
    if (!ports.length) return;
    const navalTypes = g.rules.unitTypes.filter(t => t.naval);
    const reserve = AI_SET.reserveMoney;
    const plus = (cost, k = 1) => Object.assign(stackCost(cost, k), { money: (cost.money || 0) * k + reserve });
    const maxLv = Math.max(...ports.map(p => g.portLevel[p.id]));
    const best = ports.reduce((a, p) => g.portLevel[p.id] > g.portLevel[a.id] ? p : a, ports[0]);
    // 연구: 아직 안 한 것 중 항구 레벨로 되는 가장 낮은 단계
    if (n.res.money > 500 && g.rand() < 0.3) {
      const t = navalTypes.filter(t => !g.isResearched(n, t) && t.portTier <= maxLv).sort((a, b) => a.portTier - b.portTier)[0];
      if (t && g.canAfford(n, plus(t.research))) g.tryResearch(n, best, t);
    }
    // 항구 올리기(돈이 넉넉할 때)
    if (n.res.money > 1500 && g.rand() < 0.1) {
      const p = ports[Math.floor(g.rand() * ports.length)];
      if (!g.canUpgradePort(n, p, false) && g.canAfford(n, plus(g.portUpgradeCost(p)))) g.tryUpgradePort(n, p);
    }
    // 함정 생산: 전쟁 중이면 군대의 약 1/4, 평화 때는 조금만
    const foes = d.activeEnemiesOf(n), atWar = foes.length > 0;
    let army = 0, fleet = 0;
    for (const u of g.units) if (u.owner === n) { if (u.type.naval) fleet++; else army++; }
    // 바다 건너 적(섬 등)과 싸우면 함정을 더 많이(군대의 절반까지) 만들어 상륙할 자리를 엶
    const landNb = new Set(this.neighbors[n.id]);
    const overseas = foes.some(f => !landNb.has(f.id));
    const cap = Math.max(atWar ? (overseas ? 4 : 2) : 1, Math.round(army * (atWar ? (overseas ? 0.5 : 0.25) : 0.1)));
    if (fleet >= cap || (!atWar && g.rand() > AI_SET.peaceBuildChance)) return;
    let order = ports.slice();
    if (atWar) {
      const foeCells = g.map.cities.filter(c => foes.some(f => g.cityOwner[c.id] === f.id)).map(c => c.cell);
      const near = p => { let b = 1e9; for (const c of foeCells) b = Math.min(b, g.map.distance(p.cell, c)); return b; };
      order = ports.map(p => [p, near(p)]).sort((a, b) => a[1] - b[1]).map(x => x[0]);
    } else order.sort(() => g.rand() - 0.5);
    let builds = atWar ? (overseas ? 3 : 2) : 1;
    for (const port of order) {
      if (builds <= 0 || fleet >= cap) break;
      const types = navalTypes.filter(t => !g.canProduceAtPort(n, port, t, false) && g.canAfford(n, plus(t.cost)));
      if (!types.length) continue;
      types.sort((a, b) => b.portTier - a.portTier);
      const t = types[0];
      let k = 1;
      for (let s = atWar ? 3 : 2; s > 1; s--) if (g.canAfford(n, plus(t.cost, s))) { k = s; break; }
      if (g.tryProduceAtPort(n, port, t, k).ok) { builds--; fleet++; }
    }
  }

  // ---------- 군대 ----------
  military(n) {
    const g = this.g, d = g.dip, m = g.map;
    const foes = d.activeEnemiesOf(n);
    if (!foes.length) return;
    const foeIds = new Set(foes.map(f => f.id));
    const targets = [];
    for (const c of m.cities) if (foeIds.has(g.cityOwner[c.id])) targets.push(c.cell);
    for (const u of g.units) if (foeIds.has(u.owner.id) && m.isLand(u.cell)) targets.push(u.cell);
    if (!targets.length) return;
    // 플레이어와 다른 나라를 함께 상대하면 부대를 반반 나눔: 반은 플레이어 쪽, 반은 다른 적 쪽을 먼저 노림
    const pT = new Set(), split = foes.length > 1 && foes.includes(g.player);
    if (split) for (const t of targets) { const c = m.getCity(t), un = g.unitAtCell(t); if ((un && un.owner === g.player) || (c && g.cityOwner[c.id] === g.player.id)) pT.add(t); }
    let curU = null;
    const pen = t => split && curU && !curU.type.naval && pT.has(t) !== (curU.id % 2 === 0) ? 25 : 0;
    const cont = m.continents();
    // 배를 탈 수 있는 항구: 우리 항구와 동맹국 항구
    const ports = g.rules.ports.filter(p => { const o = g.portOwner(p); return o && (o === n || (d.allied(o, n) && !m.getCity(p.cell))); });
    // 함정이 먼저 쏴서 상륙할 자리를 만들고, 수송선은 마지막에 움직임
    const order = u => u.type.naval ? 0 : u.embarked ? 2 : 1;
    const mine = g.units.filter(u => u.owner === n).sort((a, b) => order(a) - order(b));
    let afloat = mine.filter(u => u.embarked).length;
    const seaCap = Math.max(2, Math.round(mine.length * AI_SET.amphibiousShare));
    const nearestOf = (cell, list) => { let best = -1, bd = 1e9; for (const t of list) { const x = m.distance(cell, t) + pen(t); if (x < bd) { bd = x; best = t; } } return [best, bd]; };
    // 갈 수 있는 칸 중 목표에 가장 가까운 칸(filter로 고른 칸만)
    const stepToward = (u, cells, goal, filter, mustImprove) => {
      let best = -1, bs = mustImprove ? m.distance(u.cell, goal) : 1e9;
      for (const [c] of cells) {
        if (!filter(c)) continue;
        const x = m.distance(c, goal);
        if (x < bs || (x === bs && best >= 0 && m.mountain[c] && !m.mountain[best])) { bs = x; best = c; }
      }
      return best;
    };
    for (const u of mine) {
      if (u.dead) continue;
      curU = u;
      this.attackBest(u);
      if (u.dead || u.moves <= 0) continue;
      const { cells } = g.reachable(u);
      let capture = -1;
      for (const [c] of cells) { const city = m.getCity(c); if (city && foeIds.has(g.cityOwner[city.id]) && g.cs(city).hp <= 0) { capture = c; break; } }
      if (capture >= 0) { g.tryMove(u, capture); this.attackBest(u); continue; }

      let dest = -1;
      if (u.type.naval) { // 함정: 가까운 적을 바다로 쫓아감
        const [goal, gd] = nearestOf(u.cell, targets);
        if (gd <= 45) dest = stepToward(u, cells, goal, c => m.isSea(c), true);
      } else if (u.embarked) { // 수송선: 목표 대륙에 내리거나 목표 쪽으로 항해
        const [goal] = nearestOf(u.cell, targets);
        const land = stepToward(u, cells, goal, c => m.isLand(c) && cont[c] === cont[goal], false);
        if (land >= 0) dest = land;
        else {
          // 이번 턴에 못 내리면, 비어 있는 해안 칸 바로 옆 바다로 가서 다음 턴에 상륙
          const beach = c => m.isSea(c) && m.neighbors(c).some(x => m.isLand(x) && cont[x] === cont[goal] && !g.unitAtCell(x) && g.canEnterTerritory(n, x) && !g.isBlockingCity(n, x));
          dest = stepToward(u, cells, goal, beach, false);
        }
        if (dest < 0 && land < 0) { // 해안이 꽉 찼으면: 다친 해안 부대 옆으로 붙어서 격파하고 상륙(상륙 돌격)
          const weak = c => m.isSea(c) && m.neighbors(c).some(x => { const e = g.unitAtCell(x); return e && m.isLand(x) && cont[x] === cont[goal] && g.isEnemy(n, e.owner) && e.hp <= e.maxHp * 0.6 && g.unitDamage(u, e) >= e.hp * 0.7; });
          dest = stepToward(u, cells, goal, weak, false);
        }
        if (dest < 0 && land < 0) { // 내릴 자리가 아예 없으면 적 바로 옆(반격 범위)은 피해서 2칸 밖에서 기다림
          const safe = c => m.isSea(c) && m.distance(c, goal) >= 2 && !m.neighbors(c).some(x => { const e = g.unitAtCell(x); return e && g.isEnemy(n, e.owner); });
          dest = stepToward(u, cells, goal, safe, false);
          if (dest < 0) dest = stepToward(u, cells, goal, c => m.isSea(c), false);
        }
      } else {
        const here = m.getCity(u.cell);
        const sameCont = targets.filter(t => cont[t] === cont[u.cell]);
        const [goal, gd] = nearestOf(u.cell, sameCont);
        const overseas = targets.filter(t => cont[t] !== cont[u.cell]);
        const [og, od] = nearestOf(u.cell, overseas);
        // 바다 건너 목표(섬 등)가 훨씬 가까우면 일부 부대는 배를 타러 감
        const preferSea = og >= 0 && od <= 150 && od < gd * 0.6 && afloat < seaCap && ports.length;
        if (gd <= 30 && !preferSea) { // 같은 대륙: 걸어서
          if (here && g.cityOwner[here.id] === n.id && gd <= 2 && (here.capital || g.rand() < 0.5)) continue; // 지킴
          dest = stepToward(u, cells, goal, c => m.isLand(c), true);
        } else if (afloat < seaCap && ports.length) { // 바다 건너: 항구로 가서 배를 탐
          if (here && here.capital && g.rand() < 0.7) continue; // 수도는 비우지 않음
          const far = og >= 0 ? og : nearestOf(u.cell, targets)[0];
          const fd = og >= 0 ? od : 1e9;
          if (fd > 150) continue;
          const port = g.getPortAt(u.cell);
          if (port && ports.includes(port)) {
            dest = stepToward(u, cells, far, c => m.isSea(c), false);
            if (dest >= 0) afloat++;
          } else {
            const near = ports.filter(p => cont[p.cell] === cont[u.cell] && (!g.unitAtCell(p.cell) || g.unitAtCell(p.cell) === u));
            const [pc, pd] = nearestOf(u.cell, near.map(p => p.cell));
            if (pc >= 0 && pd <= 25) dest = cells.has(pc) ? pc : stepToward(u, cells, pc, c => m.isLand(c), true);
          }
        }
      }
      if (dest >= 0) g.tryMove(u, dest);
      this.attackBest(u);
    }
  }

  attackBest(u) {
    const g = this.g;
    if (u.dead || u.attacked) return;
    const ts = g.attackTargets(u);
    if (!ts.length) return;
    let best = -1, bestScore = -1e9;
    for (const t of ts) {
      const e = g.unitAtCell(t);
      let s;
      if (e) {
        const dmg = g.unitDamage(u, e);
        s = dmg / e.maxHp + (dmg >= e.hp ? 2 : 0) + 0.5 * (1 - e.hp / e.maxHp); // 다친 부대를 몰아서 침
        if (dmg < e.hp && g.map.distance(e.cell, u.cell) <= g.rangeOf(e)) s -= g.counterDamage(e, u) / u.hp;
        if (e.owner === g.player) s += 0.1;
        // 플레이어와 다른 나라를 함께 상대할 때: 반은 플레이어 쪽, 반은 다른 적 쪽을 먼저 침
        if (g.dip.atWar(u.owner, g.player) && g.dip.enemiesOf(u.owner).length > 1) s += ((e.owner === g.player) === (u.id % 2 === 0)) ? 0.4 : 0;
        const ec = g.map.getCity(t);
        if (ec && g.cs(ec).hp > 0) s += 0.4; // 도시 위 부대를 치면 도시도 깎임
      } else {
        const city = g.map.getCity(t), cs = g.cs(city);
        s = 0.8 + (1 - cs.hp / cs.maxHp) + (city.capital ? 0.3 : 0);
      }
      if (s > bestScore) { bestScore = s; best = t; }
    }
    // 수송선 위 부대는 함정이 깎아 둔(체력 절반 이하) 적이면 반격을 감수하고 같이 침
    let limit = -0.2;
    if (u.embarked && best >= 0) { const e = g.unitAtCell(best); if (e && (e.hp <= e.maxHp * 0.5 || g.unitDamage(u, e) >= e.hp)) limit = -0.9; }
    if (best < 0 || bestScore < limit) return;
    const r = g.tryAttack(u, best);
    if (r.ok && r.defNation === g.player) {
      g.playerHits = g.playerHits || [];
      g.playerHits.push({ by: u.owner.id, target: best, dmg: r.damage, killed: !!r.killed, city: r.city ? r.city.ko : null, unit: r.defender ? r.defender.type.ko : null, lostAttacker: !!r.lost });
    }
    if (r.ok && r.splash) for (const x of r.splash) if (x.unit.owner === g.player) {
      g.playerHits = g.playerHits || [];
      g.playerHits.push({ by: u.owner.id, target: x.cell, dmg: x.dmg, killed: x.killed, city: null, unit: x.unit.type.ko });
    }
    if (r.ok) g.recentFx = (g.recentFx || []).concat([{ from: r.from, target: best, dmg: r.damage, owner: u.owner.id }]);
  }
}
