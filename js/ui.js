// 화면 UI와 게임 진행.
'use strict';

const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const SAVE_KEY = 'ww3-demo-save-v1'; // 정복 저장
const BSAVE_KEY = 'ww3-battle-save-v1'; // 캠페인 전투 저장
const saveKey = kind => kind === 'battle' ? BSAVE_KEY : SAVE_KEY;
// 저장: 이 기기(localStorage)와 계정 저장소(claude db)에 함께 둡니다.
// 앱 안에서는 localStorage가 앱을 닫을 때 지워질 수 있어서, 켤 때 계정 저장소에서 다시 불러옵니다.
const mem = {};
const local = {
  get(k) { try { const v = localStorage.getItem(k); if (v != null) return v; } catch (e) { /* 넘어감 */ } return k in mem ? mem[k] : null; },
  set(k, v) { mem[k] = v; try { localStorage.setItem(k, v); } catch (e) { /* 저장 공간이 없으면 넘어감 */ } },
  del(k) { delete mem[k]; try { localStorage.removeItem(k); } catch (e) { /* 넘어감 */ } },
};
const store = {
  get(k) { return local.get(k); },
  set(k, v) { local.set(k, v); Cloud.put(k, v); },
  del(k) { local.del(k); Cloud.put(k, null); },
};
const CLOUD_DOCS = { 'ww3-demo-save-v1': 'save', 'ww3-battle-save-v1': 'bsave', 'ww3-campaign-v1': 'campaign', 'ww3-demo-records-v1': 'records' };

async function zipText(text) {
  if (typeof CompressionStream === 'undefined') return null;
  const buf = await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
  const b = new Uint8Array(buf); let bin = '';
  for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return btoa(bin);
}
async function unzipText(b64) {
  const bin = atob(b64), b = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
  return new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
}

const Cloud = {
  db: null, uid: null, ready: false, pending: {}, writing: false, timer: 0, boot: {}, touched: {},
  path(k) { return `data/users/${this.uid}/${CLOUD_DOCS[k]}`; },
  // 처음 켤 때 한 번: 계정 저장소에서 불러와 이 기기 것과 맞춥니다.
  async init(onLoaded) {
    for (const k in CLOUD_DOCS) this.boot[k] = local.get(k);
    try {
      if (!window.claude || !window.claude.use) return;
      const db = await window.claude.use('db'), user = db && await window.claude.use('user');
      const id = user && await user.id();
      if (!db || !id) return;
      this.db = db; this.uid = id;
      let changed = false;
      for (const k in CLOUD_DOCS) {
        const snap = await db.doc(this.path(k)).get();
        const d = snap.exists ? snap.data() : null;
        const lt = +(local.get(k + '#t') || 0);
        if (!d) { if (this.touched[k] || local.get(k) != null) this.queue(k, local.get(k), lt || Date.now()); continue; }
        const cloudVal = d.gone ? null : d.z ? await unzipText(d.z) : d.v;
        if (k === 'ww3-campaign-v1' && this.touched[k] && cloudVal) {
          // 불러오기 전에 메달을 얻었으면 더해서 합침
          const c = JSON.parse(cloudVal), now = JSON.parse(local.get(k) || '{}'), b0 = JSON.parse(this.boot[k] || '{}');
          const done = Object.assign({}, c.done || {});
          for (const [id2, lv] of Object.entries(now.done || {})) done[id2] = Math.max(done[id2] || 0, lv);
          const gens = Object.assign({}, c.gens || {});
          for (const [gid, up] of Object.entries(now.gens || {})) gens[gid] = (gens[gid] || [0, 0, 0, 0, 0]).map((x, i) => Math.max(x, up[i] || 0));
          const merged = JSON.stringify(Object.assign({}, c, { medals: Math.max(0, (c.medals || 0) + (now.medals || 0) - (b0.medals || 0)), done, gens }));
          local.set(k, merged); this.queue(k, merged, Date.now()); changed = true;
        } else if ((d.t || 0) > lt && !this.touched[k]) {
          if (cloudVal == null) local.del(k); else local.set(k, cloudVal);
          local.set(k + '#t', String(d.t || 0)); changed = true;
        } else if (lt > (d.t || 0)) this.queue(k, local.get(k), lt);
      }
      this.ready = true;
      this.flush();
      if (changed && onLoaded) onLoaded();
    } catch (e) { console.warn('계정 저장소를 쓰지 못했습니다', e); }
  },
  put(k, v) {
    if (!(k in CLOUD_DOCS)) return;
    const t = Date.now();
    local.set(k + '#t', String(t));
    this.touched[k] = true;
    this.queue(k, v, t);
  },
  queue(k, v, t) { this.pending[k] = { v, t }; if (this.ready) { clearTimeout(this.timer); this.timer = setTimeout(() => this.flush(), 400); } },
  async flush() {
    if (!this.ready || this.writing) return;
    const keys = Object.keys(this.pending);
    if (!keys.length) return;
    this.writing = true;
    try {
      for (const k of keys) {
        const p = this.pending[k]; delete this.pending[k];
        const doc = this.db.doc(this.path(k));
        if (p.v == null) { await doc.set({ gone: true, t: p.t }); continue; }
        const z = p.v.length > 2000 ? await zipText(p.v) : null;
        await doc.set(z ? { z, t: p.t } : { v: p.v, t: p.t });
      }
    } catch (e) { console.warn('계정 저장 실패', e); }
    this.writing = false;
    if (Object.keys(this.pending).length) this.flush();
  },
};
const CAT_KO = { infantry: '보병', armor: '기갑', artillery: '포병', ship: '함정' };
const B_ICON = { city_level: 'building_city_level', factory: 'building_factory', hospital: 'building_hospital', lab: 'building_lab', ration_depot: 'building_ration_depot', airfield: 'building_airfield' };
const B_EFFECT = {
  city_level: ['city_hp', v => `도시 체력 ${v}`],
  factory: ['unit_tier', v => `${v}단계 병종까지 생산`],
  hospital: ['heal_percent_per_turn', v => `주둔 부대 턴마다 ${v}% 회복`],
  lab: ['tech_per_turn', v => `기술 +${v}/턴`],
  ration_depot: ['food_per_turn', v => `식량 +${v}/턴`],
  airfield: ['air_wing_level', v => v ? `수송기(낙하산병) 사거리 ${AIR.para.range(v)}칸 · 쓸 수 있는 공격기: ${AIR_STRIKE.filter(k => v >= AIR[k].tier).map(k => AIR[k].ko).join(', ') || '없음(폭격헬기는 Lv.2부터)'}` : '출격 불가'],
};

const App = {
  data: null, g: null, ai: null, view: null, sel: null, busy: false,

  async boot() {
    this.view = new MapView($('#map'));
    this.view.onTap = cell => this.tap(cell);
    const imgs = ['unit_transport', 'port_lv1', 'port_lv2', 'port_lv3', 'port_lv4', 'port_lv5',
      'port_north_lv1', 'port_north_lv2', 'port_north_lv3', 'port_north_lv4', 'port_north_lv5', 'mor_up', 'mor_down', 'mor_broken', 'air_transport', 'air_heli', 'air_fighter', 'air_b2'];
    const [data] = await Promise.all([fetch('data/game.json').then(r => r.json())]);
    this.data = data;
    Object.assign(data.buildings.buildings.airfield, { name_ko: '공항', desc: '수송기·낙하산병(Lv.1), 폭격헬기(Lv.2), 전투기(Lv.3), B-2 폭격기(Lv.5)를 연구해 씁니다. 모두 한 번 쓰면 끝나는 일회용이고, 공항 하나는 턴마다 한 번 출격합니다.' });
    for (const u of data.units.units) imgs.push('unit_' + u.id);
    await this.view.loadImages(imgs);
    $('#loading').classList.add('hidden');
    this.bindHud();
    // 브라우저에 저장한 메달·장군·게임을 함부로 지우지 않도록 영구 저장을 요청합니다.
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch (e) { /* 넘어감 */ }
    // 앱을 닫거나 다른 앱으로 넘어갈 때도 저장합니다.
    const autoSave = () => { if (this.g && !this.g.player.elim && !$('#hud').classList.contains('hidden') && !this.busy) this.save(); };
    addEventListener('pagehide', autoSave);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') autoSave(); });
    // 페이지가 새 판으로 다시 열려도 하던 게임을 이어 갑니다.
    const hot = window.claude && window.claude.hot;
    if (hot) hot.snapshot(() => (this.g && !this.g.player.elim ? serialize(this.g, this.ai) : {}));
    // 시작 화면은 항상 보여 주고, 하던 게임은 '이어하기'로 고르게 합니다.
    const start = d => { if (d && d.v === 1 && d.player) this.hotSnap = d; this.showStart(); };
    if (hot && hot.ready) hot.ready(start); else start(hot && hot.data);
    // 계정 저장소에서 메달·저장 게임을 불러오면 시작 화면을 다시 그림
    Cloud.init(() => {
      const st = $('#start');
      if (st.classList.contains('hidden')) return;
      if (st.classList.contains('menu')) this.showStart();
      else if (st.classList.contains('campscr')) this.showCampaign(this.campSel);
    });
  },

  // ---------- 시작 화면 (메인 메뉴) ----------
  showStart() {
    this.migrateSave();
    const el = $('#start'), camp = this.saveInfo('battle'), conq = this.saveInfo('conq'), meta = conq || camp;
    const flag = meta ? flagEmoji(meta.a2) : '';
    const contSub = `캠페인 · ${camp ? this.saveLine(camp) : '없음'}<br>정복 · ${conq ? this.saveLine(conq) : '없음'}`;
    el.className = 'menu';
    el.innerHTML = `
      <div class="m-art"></div><div class="m-shade"></div>
      <div class="m-frame"><i class="c tl"></i><i class="c tr"></i><i class="c bl"></i><i class="c br"></i></div>
      <div class="m-medals" title="명예메달"><span class="medal-ic"></span><b>${Campaign.load().medals.toLocaleString('ko-KR')}</b><small>명예메달</small></div>
      <div class="m-col">
        <div class="m-title"><img class="m-emblem" src="img/start/emblem.webp" alt="">
          <div><div class="m-tag">GLOBAL STRATEGY</div><h1>계엄 발령 5초 전</h1><div class="m-sub">가상의 제3차 세계대전, 턴제 전략</div></div></div>
        <button class="mbtn camp" id="b-camp"><img src="img/start/rank.webp" alt=""><span class="tx"><b>캠페인 시작</b><small>1800년부터의 역사 전투</small></span><span class="chev"></span></button>
        <button class="mbtn conq" id="b-conq"><img src="img/start/globe.webp" alt=""><span class="tx"><b>정복 모드</b><small>전 세계 영토 정복전</small></span><img class="wm" src="img/start/worldmap.webp" alt=""></button>
        <button class="mbtn cont" id="b-cont">${meta ? `<span class="flag">${flag || `<span class="chip" style="background:${meta.color}"></span>`}</span>` : '<span class="flag none">—</span>'}<span class="tx"><b>이어하기</b><small>${contSub}</small></span></button>
        <div class="m-icons">
          <button id="b-set" title="설정"><img src="img/start/i_set.webp" alt="설정"></button>
          <button id="b-rec" title="기록"><img src="img/start/i_trophy.webp" alt="기록"></button>
          <button id="b-help" title="도움말"><img src="img/start/i_help.webp" alt="도움말"></button>
          <button id="b-gen" title="장군"><img src="img/start/i_cap.webp" alt="장군"></button>
        </div>
      </div>`;
    const fresh = mode => {
      if (conq) this.confirm('저장된 정복 게임이 있습니다. 새로 시작하면 지워집니다. 계속할까요?', '새로 시작', () => this.showPick(mode));
      else this.showPick(mode);
    };
    $('#b-camp').onclick = () => this.showCampaign();
    $('#b-conq').onclick = () => fresh('conquest');
    $('#b-cont').onclick = () => this.pickContinue(camp, conq);
    $('#b-set').onclick = () => this.openSettings();
    $('#b-rec').onclick = () => this.openRecords();
    $('#b-help').onclick = () => this.showHelp(false);
    $('#b-gen').onclick = () => this.openGenerals();
    el.classList.remove('hidden');
    $('#hud').classList.add('hidden');
  },

  // 나라 고르기
  showPick(mode) {
    const d = this.data, sf = d.start_forces;
    const caps = {}; for (const c of d.cities) if (c.cap) caps[c.code] = c;
    const all = d.countries.filter(c => caps[c.code]).map(c => ({ ...c, sf: sf[c.code] || { units: 1, score: 0 } }));
    all.sort((a, b) => b.sf.score - a.sf.score);
    let chosen = all.find(c => c.code === 'KOR') || all[0];
    let cd = this.lastCdiff ?? 1;
    const weak = all.filter(c => caps[c.code].lv <= 3);
    const el = $('#start');
    el.className = 'pickscr';
    const card = c => `<button class="pick${c === chosen ? ' on' : ''}" data-code="${c.code}"><span class="fl">${flagEmoji(c.a2) || `<span class="chip" style="background:${c.color}"></span>`}</span><span><div class="nm">${esc(c.ko)}</div><div class="mini">군대 ${c.sf.units} · 수도 Lv.${caps[c.code].lv}</div></span></button>`;
    // 검색 칸은 한 번만 만들고, 아래 목록만 다시 그림(한글 입력 중에 칸을 다시 만들면 자모가 끊어짐)
    const top = all.slice(0, 24);
    el.innerHTML = `
        <div class="m-art dim"></div>
        <div class="pick-head"><button id="back">‹ 메뉴</button><div><div class="tag">${mode === 'conquest' ? '정복 모드 · 전 세계 영토 정복전' : '캠페인 · 2030년 개전'}</div><h1>나라를 고르세요</h1></div></div>
        <div class="lead">${mode === 'conquest' ? '처음부터 세계 곳곳이 전쟁입니다. 다른 나라 수도 25곳을 차지하면 승리합니다.' : '2030년 봄, 세계가 다시 전쟁의 문턱에 섰습니다. 도시를 키우고 군대를 만들어 살아남으세요. 다른 나라 수도 10곳을 차지하면 승리합니다.'}</div>
        ${mode === 'conquest' ? `<div class="cdiffs">${CONQ_DIFFS.map((x, k) => `<button data-cd="${k}" class="cd-${x.key}${k === cd ? ' on' : ''}"><b>${x.ko}</b><small><span class="medal-ic sm"></span>${x.medals.toLocaleString('ko-KR')}</small></button>`).join('')}</div><div class="kv cd-note" id="cd-note"></div>` : ''}
        <div class="start-search"><input id="q" placeholder="나라 이름으로 찾기 (164개국)" autocomplete="off"></div>
        <div id="pick-list"></div>
        <div class="start-bar"><div class="chosen" id="chosen"></div><button class="gold" id="go">시작</button></div>`;
    const qi = $('#q');
    const CD_NOTE = ['다른 나라 수입 0.8배 · 시작 자원 1.5배 · 공격 유예 8턴', '기본 난이도', '다른 나라 수입 1.25배 · 공격 유예 2턴 · 위협이 잦음',
      '수도 Lv.3 이하 약소국 중 하나로 무작위 시작 · 다른 나라 수입 1.4배 · 시작 자원 0.8배 · 유예 1턴'];
    const render = () => {
      if (mode === 'conquest') {
        el.querySelectorAll('[data-cd]').forEach(b => b.classList.toggle('on', +b.dataset.cd === cd));
        $('#cd-note').textContent = `${CONQ_DIFFS[cd].ko}: ${CD_NOTE[cd]} · 승리하면 명예메달 ${CONQ_DIFFS[cd].medals.toLocaleString('ko-KR')}개`;
        const hell = !!CONQ_DIFFS[cd].random;
        el.querySelector('.start-search').style.display = hell ? 'none' : '';
        if (hell) {
          $('#pick-list').innerHTML = `<div class="hell-box"><div class="q">?</div><b>무작위 약소국</b><small>수도 Lv.3 이하 ${weak.length}개국 중 하나가 시작할 때 정해집니다.</small></div>`;
          $('#chosen').innerHTML = '선택: <b>무작위 약소국</b>';
          return;
        }
      }
      const q = qi.value.trim();
      const rest = q ? all.filter(c => c.ko.includes(q) || c.code.includes(q.toUpperCase())) : [];
      $('#pick-list').innerHTML = q ? `<div class="sec-title">찾은 나라 ${rest.length}</div><div class="pick-grid">${rest.map(card).join('') || '<div class="lead">없습니다.</div>'}</div>` :
        `<div class="sec-title">강대국</div><div class="pick-grid">${top.map(card).join('')}</div>`;
      $('#chosen').innerHTML = `선택: <b>${esc(chosen.ko)}</b> <span style="color:var(--dim);font-size:12px">· 시작 군대 ${chosen.sf.units}</span>`;
      el.querySelectorAll('.pick').forEach(b => b.onclick = () => { chosen = all.find(c => c.code === b.dataset.code); render(); });
    };
    qi.oninput = render;
    el.querySelectorAll('[data-cd]').forEach(b => b.onclick = () => { cd = +b.dataset.cd; this.lastCdiff = cd; render(); });
    $('#go').onclick = () => {
      if (mode !== 'conquest') return this.newGame(chosen.code, mode);
      const pickC = CONQ_DIFFS[cd].random ? weak[Math.floor(Math.random() * weak.length)] : chosen;
      this.newGame(pickC.code, mode, cd);
      if (CONQ_DIFFS[cd].random) this.toast(`지옥 난이도: ${pickC.ko}(으)로 시작합니다.`, 'bad');
    };
    $('#back').onclick = () => this.showStart();
    render();
    el.scrollTop = 0;
  },

  openSettings() {
    const meta = this.saveInfo('conq') || this.saveInfo('battle');
    this.openModal(`<div class="sheet-head"><h2>설정</h2><button class="x">✕</button></div><div class="scroll">
      <div class="kv">게임은 턴을 마칠 때마다 이 기기 브라우저에 자동 저장됩니다. 다른 기기와는 이어지지 않습니다.</div>
      <div class="row-btns"><button id="s-del" class="danger"${meta ? '' : ' disabled'}>저장된 게임 지우기</button><button id="s-rec" class="danger">기록 지우기</button></div>
      <div class="kv" style="margin-top:12px">공군·핵은 아직 없습니다. 휴대폰에서는 Safari 공유 버튼의 '홈 화면에 추가'로 앱처럼 열 수 있습니다.</div></div>`);
    $('#s-del').onclick = () => this.confirm('저장된 게임을 지울까요?', '지우기', () => { store.del(SAVE_KEY); store.del(BSAVE_KEY); this.hotSnap = null; this.showStart(); });
    $('#s-rec').onclick = () => this.confirm('기록을 모두 지울까요?', '지우기', () => { store.del(REC_KEY); this.toast('기록을 지웠습니다.'); });
  },

  openRecords() {
    const r = loadRecords();
    const row = (k, v) => `<div class="rec"><span>${k}</span><b>${v}</b></div>`;
    this.openModal(`<div class="sheet-head"><h2>기록</h2><button class="x">✕</button></div><div class="scroll">
      ${row('시작한 게임', r.games + '판')}${row('승리', r.wins + '번')}${row('가장 오래 버틴 턴', r.bestTurn ? r.bestTurn + '턴' : '-')}
      ${row('가장 많이 차지한 수도', r.bestCaps + '곳')}${row('가장 많이 가진 도시', r.bestCities + '곳')}
      ${r.last ? `<div class="kv" style="margin-top:10px">최근: ${esc(r.last)}</div>` : ''}</div>`);
  },

  // 장군 탭: 보유 장군과 명예메달로 사는 장군. 누르면 능력치(별)
  openGenerals(tab = 'own') {
    Generals.build(this.data);
    const st = Campaign.load(), owned = st.gens;
    const cinfo = code => this.data.countries.find(c => c.code === code) || { ko: code, a2: '' };
    const card = gn => { const has = !!owned[gn.id], sum = Generals.stats(gn, owned).reduce((a, b) => a + b, 0);
      return `<button class="gcard${has ? ' own' : ''}" data-g="${gn.id}"><img src="${Generals.face(gn)}" alt="" loading="lazy"><div class="gnm">${esc(gn.name)}</div><div class="grk">${flagEmoji(cinfo(gn.code).a2)} ${Generals.rankName(gn, owned)}</div><div class="gsum">★${sum}${!has && gn.buy ? ` · <span class="medal-ic sm"></span>${Generals.price(gn)}` : ''}</div></button>`; };
    const q = this.genQ || '';
    let list;
    if (tab === 'own') list = Generals.list.filter(gn => owned[gn.id]);
    else if (tab === 'shop') list = Generals.list.filter(gn => gn.buy && !owned[gn.id]);
    else list = Generals.list.filter(gn => gn.battle && gn.side === 'p');
    const tabBtn = (id, label) => `<button data-gt="${id}" class="${tab === id ? 'on' : ''}">${label}</button>`;
    this.openModal(`<div class="sheet-head"><h2>장군</h2><div class="sub"><span class="medal-ic sm"></span>${st.medals.toLocaleString('ko-KR')} · 보유 ${Object.keys(owned).length}명</div><button class="x">✕</button></div>
      <div class="seg dip-tabs">${tabBtn('own', '보유')}${tabBtn('shop', '상점')}${tabBtn('camp', '캠페인')}</div>
      ${tab === 'shop' ? '<div class="log-search"><input id="gq" placeholder="나라 이름으로 찾기" autocomplete="off"></div>' : ''}
      <div class="scroll"><div class="kv gen-help">${tab === 'own' ? '캠페인 전투를 깨거나 상점에서 사면 장군이 생깁니다. 보유 장군은 정복을 시작하거나 이어 할 때 모두 우리 군에 합류합니다. 우리 나라 장군은 처음부터 부대에 배치되어 있습니다.' : tab === 'shop' ? '명예메달로 장군을 삽니다. 직위가 높을수록 비쌉니다. 산 뒤에는 진급시켜 능력치를 올릴 수 있습니다.' : '전투를 처음 깨면 그 전투의 아군 장군을 얻습니다.'}</div>
      <div class="ggrid" id="ggrid"></div><div class="row-btns" style="margin-top:10px"><button id="g-codex">부대 도감 보기</button></div></div>`);
    $('#g-codex').onclick = () => this.openCodex();
    const grid = $('#ggrid');
    const render = () => {
      const qq = (this.genQ || '').trim();
      const shown = tab === 'shop' && qq ? list.filter(gn => cinfo(gn.code).ko.includes(qq) || gn.name.includes(qq)) : list;
      const sorted = shown.slice().sort((a, b) => Generals.stats(b, owned).reduce((x, y) => x + y, 0) - Generals.stats(a, owned).reduce((x, y) => x + y, 0));
      grid.innerHTML = (tab === 'shop' ? sorted.slice(0, 120) : sorted).map(card).join('') || '<div class="kv">아직 없습니다.</div>';
      grid.querySelectorAll('[data-g]').forEach(b => b.onclick = () => this.openGeneral(b.dataset.g, tab));
    };
    if ($('#gq')) { $('#gq').value = q; $('#gq').oninput = () => { this.genQ = $('#gq').value; render(); }; }
    render();
    document.querySelectorAll('[data-gt]').forEach(b => b.onclick = () => this.openGenerals(b.dataset.gt));
  },
  refreshStartMedals() { const el = document.querySelector('.m-medals b'); if (el) el.textContent = Campaign.load().medals.toLocaleString('ko-KR'); },
  openGeneral(id, back = 'own') {
    const gn = Generals.get(id); if (!gn) return;
    const st = Campaign.load(), owned = st.gens, has = !!owned[id], stats = Generals.stats(gn, owned);
    const c = this.data.countries.find(x => x.code === gn.code) || { ko: gn.code, a2: '' };
    const b = gn.battle ? BATTLES.find(x => x.id === gn.battle) : null;
    const rk = Generals.rankIdx(gn, owned), left = Generals.upsLeft(gn, owned), top = rk >= GEN_RANKS.length - 1, pcost = top ? 0 : GEN_PROMO_COST[rk + 1];
    const rows = GEN_CATS.map(([k, label], i) => { const why = genCanRaise(stats, i, rk), cost = genUpgradeCost(stats[i]);
      return `<div class="gstat"><span class="gl">${label}</span>${Generals.starsHtml(stats[i])}<small class="gfx">${i === 4 ? (genMoveBonus(stats[i]) ? '이동 +' + genMoveBonus(stats[i]) : '') : `+${Math.round(genBonus(stats[i]) * 100)}%${stats[i] >= GEN_DIAMOND ? ' · 체력 +50%' : ''}`}</small>${has ? `<button class="gup" data-up="${i}" ${why || !left || st.medals < cost ? 'disabled' : ''} title="${esc(why || '')}">+1 <span class="medal-ic sm"></span>${cost}</button>` : ''}</div>`; }).join('');
    const promo = has ? `<div class="gpromo"><div><b>${GEN_RANKS[rk]}</b>${top ? ' · 최고 직위' : ` → ${GEN_RANKS[rk + 1]}`}<small>남은 업그레이드 ${left}번 · ${top ? `원수 훈련 1번에 업그레이드 ${GEN_UPS_PER_PROMO}번 · 별 7개에서 한 번 더 올리면 다이아 별` : `진급 1번에 업그레이드 ${GEN_UPS_PER_PROMO}번 · 이 직위는 한 부문 별 ${GEN_RANK_CAP[rk]}개까지`}</small></div>${top ? `<button class="gold" id="g-promo" ${st.medals < GEN_MARSHAL_TRAIN ? 'disabled' : ''}>훈련 <span class="medal-ic sm"></span>${GEN_MARSHAL_TRAIN}</button>` : `<button class="gold" id="g-promo" ${st.medals < pcost ? 'disabled' : ''}>진급 <span class="medal-ic sm"></span>${pcost}</button>`}</div>` : '';
    const how = has ? '' : gn.buy ? `<button class="gold" id="g-buy" ${st.medals < Generals.price(gn) ? 'disabled' : ''}>사기 <span class="medal-ic sm"></span>${Generals.price(gn)}</button>` :
      gn.side === 'p' && b ? `<div class="kv">'${esc(b.name)}'을(를) 깨면 얻습니다.</div>` : '<div class="kv">적군 장군이라 얻을 수 없습니다.</div>';
    this.openModal(`<div class="sheet-head"><h2>장군</h2><div class="sub"><span class="medal-ic sm"></span>${st.medals.toLocaleString('ko-KR')}</div><button class="x">✕</button></div>
      <div class="scroll"><div class="gdetail"><img src="${Generals.face(gn)}" alt=""><div><div class="gdn">${esc(gn.name)}</div><div class="gdr">${Generals.rankName(gn, owned)} · ${flagEmoji(c.a2)} ${esc(c.ko)}${b ? ` · ${esc(b.name)} (${b.year})` : ''}</div>${has ? '<div class="gown">보유 중</div>' : ''}</div></div>
      ${promo}<div class="gstats">${rows}</div>
      <div class="kv gen-help">부대에 배치하면 그 부대 종류(보병·전차·포·함선)의 별 1개마다 공격·방어 +${Math.round(GEN_BONUS_PER_STAR * 100)}%, 이동력 별 4개 이상이면 이동 +1, 7개면 +2. 별 7개는 원수만, 최대 ${GEN_MAX_SEVENS}부문까지. 별 7개에서 한 번 더 올리면 다이아 별이 되어 공격·방어 +50%와 그 병종 부대 체력 +50%, 이동력은 이동 +4. 계급이 높을수록 배치한 부대 체력도 오릅니다(소위 +2% ~ 원수 +20%). 능력치를 올리려면 먼저 명예메달로 진급해야 합니다.</div>
      <div class="row-btns"><button id="g-back">‹ 목록</button>${how}</div></div>`);
    $('#g-back').onclick = () => this.openGenerals(back);
    if ($('#g-buy')) $('#g-buy').onclick = () => {
      const s2 = Campaign.load(); if (s2.medals < Generals.price(gn) || s2.gens[id]) return;
      s2.medals -= Generals.price(gn); s2.gens[id] = [0, 0, 0, 0, 0]; Campaign.saveState(s2);
      this.toast(`${gn.name} ${Generals.rankName(gn)}을(를) 데려왔습니다.`, 'good'); this.openGeneral(id, back); this.refreshStartMedals && this.refreshStartMedals();
    };
    if ($('#g-promo')) $('#g-promo').onclick = () => {
      const s2 = Campaign.load(), r = Generals.rankIdx(gn, s2.gens); if (!s2.gens[id]) return;
      const top = r >= GEN_RANKS.length - 1, cost = top ? GEN_MARSHAL_TRAIN : GEN_PROMO_COST[r + 1]; if (s2.medals < cost) return;
      s2.medals -= cost; const up = s2.gens[id].slice(); while (up.length < 6) up.push(0); up[5]++; s2.gens[id] = up; Campaign.saveState(s2);
      this.toast(top ? `${gn.name} 원수가 훈련을 마쳤습니다. 업그레이드 ${GEN_UPS_PER_PROMO}번을 쓸 수 있습니다.` : `${gn.name}이(가) ${GEN_RANKS[r + 1]}(으)로 진급했습니다. 업그레이드 ${GEN_UPS_PER_PROMO}번을 쓸 수 있습니다.`, 'good'); this.openGeneral(id, back); this.refreshStartMedals && this.refreshStartMedals();
    };
    document.querySelectorAll('[data-up]').forEach(btn => btn.onclick = () => {
      const i = +btn.dataset.up, s2 = Campaign.load(), cur = Generals.stats(gn, s2.gens), cost = genUpgradeCost(cur[i]);
      if (genCanRaise(cur, i, Generals.rankIdx(gn, s2.gens)) || !Generals.upsLeft(gn, s2.gens) || s2.medals < cost || !s2.gens[id]) return;
      s2.medals -= cost; s2.gens[id] = s2.gens[id].slice(); while (s2.gens[id].length < 6) s2.gens[id].push(0); s2.gens[id][i] = (s2.gens[id][i] || 0) + 1; Campaign.saveState(s2);
      this.toast(`${GEN_CATS[i][1]} 능력이 올랐습니다.`, 'good'); this.openGeneral(id, back); this.refreshStartMedals && this.refreshStartMedals();
    });
  },

  openCodex() {
    const us = this.data.units.units.slice().sort((a, b) => (a.category > b.category ? 1 : a.category < b.category ? -1 : (a.factory_tier ?? a.port_tier ?? 0) - (b.factory_tier ?? b.port_tier ?? 0)));
    let cat = 'infantry';
    const render = () => {
      this.openModal(`<div class="sheet-head"><h2>부대 도감</h2><button class="x">✕</button></div>
        <div class="tabs2">${Object.entries(CAT_KO).map(([k, v]) => `<button data-c="${k}" class="${k === cat ? 'on' : ''}">${v}</button>`).join('')}</div>
        <div class="scroll"><div class="codex">${us.filter(u => u.category === cat).map(u => `<div class="cx"><img src="img/unit_${u.id}.webp" alt=""><div>
          <div class="t">${esc(u.name_ko)} <span class="lv">${u.port_tier != null ? '항구 ' + u.port_tier : '공장 ' + (u.factory_tier || 0)}단계</span></div>
          <div class="d">체력 ${u.hp} · 공격 ${u.attack} · 방어 ${u.defense} · 이동 ${u.moves} · 사거리 ${u.range || 1}${u.splash_percent ? ` · 주변 ${u.splash_percent}% 피해` : ''}</div>
          <div class="d">${costText(u.cost || {})}</div></div></div>`).join('')}</div></div>`);
      document.querySelectorAll('.tabs2 button').forEach(b => b.onclick = () => { cat = b.dataset.c; render(); });
    };
    render();
  },

  // ---------- 캠페인 (역사 전투) ----------
  showCampaign(sel) {
    const d = this.data, st = Campaign.load(), codes = Campaign.countries();
    sel = sel || codes[0];
    this.campSel = sel;
    const cinfo = code => d.countries.find(c => c.code === code) || { ko: code, a2: '', color: '#888' };
    const flag = c => flagEmoji(c.a2) || `<span class="chip" style="background:${c.color}"></span>`;
    const el = $('#start');
    el.className = 'campscr';
    const list = Campaign.battlesOf(sel), ci = cinfo(sel);
    el.innerHTML = `
      <div class="m-art dim"></div>
      <div class="camp-head"><button id="back">‹ 메뉴</button>
        <div class="ttl"><div class="tag">캠페인 · 1800년부터의 역사 전투</div><h1>승리한 나라 편에서 싸우세요</h1></div>
        <div class="medals" title="명예메달"><span class="medal-ic"></span><b>${st.medals.toLocaleString('ko-KR')}</b><small>명예메달</small></div></div>
      <div class="camp-body">
        <div class="camp-nations">${codes.map(code => {
          const c = cinfo(code), bs = Campaign.battlesOf(code), done = bs.filter(b => st.done[b.id]).length;
          return `<button class="cn${code === sel ? ' on' : ''}" data-code="${code}"><span class="fl">${flag(c)}</span><span class="nm">${esc(c.ko)}</span><span class="pr">${done}/${bs.length}</span></button>`;
        }).join('')}</div>
        <div class="camp-battles"><div class="cb-head"><span class="fl">${flag(ci)}</span> ${esc(ci.ko)}의 전투</div>
          ${list.map((b, i) => {
            const open = Campaign.unlocked(b), lv = st.done[b.id] || 0, bonus = Campaign.bonus(d, b);
            return `<button class="cb${open ? '' : ' locked'}" data-id="${b.id}"><span class="no">${i + 1}.</span>
              <span class="tx"><b>${esc(b.name)}</b><small>${b.year}년 · ${GOAL_KO[b.goal]}${bonus > 1 ? ` · <em>약소국 ×${bonus}</em>` : ''}</small></span>
              ${open ? `<span class="pips">${DIFFS.map((x, k) => `<i class="${k < lv ? 'on' : ''}" title="${x.ko}"></i>`).join('')}</span>` : '<span class="lock">🔒</span>'}</button>`;
          }).join('')}</div>
      </div>`;
    $('#back').onclick = () => this.showStart();
    el.querySelectorAll('.cn').forEach(b => b.onclick = () => this.showCampaign(b.dataset.code));
    el.querySelectorAll('.cb').forEach(btn => btn.onclick = () => {
      const b = BATTLES.find(x => x.id === btn.dataset.id);
      if (!Campaign.unlocked(b)) return this.toast('앞 전투를 먼저 이기면 열립니다.');
      this.openBattleInfo(b);
    });
    el.classList.remove('hidden');
    $('#hud').classList.add('hidden');
  },

  forcesText(groups, scale = 1) {
    const types = this.g && this.g.rules ? this.g.rules.unitById : Object.fromEntries(this.data.units.units.map(t => [t.id, t]));
    const sum = {};
    for (const gr of groups) for (const [id, n] of parseForces(gr.u)) sum[id] = (sum[id] || 0) + Math.max(1, Math.round(n * scale));
    return Object.entries(sum).map(([id, n]) => `${esc(types[id].name_ko || types[id].ko)} ${n}`).join(', ');
  },

  openBattleInfo(b) {
    const d = this.data, lv = Campaign.cleared(b.id), bonus = Campaign.bonus(d, b);
    const foe = d.countries.find(c => c.code === b.foe);
    this.openModal(`<div class="sheet-head"><h2>${esc(b.name)} <span class="yr">${b.year}년</span></h2><button class="x">✕</button></div><div class="scroll">
      <div class="bdesc">${esc(b.desc)}</div>
      <div class="kv"><b>목표</b> ${b.goal === 'destroy' ? '적 부대 전멸' : b.goal === 'capture' ? '목표 도시 점령' : `${b.turns}턴 동안 목표 도시 지키기`} · 상대 ${esc(foe ? foe.ko : b.foe)}</div>
      <div class="kv"><b>아군</b> ${this.forcesText(b.p)}</div>
      <div class="kv"><b>적군(기본)</b> ${this.forcesText(b.e)} <small>· 쉬움 0.8배, 보통 1.25배, 어려움 1.7배</small></div>
      ${bonus > 1 ? `<div class="kv under">약소국 전투: 적이 더 강해 어렵지만 명예메달 ×${bonus}</div>` : ''}
      <div class="diffs">${DIFFS.map((x, k) => {
        const open = k <= lv, done = k < lv;
        return `<button class="df${open ? '' : ' locked'}${done ? ' done' : ''}" data-d="${k}"${open ? '' : ' disabled'}>
          <b>${x.ko}</b><small>${done ? '완료 · 다시 하기' : open ? `<span class="medal-ic sm"></span>${Campaign.reward(d, b, k)}` : '🔒 앞 난이도를 깨세요'}</small></button>`;
      }).join('')}</div></div>`);
    document.querySelectorAll('.df').forEach(btn => btn.onclick = () => {
      const k = +btn.dataset.d;
      const go = () => { this.closeModal(); this.startBattle(b, k); };
      if (this.saveInfo('battle')) this.confirm('저장된 캠페인 전투가 있습니다. 전투를 시작하면 지워집니다. 계속할까요?', '전투 시작', go); else go();
    });
  },

  startBattle(b, diff) {
    this.dropSave('battle');
    this.g = setupBattle(this.data, b, diff);
    this.ai = Object.create(AI.prototype); this.ai.g = this.g;
    this.startPlaying(true);
  },

  showBriefing() {
    const g = this.g, b = g.battle;
    this.openModal(`<div class="sheet-head"><h2>${esc(b.spec.name)} <span class="yr">${b.spec.year}년 · ${DIFFS[b.diff].ko}</span></h2><button class="x">✕</button></div><div class="scroll">
      <div class="bdesc">${esc(b.spec.desc)}</div>
      <div class="kv"><b>목표</b> ${esc(battleGoalText(g))} (${b.turns}턴 안에)</div>
      <div class="kv">전투가 일어난 지역만 보입니다. 우리 부대를 눌러 움직이고 빨간 칸의 적을 공격하세요. 바다 위 부대는 배에 탄 상태로 시작하며, 땅에 닿으면 상륙합니다.</div>
      <div class="row-btns"><button class="gold" id="h-ok">전투 시작</button></div></div>`);
    $('#h-ok').onclick = () => this.closeModal();
  },

  openBattleMenu() {
    const g = this.g, b = g.battle;
    this.openModal(`<div class="sheet-head"><h2>${esc(b.spec.name)}</h2><button class="x">✕</button></div><div class="scroll">
      <div class="kv"><b>목표</b> ${esc(battleGoalText(g))} · 남은 턴 ${Math.max(0, b.turns - g.turn + 1)}</div>
      <div class="kv">진행 상황은 이 기기에 저장되고, 시작 화면의 '이어하기'로 이어서 할 수 있습니다.</div>
      <div class="row-btns"><button id="m-save" class="gold">저장</button><button id="m-home">저장하고 시작 화면</button></div>
      <div class="row-btns"><button id="m-brief">전투 설명</button><button id="m-retry" class="danger">처음부터 다시</button><button id="m-quit" class="danger">포기</button></div></div>`);
    $('#m-save').onclick = () => { this.save(); this.closeModal(); this.toast(`저장했습니다. (턴 ${g.turn})`, 'good'); };
    $('#m-home').onclick = () => { this.save(); this.closeModal(); this.select(null); this.showStart(); };
    $('#m-brief').onclick = () => this.showBriefing();
    $('#m-retry').onclick = () => this.confirm('이 전투를 처음부터 다시 할까요?', '다시 하기', () => this.startBattle(b.spec, b.diff));
    $('#m-quit').onclick = () => this.confirm('전투를 포기하고 캠페인 화면으로 갈까요?', '포기', () => { this.dropSave('battle'); this.select(null); this.showCampaign(b.spec.win); });
  },

  checkBattle(endOfTurn) {
    const g = this.g, b = g.battle;
    if (!b || b.over) return !!(b && b.over);
    const r = battleOutcome(g, endOfTurn);
    if (!r) return false;
    b.over = true;
    this.dropSave('battle');
    this.select(null);
    const list = Campaign.battlesOf(b.spec.win), next = list[list.indexOf(b.spec) + 1];
    if (r === 'win') {
      const got = Campaign.win(this.data, b.spec, b.diff);
      const nextDiff = b.diff < 2 ? DIFFS[b.diff + 1] : null;
      this.openModal(`<div class="sheet-head"><h2>승리</h2></div><div class="scroll">
        <div class="win-big">${esc(b.spec.name)} · ${DIFFS[b.diff].ko}</div>
        <div class="win-medal">${got ? `<span class="medal-ic"></span> 명예메달 +${got}` : '이미 깬 난이도라 메달은 없습니다.'}</div>
        ${(() => { const st = Campaign.load(), gid = st.newGen; if (!gid) return ''; delete st.newGen; Campaign.saveState(st); const gn = Generals.get(gid); return gn ? `<div class="gen-new"><img src="${Generals.face(gn)}" alt=""><div><small>새 장군을 얻었습니다</small><b>${esc(gn.name)}</b><span>${Generals.rankName(gn, Campaign.load().gens)}</span></div></div>` : ''; })()}
        <div class="kv">${[nextDiff && got ? `'${nextDiff.ko}' 난이도가 열렸습니다.` : '', next && got && b.diff === 0 ? `다음 전투 '${esc(next.name)}'이(가) 열렸습니다.` : ''].filter(Boolean).join(' ')}</div>
        <div class="row-btns"><button id="w-camp">캠페인으로</button>${next ? `<button class="gold" id="w-next">다음 전투</button>` : ''}</div></div>`, true);
      if ($('#w-next')) $('#w-next').onclick = () => { this.closeModal(); this.showCampaign(b.spec.win); this.openBattleInfo(next); };
    } else {
      this.openModal(`<div class="sheet-head"><h2>패배</h2></div><div class="scroll">
        <div class="win-big">${esc(b.spec.name)} · ${DIFFS[b.diff].ko}</div>
        <div class="kv">${g.units.some(u => u.owner === g.player) ? (b.spec.goal === 'hold' ? '마지막 턴이 끝날 때 목표 도시가 적의 손에 있었습니다.' : '정해진 턴 안에 목표를 이루지 못했습니다.') : '우리 부대가 모두 무너졌습니다.'}</div>
        <div class="row-btns"><button id="w-camp">캠페인으로</button><button class="gold" id="w-retry">다시 하기</button></div></div>`, true);
      $('#w-retry').onclick = () => { this.closeModal(); this.startBattle(b.spec, b.diff); };
    }
    $('#w-camp').onclick = () => { this.closeModal(); this.showCampaign(b.spec.win); };
    return true;
  },

  newGame(code, mode = 'campaign', cdiff) {
    this.g = new Game(this.data, code);
    this.g.mode = mode;
    if (mode === 'conquest') this.g.cdiff = cdiff ?? 1;
    this.g.applyRealStart();
    this.g.placeStartUnits();
    Generals.build(this.data);
    this.g.initGenerals(Campaign.load().gens);
    if (mode === 'conquest') { const D = CONQ_DIFFS[this.g.cdiff]; for (const r of RES) this.g.player.res[r] = Math.round(this.g.player.res[r] * D.startRes); this.g.recalcIncome && this.g.recalcIncome(); }
    this.ai = new AI(this.g);
    this.ai.initialRivalries();
    noteRecord(this.g, 'start');
    this.startPlaying(true);
  },

  startPlaying(fresh) {
    $('#start').classList.add('hidden');
    $('#hud').classList.remove('hidden');
    $('#hud').classList.toggle('battle', !!this.g.battle);
    this.view.setGame(this.g); this.refreshAllyLegend();
    this.g.elimShown = new Set(this.g.nations.filter(n => n.elim).map(n => n.id));
    const cap = this.g.player.capital;
    if (this.g.battle) {
      const u0 = this.g.units.find(u => u.owner === this.g.player);
      this.view.centerOn(this.g.battle.center, 1);
      if (u0) this.view.centerOn(u0.cell);
    } else this.view.centerOn(cap ? cap.cell : this.g.units.find(u => u.owner === this.g.player).cell, 20);
    this.select(null);
    this.refreshHud();
    this.save();
    if (fresh && this.g.battle) this.showBriefing();
    else if (fresh) this.showHelp(true);
  },

  // ---------- 저장 ----------
  save() {
    store.set(saveKey(this.g.battle ? 'battle' : 'conq'), JSON.stringify(serialize(this.g, this.ai)));
    if (!this.g.battle) noteRecord(this.g, '');
  },
  // 저장은 캠페인 전투와 정복을 따로 둡니다. 예전 한 칸짜리 저장에 있던 전투는 캠페인 칸으로 옮깁니다.
  migrateSave() {
    try {
      const s = JSON.parse(store.get(SAVE_KEY) || 'null');
      if (s && s.battle) { if (!store.get(BSAVE_KEY)) store.set(BSAVE_KEY, JSON.stringify(s)); store.del(SAVE_KEY); }
    } catch (e) { /* 넘어감 */ }
  },
  snapOf(kind) {
    const s = JSON.parse(store.get(saveKey(kind)) || 'null');
    if (s) return s;
    const h = this.hotSnap;
    return h && !!h.battle === (kind === 'battle') ? h : null;
  },
  dropSave(kind) {
    store.del(saveKey(kind));
    if (this.hotSnap && !!this.hotSnap.battle === (kind === 'battle')) this.hotSnap = null;
  },
  saveInfo(kind) {
    try {
      const s = this.snapOf(kind);
      if (!s) return null;
      const n = this.data.countries.find(c => c.code === s.player) || { ko: s.player, a2: '', color: '#888' };
      const b = s.battle && BATTLES.find(x => x.id === s.battle.id);
      return { kind, ko: n.ko, a2: n.a2, color: n.color, turn: s.turn, mode: s.mode, cdiff: s.cdiff, battle: b ? `${b.name} (${DIFFS[s.battle.diff].ko})` : null };
    } catch (e) { return null; }
  },
  saveLine(m) {
    return m.battle ? `${esc(m.battle)} · 턴 ${m.turn}` : `턴 ${m.turn} · ${esc(m.ko)} · 정복${m.cdiff != null && CONQ_DIFFS[m.cdiff] ? ' ' + CONQ_DIFFS[m.cdiff].ko : ''}`;
  },
  // 이어하기 버튼 하나: 저장이 하나면 바로, 둘이면 고르게 합니다.
  pickContinue(camp, conq) {
    const row = (m, id, label) => `<button class="cpick" id="${id}"${m ? '' : ' disabled'}><span class="cf">${m ? flagEmoji(m.a2) || `<span class="chip" style="background:${m.color}"></span>` : '—'}</span><span class="ct"><b>${label}</b><small>${m ? this.saveLine(m) : '저장된 게임 없음'}</small></span></button>`;
    this.openModal(`<div class="sheet-head"><h2>이어하기</h2><button class="x">✕</button></div><div class="scroll">
      ${row(camp, 'c-camp', '캠페인')}${row(conq, 'c-conq', '정복')}</div>`);
    $('#c-camp').onclick = () => { if (!camp) return; this.closeModal(); this.continueGame(null, 'battle'); };
    $('#c-conq').onclick = () => { if (!conq) return; this.closeModal(); this.continueGame(null, 'conq'); };
  },
  continueGame(snap, kind) {
    try {
      const s = snap || this.snapOf(kind || 'conq');
      const r = deserialize(this.data, s);
      this.g = r.g; this.ai = r.ai;
      this.startPlaying(false);
      this.toast(`${this.g.dateLabel()}부터 이어서 합니다.`);
    } catch (e) {
      console.error(e);
      this.toast('저장된 게임을 불러오지 못했습니다.', 'bad');
    }
  },

  // ---------- HUD ----------
  bindHud() {
    $('#end-turn').onclick = () => this.endTurn();
    $('#left-units').onclick = () => { if (!this.busy && !this.view.anim) this.nextUnit(); };
    $('#b-log').onclick = () => this.openLog();
    $('#b-ally').onclick = () => { this.view.warSides = null; this.view.allianceMode = !this.view.allianceMode; this.view.recolor(); this.refreshAllyLegend(); };
    $('#flag').onclick = () => {
      const g = this.g;
      if (g.battle) { const u = g.units.find(x => x.owner === g.player); this.view.centerOn(u ? u.cell : g.battle.center); return; }
      const c = g.player.capital; if (c) this.view.centerOn(c.cell);
    };
    document.querySelectorAll('.tab').forEach(b => b.onclick = () => {
      const t = b.dataset.tab;
      if (t === 'diplomacy') this.openDiplomacy();
      else if (t === 'economy') this.openEconomy();
      else if (t === 'military') this.openMilitary();
      else this.openMenu();
    });
    $('#modal-back').addEventListener('pointerdown', e => { if (e.target.id === 'modal-back' && !this.modalLocked) { this.closeModal(); this.guardClicks(); } });
    // 창이 닫힌 직후 같은 손가락의 클릭이 뒤의 버튼(턴 종료 등)으로 새지 않게 막음
    document.addEventListener('click', e => { if (performance.now() < (this.clickGuard || 0) && !e.target.closest('#modal')) { e.stopPropagation(); e.preventDefault(); } }, true);
  },

  // 게임 기록: 턴마다 묶어서 최신 순
  openLog(filter = 'all') {
    const g = this.g, P = g.player;
    const mine = e => e.player || e.a === P.id || e.b === P.id;
    const KIND = { war: '⚔️', peace: '🕊️', ceasefire: '⏸️', tribute: '💰', alliance: '🤝', capture: '🏳️', elim: '💀', warn: '⚠️', calm: '✅' };
    const base = g.events.filter(e => filter === 'all' || (filter === 'mine' ? mine(e) : ['war', 'peace', 'ceasefire', 'tribute', 'alliance', 'allyleave', 'elim'].includes(e.kind)));
    const tab = (id, label) => `<button data-lf="${id}" class="${filter === id ? 'on' : ''}">${label}</button>`;
    this.openModal(`<div class="sheet-head"><h2>게임 기록</h2><div class="sub">최근 ${g.events.length}건</div><button class="x">✕</button></div>
      <div class="seg dip-tabs">${tab('all', '전체')}${tab('mine', '우리나라')}${tab('dip', '전쟁·외교')}</div>
      <div class="log-search"><input id="log-q" placeholder="나라 이름으로 찾기 (예: 중국)" autocomplete="off"></div>
      <div class="scroll log" id="log-body"></div>`);
    const qi = $('#log-q');
    qi.value = this.logQ || '';
    // 검색 칸은 그대로 두고 아래 목록만 다시 그림(한글 입력이 끊기지 않게)
    const render = () => {
      const q = (this.logQ = qi.value.trim());
      const ALIAS = { 중국: 'CHN', 북한: 'PRK', 한국: 'KOR', 남한: 'KOR', 대만: 'TWN', 호주: 'AUS', 사우디: 'SAU', 남아공: 'ZAF', 콩고: 'COD', 아랍: 'ARE', 'UAE': 'ARE' };
      const al = Object.keys(ALIAS).filter(k => k.includes(q) || q.includes(k)).map(k => ALIAS[k]);
      const ids = q ? new Set(g.nations.filter(n => n.ko.includes(q) || n.code === q.toUpperCase() || al.includes(n.code)).map(n => n.id)) : null;
      const names = ids ? g.nations.filter(n => ids.has(n.id)).map(n => n.ko) : [];
      const list = q ? base.filter(e => ids.has(e.a) || ids.has(e.b) || e.text.includes(q) || names.some(k => e.text.includes(k))) : base;
      const byTurn = new Map();
      for (const e of list) { if (!byTurn.has(e.turn)) byTurn.set(e.turn, []); byTurn.get(e.turn).push(e); }
      const turns = [...byTurn.keys()].sort((x, y) => y - x);
      $('#log-body').innerHTML = (q ? `<div class="kv">${names.length && names.length <= 3 ? esc(names.join(', ')) : `"${esc(q)}"`} 기록 ${list.length}건</div>` : '') + (turns.map(t => `<div class="log-turn"><h4>${g.dateLabel(t)} · 턴 ${t}</h4>${byTurn.get(t).slice().reverse().map(e =>
        `<div class="log-row${mine(e) ? ' me' : ''}"><span class="k">${KIND[e.kind] || '•'}</span><span>${esc(e.text)}</span></div>`).join('')}</div>`).join('')
        || `<div class="kv">${q ? '찾은 기록이 없습니다.' : '아직 기록이 없습니다.'}</div>`);
    };
    qi.oninput = render;
    render();
    document.querySelectorAll('[data-lf]').forEach(b => b.onclick = () => this.openLog(b.dataset.lf));
  },
  refreshAllyLegend() {
    const v = this.view, on = v.allianceMode && this.g && !this.g.battle;
    $('#b-ally').classList.toggle('on', !!on);
    const lg = $('#ally-legend');
    if (v.warSides && this.g && !this.g.battle) {
      lg.classList.remove('hidden'); lg.classList.add('war');
      lg.innerHTML = this.warLegend();
      $('#wl-x').onclick = () => { v.warSides = null; v.recolor(); this.refreshAllyLegend(); };
      return;
    }
    lg.classList.remove('war');
    lg.classList.toggle('hidden', !on);
    if (!on) return;
    v.refreshAlliance();
    const P = this.g.player;
    lg.innerHTML = (v.blocs || []).slice(0, 8).map(b => `<div class="al"><i style="background:${v.blocColor.get(b[0].id)}"></i>${esc(b.find(n => n === P) ? P.ko + '(우리)' : b[0].ko)}${b.length > 1 ? ` 외 ${b.length - 1}` : ''}</div>`).join('')
      + `<div class="al"><i style="background:#8a8c84"></i>동맹 없음</div>`;
  },
  refreshHud() {
    if (this.view && (this.view.allianceMode || this.view.warSides)) this.refreshAllyLegend();
    const g = this.g, P = g.player;
    this.refreshLeft();
    if (g.genFell) { this.toast(`${g.genFell.name} 장군이 전사했습니다.`, 'bad'); g.genFell = null; }
    const f = $('#flag');
    const a2 = (g.map.countries[P.id] || {}).a2;
    const fi = flagIndex(a2);
    f.style.background = fi >= 0 ? `url(img/flags.webp) ${(fi % FLAG_COLS) / (FLAG_COLS - 1) * 100}% ${((fi / FLAG_COLS) | 0) / (FLAG_ROWS - 1) * 100}% / ${FLAG_COLS * 133.3}% ${FLAG_ROWS * 100}% no-repeat, ${P.color}`
      : `radial-gradient(circle at 35% 30%, ${mixColor(P.color, [255, 255, 255], 0.25)}, ${P.color} 60%, ${mixColor(P.color, [0, 0, 0], 0.35)})`;
    f.textContent = fi >= 0 ? '' : P.code;
    f.title = P.ko;
    if (g.battle) {
      const b = g.battle, left = Math.max(0, b.turns - g.turn + 1);
      const mine = g.units.filter(u => u.owner === P).length, foe = g.units.filter(u => u.owner === b.enemy).length;
      $('#hud-tr').innerHTML = `<div class="res goal"><div class="top"><span>${esc(battleGoalText(g))}</span></div><div class="inc">아군 ${mine} · 적 ${foe} · 남은 턴 ${left}</div></div>`;
      $('#date').innerHTML = `<b>${esc(b.spec.name)}</b> · ${b.spec.year}년 · 턴 ${g.turn}/${b.turns}`;
      this.refreshUnitPanel();
      return;
    }
    $('#hud-tr').innerHTML = RES.map(r => {
      const inc = P.inc[r];
      return `<div class="res"><div class="top"><img src="img/res_${r}.webp" alt=""><span style="color:var(--${r})">${fmt(P.res[r])}</span></div><div class="inc${inc < 0 ? ' neg' : ''}">${inc >= 0 ? '+' : ''}${inc}</div></div>`;
    }).join('');
    $('#date').innerHTML = `<b>${g.dateLabel()}</b> · 턴 ${g.turn}`;
    this.refreshUnitPanel();
  },

  toast(msg, kind) {
    const el = document.createElement('div');
    el.className = 'toast' + (kind ? ' ' + kind : '');
    el.textContent = msg;
    const box = $('#toast');
    box.appendChild(el);
    while (box.children.length > 3) box.firstChild.remove();
    setTimeout(() => el.remove(), 2600);
  },

  // ---------- 지도 누르기 ----------
  // 공항 임무: 지도에서 칸을 고름
  startAir(m) {
    const g = this.g, P = g.player;
    const cells = m.kind === 'para' ? g.paraCells(P, m.city) : g.bombTargets(P, m.city, m.kind);
    if (!cells.length) return this.toast(m.kind === 'para' ? '사거리 안에 투하할 빈칸이 없습니다.' : '사거리 안에 폭격할 적이 없습니다.', 'bad');
    this.closeSheet(); this.select(null);
    this.air = m;
    if (m.kind === 'para') { this.view.reach = new Map(cells.map(c => [c, 1])); this.view.attack = null; }
    else { this.view.attack = cells; this.view.reach = null; }
    this.view.mark = m.city.cell; this.view.dirty = true;
    this.view.centerOn(m.city.cell, Math.max(this.view.zoom, 12));
    this.toast(m.kind === 'para' ? `${m.type.ko} 투하: 흰 칸을 고르세요. 다른 곳을 누르면 취소합니다.` : `${AIR[m.kind].ko}: 빨간 칸을 고르세요. 다른 곳을 누르면 취소합니다.`);
  },
  doAir(cell) {
    const g = this.g, P = g.player, m = this.air; this.air = null;
    this.view.reach = null; this.view.attack = null; this.view.dirty = true;
    if (m.kind === 'para') {
      const r = g.tryPara(P, m.city, m.type, cell, m.stack);
      this.toast(r.msg, r.ok ? 'good' : 'bad');
      if (r.ok) { this.view.flyBy(AIR.para.img, m.city.cell, cell); this.view.baseDirty = true; if (r.captured) { this.toast(`${Ko.eulReul(r.captured.ko)} 점령했습니다!`, 'good'); this.checkGameOver(); } }
    } else {
      const r = g.tryBomb(P, m.city, m.kind, cell);
      if (!r.ok) return this.toast(r.msg, 'bad');
      const dur = this.view.flyBy(AIR[m.kind].img, m.city.cell, cell);
      setTimeout(() => { this.view.boom(cell, r.damage, -1, { mine: true }); if (r.splash) for (const x of r.splash) this.view.boom(x.cell, x.dmg, -1, { mine: true }); }, dur * 0.75);
      this.toast(r.msg, r.killed ? 'good' : '');
    }
    this.refreshHud();
    if (g.battle) setTimeout(() => this.checkBattle(false), 700);
  },
  tap(cell) {
    if (this.busy || this.view.anim || this.modalOpen() || performance.now() < (this.clickGuard || 0)) return;
    const g = this.g, P = g.player, u = this.sel;
    this.closeSheet();
    if (this.air) {
      const ok = this.air.kind === 'para' ? this.view.reach && this.view.reach.has(cell) : this.view.attack && this.view.attack.includes(cell);
      if (ok) return this.doAir(cell);
      this.air = null; this.view.reach = null; this.view.attack = null; this.view.dirty = true; this.toast('출격을 취소했습니다.');
      return;
    }
    if (u && !u.dead) {
      if (this.view.attack && this.view.attack.includes(cell)) return this.doAttack(u, cell);
      if (this.view.reach && this.view.reach.has(cell)) return this.doMove(u, cell);
    }
    const there = g.unitAtCell(cell);
    if (there && there.owner === P) {
      if (there === u) { // 같은 부대를 한 번 더 누르면 그 칸의 도시/항구 메뉴
        const city = g.map.getCity(cell), port = g.getPortAt(cell);
        if (city && g.cityOwner[city.id] === P.id) return this.openCity(city);
        if (port && g.portOwner(port) === P) return this.openPort(port);
        return;
      }
      return this.select(there);
    }
    this.select(null);
    const city = g.map.getCity(cell);
    // 도시 위 다른 나라 부대: 먼저 부대 정보, 한 번 더 누르면 도시
    if (there && (g.battle || there !== u)) {
      if (city) { const cs = g.cs(city), o = g.cityOwnerOf(city); this.toast(`${city.ko} · ${o ? o.ko : '주인 없음'} · 체력 ${cs.hp}/${cs.maxHp}${g.battle && g.battle.city === city.id ? ' · 목표' : g.battle ? '' : ' · 한 번 더 누르면 도시 정보'}`); }
      return this.openForeignUnit(there);
    }
    if (city) return this.openCity(city);
    const port = g.getPortAt(cell);
    if (port) return this.openPort(port);
    if (there) return this.openForeignUnit(there);
    this.view.mark = cell; this.view.dirty = true;
    const owner = g.nation(g.map.country[cell]);
    const terrain = g.map.isSea(cell) ? '바다' : g.map.terrain[cell] === UNUSED ? '지나갈 수 없는 땅' : g.map.mountain[cell] ? '산 (이동력 2)' : '평지';
    if (owner && owner !== P) this.toast(`${owner.ko} · ${g.dip.status(P, owner)} · ${terrain}`);
    else this.toast(`${owner ? '우리 땅' : g.map.isSea(cell) ? '' : '주인 없는 땅'}${owner || !g.map.isSea(cell) ? ' · ' : ''}${terrain}`);
  },

  select(u) {
    const v = this.view;
    this.sel = u && !u.dead ? u : null;
    v.sel = this.sel; v.mark = -1;
    if (this.sel && this.sel.owner === this.g.player) {
      v.reach = this.sel.moves > 0 ? this.g.reachable(this.sel).cells : null;
      const at = this.g.attackTargets(this.sel);
      v.attack = at.length ? at : null;
    } else { v.reach = null; v.attack = null; }
    v.dirty = true;
    this.refreshUnitPanel();
  },

  doMove(u, cell) {
    const r = this.g.tryMove(u, cell);
    if (!r.ok) return this.toast(r.msg, 'bad');
    this.view.reach = null; this.view.attack = null;
    this.view.animateMove(u, [r.from, ...r.path], () => {
      if (r.captured) {
        this.view.baseDirty = true;
        this.toast(`${r.captured.ko}${Ko.hasBatchim(r.captured.ko) ? '을' : '를'} 점령했습니다!`, 'good');
        this.checkGameOver();
      } else if (u.embarked && this.g.map.isSea(cell)) this.toast('수송선에 타서 바다로 나갔습니다. 다음 턴부터 바다로 5칸씩 움직입니다.');
      this.select(u);
      this.refreshHud();
      if (this.g.battle) this.checkBattle(false);
    });
  },

  doAttack(u, cell) {
    const g = this.g;
    const r = g.tryAttack(u, cell);
    if (!r.ok) return this.toast(r.msg, 'bad');
    this.view.boom(cell, r.damage, r.from, { mine: true });
    if (r.splash) for (const x of r.splash) setTimeout(() => this.view.boom(x.cell, x.dmg, -1, { mine: true }), 300);
    if (r.counter) setTimeout(() => { this.view.boom(r.from, r.counter, -1, {}); }, 350);
    this.toast(r.msg, r.lost ? 'bad' : r.killed || (r.city && (r.defender ? r.cityHpLeft : r.hpLeft) <= 0) ? 'good' : '');
    if (r.landed) { this.view.baseDirty = true; if (r.captured) { this.toast(`상륙해서 ${Ko.eulReul(r.captured.ko)} 점령했습니다!`, 'good'); this.checkGameOver(); } }
    this.select(u.dead ? null : u);
    this.refreshHud();
    if (g.battle) setTimeout(() => this.checkBattle(false), 700);
  },

  unitsLeft() { const g = this.g; return g ? g.units.filter(u => u.owner === g.player && !u.dead && (u.moves > 0 || (!u.attacked && g.attackTargets(u).length))) : []; },
  refreshLeft() {
    const el = $('#left-units'); if (!el || !this.g) return;
    const n = this.unitsLeft().length; el.querySelector('b').textContent = n; el.classList.toggle('none', !n);
    const ch = $('#caps-held'), g = this.g;
    if (ch) {
      ch.classList.toggle('hidden', !!g.battle);
      if (!g.battle) { const P = g.player; ch.querySelector('b').textContent = `${g.nations.filter(n => n.capital && n !== P && g.cityOwner[n.capital.id] === P.id).length}/${MODE_GOAL[g.mode || 'campaign']}`; }
    }
  },
  nextUnit() {
    const g = this.g;
    const mine = this.unitsLeft();
    if (!mine.length) { this.toast('모든 부대가 행동을 마쳤습니다. 턴을 종료하세요.'); this.select(null); return; }
    const i = this.sel ? mine.indexOf(this.sel) : -1;
    const u = mine[(i + 1) % mine.length];
    this.select(u);
    this.view.centerOn(u.cell, Math.max(this.view.zoom, 18));
  },

  refreshUnitPanel() {
    this.refreshLeft();
    const el = $('#unit-panel'), u = this.sel, g = this.g;
    if (!u || u.dead) { el.classList.add('hidden'); return; }
    const mine = u.owner === g.player;
    const t = u.type, img = u.embarked ? 'unit_transport' : t.img;
    const city = g.map.getCity(u.cell), port = g.getPortAt(u.cell);
    const status = !mine ? `${u.owner.ko} · ${g.dip.status(g.player, u.owner)}${g.isTrespassing(u) || u.wd ? ' · 철수 중' : ''}` :
      g.isTrespassing(u) || u.wd ? '전쟁이 끝나 남의 땅에서 철수 중입니다. 턴이 끝날 때마다 이동력만큼 우리 땅으로 돌아갑니다.' :
      u.moves > 0 && !u.attacked ? '이동과 공격을 할 수 있습니다. 흰 칸으로 이동, 빨간 칸을 공격.' :
      u.moves > 0 ? '적을 격파해 돌파! 한 번 더 이동할 수 있습니다.' :
      !u.attacked && this.view.attack ? '이동을 마쳤습니다. 빨간 칸을 공격할 수 있습니다.' : '이번 턴 행동을 마쳤습니다.';
    el.innerHTML = `
      <div class="up-head">
        <div class="up-img" style="border-color:${u.owner.color}"><img src="img/${img}.webp" alt=""></div>
        <div style="flex:1;min-width:0">
          <div class="up-name">${esc(u.embarked ? t.ko + ' (수송선)' : t.ko)}${u.n > 1 ? ` <span class="lv">x${u.n}</span>` : ''}</div>
          <div class="up-sub">${CAT_KO[t.cat] || t.cat} · ${esc(u.owner.ko)} · 체력 ${u.hp}/${u.maxHp}${u.n > 1 ? ` · ${u.n}개 중첩` : ''}</div>
          <div class="hpbar"><i style="width:${100 * u.hp / u.maxHp}%"></i></div>
        </div>
      </div>
      <div class="stats"><div>공격<b>${u.atk}</b></div><div>방어<b>${u.def}</b></div><div>이동<b>${mine ? u.moves + '/' : ''}${g.maxMoves(u)}</b></div><div>사거리<b>${g.rangeOf(u)}</b></div></div>
      ${t.splash ? `<div class="up-status">범위 공격: 목표 옆 칸의 적도 피해의 ${t.splash}%를 입습니다.</div>` : ''}
      ${this.moraleHtml(u)}${this.genLineHtml(u, mine)}
      <div class="up-status">${status}</div>
      ${mine ? `<div class="row-btns"><button id="u-next">다음 부대</button>${city && g.cityOwner[city.id] === g.player.id ? '<button id="u-city">도시 메뉴</button>' : ''}${port && g.portOwner(port) === g.player ? '<button id="u-port">항구 메뉴</button>' : ''}<button id="u-done">선택 해제</button></div>` : ''}`;
    el.classList.remove('hidden');
    if (mine) {
      $('#u-next').onclick = () => this.nextUnit();
      $('#u-done').onclick = () => this.select(null);
      if ($('#u-city')) $('#u-city').onclick = () => this.openCity(city);
      if ($('#u-port')) $('#u-port').onclick = () => this.openPort(port);
      if ($('#u-gen')) $('#u-gen').onclick = () => this.openGenPicker(u);
    }
    const ug = document.querySelector('.ugen.has'); // 장군 줄을 누르면 상세 정보(우리·상대 모두)
    if (ug) ug.onclick = e => { e.stopPropagation(); this.openGenInfo(u, u.gen, true); };
  },
  moraleHtml(u) {
    const m = this.g.moraleOf(u); if (!m) return '';
    const info = { high: ['mor_up', '사기 증가', `공격·방어 +15% · ${u.morUp - this.g.turn}턴 남음`], low: ['mor_down', '사기 감소', '양쪽에서 포위됨 · 공격·방어 −15%'],
      broken: ['mor_broken', '전의 상실', '6방향 모두 포위됨 · 공격·방어 −30% · 반격 못 함'] }[m];
    return `<div class="umor ${m}"><img src="img/${info[0]}.webp" alt=""><div><b>${info[1]}</b><small>${info[2]}</small></div></div>`;
  },
  genLineHtml(u, mine) {
    const g = this.g;
    if (!g.gen || typeof Generals === 'undefined') return '';
    if (u.gen) {
      const gn = Generals.get(u.gen), st = g.genStatsOf(u.gen); if (!gn) return '';
      const ci = g.genCat(u);
      return `<div class="ugen has"><img src="${Generals.face(gn)}" alt=""><div class="ugi"><b>${esc(gn.name)}</b> <small>${esc(this.genRankOf(gn))}</small><div>${GEN_CATS[ci][1]} ${Generals.starsHtml(st[ci])} <small>+${Math.round(genBonus(st[ci]) * 100)}% · 체력 +${Math.round(g.genHpBonus(u.gen, ci) * 100)}%</small>${g.genMove(u) ? ` · 이동 +${g.genMove(u)}` : ''}</div></div><button id="u-gen-i" tabindex="-1">정보</button></div>`;
    }
    if (!mine) return '';
    const free = g.genFree(g.player).length;
    return free ? `<div class="ugen none"><span>장군 없음</span><button id="u-gen">장군 배치</button></div>` : '';
  },
  // 게임 안 장군 직위: 우리 장군은 업그레이드까지 반영
  genRankOf(gn) { return Generals.rankName(gn, this.g.gen.ups); },
  // 장군 배치: 얼굴만 보여 주고, 얼굴을 누르면 다섯 능력치와 배치 버튼
  openGenPicker(u) {
    const g = this.g, P = g.player, ci = g.genCat(u);
    if (u.gen) return this.openGenInfo(u, u.gen, true);
    // 이미 배치했거나 전사한 장군은 빼고, 이 부대 병종의 별이 높은 순(같으면 별 합계 순)
    const sum = st => st.reduce((a, b) => a + b, 0);
    const ids = g.genFree(P).filter(id => Generals.get(id))
      .sort((a, b) => { const x = g.genStatsOf(a), y = g.genStatsOf(b); return y[ci] - x[ci] || sum(y) - sum(x); });
    const faces = ids.map(id => {
      const gn = Generals.get(id), n = g.genStatsOf(id)[ci];
      return `<button class="gface" data-pg="${id}"><img src="${Generals.face(gn)}" alt="${esc(gn.name)}"><span class="gfs">${n >= GEN_DIAMOND ? '◆' : '★' + n}</span></button>`;
    }).join('');
    this.openModal(`<div class="sheet-head"><h2>장군 배치</h2><div class="sub">${esc(u.type.ko)} · ${GEN_CATS[ci][1]} 부대</div><button class="x">✕</button></div>
      <div class="scroll"><div class="kv gen-help">얼굴을 누르면 장군 정보가 나옵니다. ${GEN_CATS[ci][1]} 별이 높은 장군부터 보입니다. 한 번 배치하면 바꿀 수 없고, 부대가 전멸하면 장군도 전사합니다.</div>
      <div class="gfaces">${faces || '<div class="kv">배치할 수 있는 장군이 없습니다.</div>'}</div>
</div>`);
    document.querySelectorAll('[data-pg]').forEach(b => b.onclick = () => this.openGenInfo(u, b.dataset.pg));
  },
  openGenInfo(u, id, only) {
    const g = this.g, gn = Generals.get(id), st = g.genStatsOf(id), ci = g.genCat(u), at = g.genUnit(id), hurt = g.genDead(id);
    const c = this.data.countries.find(x => x.code === gn.code) || { ko: gn.code, a2: '' };
    const where = hurt ? '전사' : at === u ? '이 부대를 지휘 중' : at ? `${esc(at.type.ko)} 지휘 중` : '대기 중';
    const rows = GEN_CATS.map(([k, label], i) => `<div class="gstat${i === ci ? ' hit' : ''}"><span class="gl">${label}</span>${Generals.starsHtml(st[i])}<small class="gfx">${i === 4 ? (genMoveBonus(st[i]) ? '이동 +' + genMoveBonus(st[i]) : '') : `+${Math.round(genBonus(st[i]) * 100)}%${st[i] >= GEN_DIAMOND ? ' · 체력 +50%' : ''}`}</small></div>`).join('');
    const btn = hurt ? '<button disabled>전사한 장군</button>' : at === u ? '' : at ? '<button disabled>다른 부대를 지휘 중</button>'
      : u.gen ? '<button disabled>이 부대에는 이미 장군이 있음</button>' : `<button class="gold" id="gi-go">이 부대에 배치할까요?</button>`;
    this.openModal(`<div class="sheet-head"><h2>장군 정보</h2><div class="sub">${u.owner === g.player ? '' : esc(u.owner.ko) + ' · '}${esc(u.type.ko)} · ${GEN_CATS[ci][1]} 부대</div><button class="x">✕</button></div>
      <div class="scroll"><div class="gdetail"><img src="${Generals.face(gn)}" alt=""><div><div class="gdn">${esc(gn.name)}</div><div class="gdr">${esc(this.genRankOf(gn))} · ${flagEmoji(c.a2)} ${esc(c.ko)}</div><div class="gown">${where} · 이 부대 체력 +${Math.round(g.genHpBonus(id, ci) * 100)}%</div></div></div>
      <div class="gstats">${rows}</div>
      <div class="kv gen-help">이 부대(${GEN_CATS[ci][1]})에는 ${GEN_CATS[ci][1]} 별이 적용됩니다. 별 1개마다 공격·방어 +${Math.round(GEN_BONUS_PER_STAR * 100)}%, 다이아 별은 +50%. 한 번 배치하면 바꿀 수 없고, 부대가 전멸하면 장군도 전사합니다.</div>
      <div class="row-btns">${only ? '<button id="gi-close">닫기</button>' : '<button id="gi-back">‹ 얼굴 목록</button>'}${btn}</div></div>`);
    if ($('#gi-back')) $('#gi-back').onclick = () => this.openGenPicker(u);
    if ($('#gi-close')) $('#gi-close').onclick = () => this.closeModal();
    if ($('#gi-go')) $('#gi-go').onclick = () => {
      if (!$('#gi-go').dataset.sure) { $('#gi-go').dataset.sure = 1; $('#gi-go').textContent = '정말 배치할까요? 다시 바꿀 수 없습니다'; return; }
      const why = g.assignGeneral(u, id);
      this.toast(why || `${gn.name}을(를) 배치했습니다.`, why ? 'bad' : 'good');
      this.closeModal(); this.view.dirty = true; this.select(u);
    };
  },

  openForeignUnit(u) {
    this.sel = u; this.view.sel = u; this.view.reach = null; this.view.attack = null; this.view.dirty = true;
    this.refreshUnitPanel();
  },

  // ---------- 도시 ----------
  costHtml(cost) {
    const P = this.g.player;
    const parts = RES.filter(r => cost[r]).map(r => `<span class="${cost[r] > P.res[r] ? 'lack' : ''}"><img src="img/res_${r}.webp" alt="">${cost[r]}</span>`);
    return `<span class="cost">${parts.join('') || '<span>무료</span>'}</span>`;
  },

  openCity(city, tab) {
    if (this.g.battle) {
      const o = this.g.cityOwnerOf(city), s = this.g.cs(city);
      return this.toast(`${city.ko} · ${o ? o.ko : '주인 없음'} · 체력 ${s.hp}/${s.maxHp}${this.g.battle.city === city.id ? ' · 목표' : ''}`);
    }
    const g = this.g, P = g.player, s = g.cs(city), owner = g.cityOwnerOf(city);
    this.view.mark = city.cell; this.view.dirty = true;
    const mine = owner === P;
    const port = g.getPortAt(city.cell);
    tab = tab || 'build';
    const head = `
      <div class="sheet-head">
        <span class="chip" style="background:${owner ? owner.color : '#999'};width:22px;height:22px"></span>
        <div><h2>${city.capital ? '★ ' : ''}${esc(city.ko)} <span class="lv">Lv.${s.lv.city_level}</span></h2>
        <div class="sub">${owner ? esc(owner.ko) : '주인 없음'}${owner && owner.capital === city ? ' 수도' : ''} · 체력 ${s.hp}/${s.maxHp}${!mine && owner ? ' · ' + g.dip.status(P, owner) : ''}</div>
        <div class="hpbar" style="width:180px"><i style="width:${100 * s.hp / s.maxHp}%;background:${s.hp <= 0 ? 'var(--neg)' : 'var(--money)'}"></i></div></div>
        <button class="x" id="sx">✕</button>
      </div>`;
    let body;
    if (!mine) {
      const bonus = g.rules.bonusCities.find(b => b.city === city);
      body = `<div class="scroll">
        <div class="kv">도시 레벨 <b>${s.lv.city_level}</b> · 공장 <b>Lv.${s.lv.factory}</b> · 병원 <b>Lv.${s.lv.hospital}</b></div>
        ${bonus ? `<div class="kv">보너스 도시: <b>${esc(bonus.reason)}</b> · ${this.costHtml(bonus.amt).replace('cost', 'cost" style="color:var(--pos)')}</div>` : ''}
        <div class="kv" style="margin-top:8px">${owner && g.dip.atWar(P, owner) ? '전쟁 중인 나라의 도시입니다. 옆 칸에서 공격해 체력을 0으로 만든 뒤 부대를 들여보내면 점령합니다. 점령하면 주변 땅도 우리 땅이 됩니다.' : '전쟁 중이 아니면 공격할 수 없습니다. 외교 창에서 선전포고할 수 있습니다.'}</div>
        ${owner ? '<div class="row-btns"><button id="c-dip">외교 창 열기</button></div>' : ''}
      </div>`;
    } else if (tab === 'build') {
      body = `<div class="seg"><button class="on">건물</button><button id="t-prod">부대 생산</button><button id="t-air">공항</button>${port ? '<button id="t-port">항구</button>' : ''}</div><div class="scroll">` + BUILDINGS.map(b => {
        const def = g.rules.buildings[b], lv = s.lv[b];
        const [eff, fn] = B_EFFECT[b];
        const why = g.canUpgrade(P, city, b);
        const max = lv >= def.max_level;
        return `<div class="item"><div class="ic"><img src="img/${B_ICON[b]}.webp" alt=""></div><div class="body">
          <div class="t">${esc(def.name_ko)}<span class="lv">Lv.${lv}/${def.max_level}</span></div>
          <div class="d">${esc(def.desc)}</div>
          <div class="d">지금: ${fn(g.rules.bEffect(b, eff, lv))}${max ? '' : ` → 다음: ${fn(g.rules.bEffect(b, eff, lv + 1))}`}</div>
          ${max ? '' : this.costHtml(g.upgradeCost(b, lv + 1))}
          ${why && !max ? `<div class="why">${esc(why)}</div>` : ''}
        </div><button class="${why ? '' : 'gold'}" data-up="${b}" ${why ? 'disabled' : ''}>${max ? '최대' : '올리기'}</button></div>`;
      }).join('') + '</div>';
    } else if (tab === 'air') {
      const k = this.stack, alv = s.lv.airfield || 0;
      // 기체마다 한 줄: 연구 전이면 연구 버튼, 연구 뒤면 출격 버튼
      const DESC = { heli: '가까운 적을 싸게 공격합니다.', fighter: '먼 적 부대·도시를 공격합니다.', b2: '아주 먼 곳까지 날아가 목표와 주변 칸의 적까지 폭격합니다.' };
      const strike = AIR_STRIKE.map(kind => { const A = AIR[kind], done = g.airResearched(P, kind), why = done ? g.canBomb(P, city, kind) : g.canAirResearch(P, city, kind);
        return `<div class="item air"><div class="ic"><img src="img/${A.img}.webp" alt=""></div><div class="body"><div class="t">${A.ko}<span class="lv">공항 ${A.tier} · 일회용</span></div>
          <div class="d">${DESC[kind]} 사거리 ${A.range(Math.max(alv, A.tier))}칸 · 공격 ${A.atk(Math.max(alv, A.tier))}${A.splash ? ` · 주변 ${A.splash}%` : ''}</div>
          ${done ? this.costHtml(A.cost) : '연구: ' + this.costHtml(A.research)}${why ? `<div class="why">${esc(why)}</div>` : ''}</div>
          <button class="${why ? '' : 'gold'}" ${done ? `data-strike="${kind}"` : `data-ares="${kind}"`} ${why ? 'disabled' : ''}>${done ? '출격' : '연구'}</button></div>`; }).join('');
      const paraRes = g.airResearched(P, 'para') ? '' : (() => { const why = g.canAirResearch(P, city, 'para');
        return `<div class="item air"><div class="ic"><img src="img/air_transport.webp" alt=""></div><div class="body"><div class="t">수송기 · 낙하산병<span class="lv">공항 1 · 일회용</span></div>
          <div class="d">도시의 지상 병종을 2배 비용으로 먼 칸에 떨어뜨립니다.</div>연구: ${this.costHtml(AIR.para.research)}${why ? `<div class="why">${esc(why)}</div>` : ''}</div>
          <button class="${why ? '' : 'gold'}" data-ares="para" ${why ? 'disabled' : ''}>연구</button></div>`; })();
      const para = g.airResearched(P, 'para') ? `<div class="sec-title">수송기 · 낙하산병 · 사거리 ${g.airRange(city, 'para')}칸 · 비용 2배</div>${this.stackPicker()}` +
        g.rules.unitTypes.filter(t => !t.naval).map(t => { const why = g.canPara(P, city, t, true, k);
          return `<div class="item"><div class="ic"><img src="img/${t.img}.webp" alt=""></div><div class="body">
            <div class="t">${esc(t.ko)}${k > 1 ? ` x${k}` : ''}<span class="lv">${CAT_KO[t.cat]} · 공장 ${t.tier}</span></div>
            ${this.costHtml(g.paraCost(t, k))}${why ? `<div class="why">${esc(why)}</div>` : ''}</div>
            <button class="${why ? '' : 'gold'}" data-para="${t.id}" ${why ? 'disabled' : ''}>투하</button></div>`; }).join('') : '';
      body = `<div class="seg"><button id="t-build">건물</button><button id="t-prod">부대 생산</button><button class="on">공항</button>${port ? '<button id="t-port">항구</button>' : ''}</div>
        <div class="scroll"><div class="kv" style="margin-bottom:6px">공항 Lv.${alv} · 공항 하나는 턴마다 한 번 출격 · 모든 기체는 한 번 쓰면 끝${alv ? '' : ' · 건물 탭에서 공항을 먼저 지으세요'}${s.lastAir === g.turn ? ' · <b>이번 턴 출격 완료</b>' : ''}</div>
        <div class="sec-title">공격 기체</div>${strike}${paraRes}${para}</div>`;
    } else {
      const k = this.stack;
      body = `<div class="seg"><button id="t-build">건물</button><button class="on">부대 생산</button><button id="t-air">공항</button>${port ? '<button id="t-port">항구</button>' : ''}</div>
        <div class="scroll">${this.stackPicker()}<div class="kv" style="margin-bottom:6px">공장 Lv.${s.lv.factory} · 부대 수 <b>${g.unitUsed(P)}/${g.unitCap(P)}</b> (도시 레벨 1당 ${UNITS_PER_CITY_LEVEL}, 겹치면 개수만큼, 마지막 단계는 2배) · 한 도시에서 턴마다 1부대.</div>` +
        g.rules.unitTypes.filter(t => !t.naval).map(t => {
          const why = g.canProduce(P, city, t, true, k);
          return `<div class="item"><div class="ic"><img src="img/${t.img}.webp" alt=""></div><div class="body">
            <div class="t">${esc(t.ko)}${k > 1 ? ` x${k}` : ''}<span class="lv">${CAT_KO[t.cat]} · 공장 ${t.tier}</span></div>
            <div class="d">체력 ${t.hp * k} · 공격 ${t.atk * k} · 방어 ${t.def * k} · 이동 ${t.moves}${t.range > 1 ? ' · 사거리 ' + t.range : ''}${t.splash ? ` · 주변 적 ${t.splash}% 피해` : ''}</div>
            ${this.costHtml(stackCost(t.cost, k))}${why ? `<div class="why">${esc(why)}</div>` : ''}
          </div><button class="${why ? '' : 'gold'}" data-prod="${t.id}" ${why ? 'disabled' : ''}>생산</button></div>`;
        }).join('') + '</div>';
    }
    this.openSheet(head + body);
    $('#sx').onclick = () => this.closeSheet();
    if ($('#c-dip')) $('#c-dip').onclick = () => { this.closeSheet(); this.openDiplomacy(owner); };
    if ($('#t-prod')) $('#t-prod').onclick = () => this.openCity(city, 'prod');
    if ($('#t-build')) $('#t-build').onclick = () => this.openCity(city, 'build');
    if ($('#t-port')) $('#t-port').onclick = () => this.openPort(port);
    if ($('#t-air')) $('#t-air').onclick = () => this.openCity(city, 'air');
    this.bindStack(() => this.openCity(city, tab === 'air' ? 'air' : 'prod'));
    document.querySelectorAll('[data-ares]').forEach(b => b.onclick = () => {
      const r = g.tryAirResearch(P, city, b.dataset.ares); this.toast(r.msg, r.ok ? 'good' : 'bad'); this.refreshHud(); this.openCity(city, 'air');
    });
    document.querySelectorAll('[data-strike]').forEach(b => b.onclick = () => this.startAir({ kind: b.dataset.strike, city }));
    document.querySelectorAll('[data-para]').forEach(b => b.onclick = () => this.startAir({ kind: 'para', city, type: g.rules.unitById[b.dataset.para], stack: this.stack }));
    document.querySelectorAll('[data-up]').forEach(b => b.onclick = () => {
      const why = g.tryUpgrade(P, city, b.dataset.up);
      if (why) this.toast(why, 'bad');
      else this.toast(`${g.rules.buildings[b.dataset.up].name_ko}${b.dataset.up === 'city_level' ? '를' : '을'} Lv.${s.lv[b.dataset.up]}로 올렸습니다.`, 'good');
      this.refreshHud(); this.openCity(city, 'build');
    });
    document.querySelectorAll('[data-prod]').forEach(b => b.onclick = () => {
      const r = g.tryProduce(P, city, g.rules.unitById[b.dataset.prod], this.stack);
      this.toast(r.msg, r.ok ? 'good' : 'bad');
      this.view.dirty = true; this.refreshHud();
      if (r.ok) this.closeSheet(); else this.openCity(city, 'prod');
    });
  },

  openPort(port) {
    if (this.g.battle) return this.toast('전투 중에는 항구에서 생산할 수 없습니다.');
    const g = this.g, P = g.player, owner = g.portOwner(port), lv = g.portLevel[port.id];
    this.view.mark = port.cell; this.view.dirty = true;
    const mine = owner === P;
    const head = `<div class="sheet-head"><div class="ic"><img src="img/port.webp" alt="" style="width:30px"></div>
      <div><h2>${esc(port.ko)} 항구 <span class="lv">Lv.${lv}</span></h2><div class="sub">${owner ? esc(owner.ko) : '주인 없음'} · 우리 부대가 항구 칸에서 바다로 나가면 수송선이 됩니다.</div></div>
      <button class="x" id="sx">✕</button></div>`;
    let body = '';
    if (mine) {
      const why = g.canUpgradePort(P, port);
      body = `<div class="scroll">
        <div class="item"><div class="ic"><img src="img/port.webp" alt=""></div><div class="body"><div class="t">항구 레벨<span class="lv">Lv.${lv}/${g.rules.portMax}</span></div>
        <div class="d">레벨이 오르면 더 큰 함정을 연구하고 만들 수 있습니다.</div>${lv < g.rules.portMax ? this.costHtml(g.portUpgradeCost(port)) : ''}${why ? `<div class="why">${esc(why)}</div>` : ''}</div>
        <button class="${why ? '' : 'gold'}" id="p-up" ${why ? 'disabled' : ''}>올리기</button></div>` + this.stackPicker() +
        g.rules.unitTypes.filter(t => t.naval).map(t => {
          const researched = g.isResearched(P, t);
          const k = this.stack;
          const why2 = researched ? g.canProduceAtPort(P, port, t, true, k) : g.canResearch(P, port, t);
          return `<div class="item"><div class="ic"><img src="img/${t.img}.webp" alt=""></div><div class="body">
            <div class="t">${esc(t.ko)}${researched && k > 1 ? ` x${k}` : ''}<span class="lv">항구 ${t.portTier}${researched ? '' : ' · 연구 필요'}</span></div>
            <div class="d">체력 ${t.hp * (researched ? k : 1)} · 공격 ${t.atk * (researched ? k : 1)} · 방어 ${t.def * (researched ? k : 1)} · 이동 ${t.moves}${t.range > 1 ? ' · 사거리 ' + t.range : ''}</div>
            ${researched ? this.costHtml(stackCost(t.cost, k)) : '연구: ' + this.costHtml(t.research)}${why2 ? `<div class="why">${esc(why2)}</div>` : ''}
          </div><button class="${why2 ? '' : 'gold'}" data-ship="${t.id}" data-res="${researched ? 0 : 1}" ${why2 ? 'disabled' : ''}>${researched ? '생산' : '연구'}</button></div>`;
        }).join('') + '</div>';
    } else body = `<div class="scroll"><div class="kv">${owner ? esc(owner.ko) + '의 항구입니다.' : ''} 항구는 그 칸의 땅 주인을 따라갑니다. 주변 도시를 점령하면 항구도 우리 것이 됩니다.</div></div>`;
    this.openSheet(head + body);
    $('#sx').onclick = () => this.closeSheet();
    this.bindStack(() => this.openPort(port));
    if ($('#p-up')) $('#p-up').onclick = () => {
      const w = g.tryUpgradePort(P, port);
      this.toast(w || `${port.ko} 항구를 Lv.${g.portLevel[port.id]}로 올렸습니다.`, w ? 'bad' : 'good');
      this.refreshHud(); this.view.dirty = true; this.openPort(port);
    };
    document.querySelectorAll('[data-ship]').forEach(b => b.onclick = () => {
      const t = g.rules.unitById[b.dataset.ship];
      const r = b.dataset.res === '1' ? g.tryResearch(P, port, t) : g.tryProduceAtPort(P, port, t, this.stack);
      this.toast(r.msg, r.ok ? 'good' : 'bad');
      this.refreshHud(); this.view.dirty = true;
      if (r.ok && r.unit) this.closeSheet(); else this.openPort(port);
    });
  },

  stack: 1,
  stackPicker() {
    return `<div class="kv" style="margin:2px 0 4px">한 번에 겹쳐 만들기 (비용·체력·공격·방어 x개수, 이동·사거리는 그대로)</div>
      <div class="seg" style="padding:0 0 8px">${[1, 2, 3, 4].map(k => `<button data-stack="${k}" class="${this.stack === k ? 'on' : ''}">${k}개</button>`).join('')}</div>`;
  },
  bindStack(reopen) {
    document.querySelectorAll('[data-stack]').forEach(b => b.onclick = () => { this.stack = +b.dataset.stack; reopen(); });
  },

  openSheet(html) { const s = $('#sheet'); s.innerHTML = html; s.classList.remove('hidden'); },
  closeSheet() { $('#sheet').classList.add('hidden'); if (this.view.mark >= 0) { this.view.mark = -1; this.view.dirty = true; } },

  // ---------- 가운데 창 ----------
  openModal(html, locked) {
    this.modalLocked = !!locked;
    $('#modal').innerHTML = html;
    $('#modal-back').classList.remove('hidden');
    const x = $('#modal .x'); if (x) x.onclick = () => this.closeModal();
  },
  closeModal() { $('#modal-back').classList.add('hidden'); this.modalLocked = false; },
  guardClicks() { this.clickGuard = performance.now() + 450; },
  modalOpen() { return !$('#modal-back').classList.contains('hidden'); },

  openEconomy() {
    const g = this.g, P = g.player;
    const rows = g.incomeBreakdown(P);
    const td = (a, r) => `<td style="color:var(--${r})">${a[r] ? '+' + a[r] : ''}</td>`;
    this.openModal(`<div class="sheet-head"><h2>경제</h2><button class="x">✕</button></div><div class="scroll">
      <table class="inc"><tr><th>수입원</th>${RES.map(r => `<th>${RES_KO[r]}</th>`).join('')}</tr>
      ${rows.map(row => `<tr><td>${esc(row.label)}</td>${RES.map(r => td(row.amt, r)).join('')}</tr>`).join('')}
      <tr><th>턴당 합계</th>${RES.map(r => `<th style="color:var(--${r})">+${P.inc[r]}</th>`).join('')}</tr></table>
      <div class="kv" style="margin-top:10px">수도 레벨이 오르면 기본 수입이 늘고, 실제 경제 중심지(보너스 도시)를 가지면 추가 수입이 들어옵니다. 수도를 빼앗기면 기본 수입이 0이 됩니다. 연구소·배급소는 도시 메뉴에서 지을 수 있습니다.</div>
      <div class="kv">우리 도시 <b>${P.cityCount}</b>곳 · 부대 <b>${g.units.filter(u => u.owner === P).length}</b> · 군사력 <b>${Math.round(g.strength(P))}</b></div></div>`);
  },

  openMilitary() {
    const g = this.g, P = g.player;
    const mine = g.units.filter(u => u.owner === P);
    const used = g.unitUsed(P), cap = g.unitCap(P), pct = cap ? Math.min(100, Math.round(used / cap * 100)) : 100;
    this.openModal(`<div class="sheet-head"><h2>군사 · 부대 ${mine.length}</h2><button class="x">✕</button></div><div class="scroll">
      <div class="unitcap"><div class="uc-top"><span>부대 수</span><b>${used} / ${cap}</b></div>
        <div class="uc-bar"><i style="width:${pct}%;background:${used >= cap ? 'var(--neg)' : pct >= 80 ? '#e8c65a' : 'var(--pos)'}"></i></div>
        <div class="uc-sub">${used >= cap ? '한도가 다 찼습니다. 도시 레벨을 올리거나 도시를 더 차지하면 늘어납니다.' : `앞으로 ${cap - used}개 더 생산할 수 있습니다.`} 도시 레벨 1당 ${UNITS_PER_CITY_LEVEL} · 겹친 부대는 개수만큼 · 마지막 단계 부대는 2배</div></div>
      ${mine.map(u => {
        const city = g.map.getCity(u.cell);
        return `<div class="item" data-u="${u.id}" style="cursor:pointer"><div class="ic"><img src="img/${u.embarked ? 'unit_transport' : u.type.img}.webp" alt=""></div><div class="body">
          <div class="t">${esc(u.type.ko)}${u.embarked ? ' (수송선)' : ''}<span class="lv">${u.n > 1 ? 'x' + u.n + ' · ' : ''}체력 ${u.hp}/${u.maxHp}</span></div>
          <div class="d">${city ? esc(city.ko) : '야전'} · ${u.moves > 0 ? '이동 가능' : '이동 끝'} · ${u.attacked ? '공격 끝' : '공격 가능'}</div></div></div>`;
      }).join('') || '<div class="kv">부대가 없습니다. 도시 메뉴에서 생산하세요.</div>'}</div>`);
    document.querySelectorAll('[data-u]').forEach(el => el.onclick = () => {
      const u = g.units.find(x => x.id === +el.dataset.u);
      this.closeModal(); this.select(u); this.view.centerOn(u.cell, Math.max(18, this.view.zoom));
    });
  },

  openMenu() {
    if (this.g.battle) return this.openBattleMenu();
    this.openModal(`<div class="sheet-head"><h2>게임</h2><button class="x">✕</button></div><div class="scroll">
      <div class="kv">지금 상황을 이 기기에 저장합니다. 턴을 마칠 때와 앱을 닫거나 다른 앱으로 넘어갈 때도 자동으로 저장됩니다. 시작 화면의 '이어하기'로 이어서 할 수 있습니다.</div>
      <div class="row-btns"><button id="m-save" class="gold">저장</button><button id="m-home">저장하고 시작 화면</button></div>
      <div class="row-btns"><button id="m-help">하는 법</button><button id="m-new" class="danger">새 게임</button></div>
      <div class="kv" style="margin-top:12px">${this.g.mode === 'conquest' ? `정복 모드(${CONQ_DIFFS[this.g.cdiff ?? 1].ko}): 다른 나라 수도 25곳을 차지하면 승리하고 명예메달 ${CONQ_DIFFS[this.g.cdiff ?? 1].medals.toLocaleString('ko-KR')}개를 받습니다.` : '캠페인: 다른 나라 수도 10곳을 차지하면 승리합니다.'} 공군·핵은 아직 없습니다.</div></div>`);
    $('#m-save').onclick = () => { this.save(); this.closeModal(); this.toast(`저장했습니다. (${this.g.dateLabel()} · 턴 ${this.g.turn})`, 'good'); };
    $('#m-help').onclick = () => this.showHelp(false);
    $('#m-home').onclick = () => { this.save(); this.closeModal(); this.select(null); this.closeSheet(); this.showStart(); };
    $('#m-new').onclick = () => this.confirm('지금 게임을 버리고 새로 시작할까요?', '새 게임', () => { this.dropSave('conq'); this.closeModal(); this.select(null); this.showStart(); });
  },

  showHelp(first) {
    const g = this.g, conq = g.mode === 'conquest', D = conq ? CONQ_DIFFS[g.cdiff ?? 1] : null, goal = MODE_GOAL[g.mode || 'campaign'];
    const goalLi = conq
      ? `<li><b>목표</b>: 다른 나라 수도 ${goal}곳을 차지하면 승리하고 명예메달 ${D.medals.toLocaleString('ko-KR')}개를 받습니다(난이도 ${D.ko}). 지금까지 차지한 수도 수는 위쪽 외교 버튼 오른쪽에 나옵니다. 우리 마지막 도시를 잃으면 패배합니다.${D.stackUp ? ' 이 난이도에서는 다른 나라들이 더 많이 쌓인 부대로 시작하고 더 빨리 쳐들어옵니다.' : ''}</li>`
      : `<li><b>목표</b>: 다른 나라 수도 ${goal}곳을 차지하면 승리합니다. 우리 마지막 도시를 잃으면 패배합니다.</li>`;
    this.openModal(`<div class="sheet-head"><h2>${first ? esc(g.player.ko) + '의 지도자가 되었습니다' : '하는 법'}</h2><button class="x">✕</button></div><div class="scroll help"><ul>
      ${goalLi}
      <li><b>지도</b>: 끌어서 이동, 두 손가락(또는 마우스 휠)으로 확대·축소. 왼쪽 위 국기를 누르면 수도로 돌아옵니다.</li>
      <li><b>부대</b>: 우리 부대를 누르면 흰 칸(이동)과 빨간 칸(공격)이 보입니다. 한 턴에 한 번 이동하고 한 번 공격하며, <b>공격하면 그 턴 이동은 끝</b>입니다. 단 전차류가 적 부대를 격파하면 '돌파'로 한 번 더 이동할 수 있습니다. 공격받은 부대는 사거리 안이면 반격합니다. 부대 숫자(x2~x4)는 중첩으로, 높을수록 강합니다. 포병은 멀리서 쏘고, 다연장 로켓포는 목표 옆의 적까지 칩니다.</li>
      <li><b>사기</b>: 적을 격파하면 일정 확률로 사기가 올라 강해집니다. 양쪽에서 적에게 둘러싸이면 사기가 떨어지고, 6방향 모두 둘러싸이면 전의를 잃어 반격하지 못합니다. 부대 왼쪽 위 아이콘으로 보입니다.</li>
      <li><b>장군</b>: 우리 나라 장군은 처음부터 부대에 배치되어 있습니다. 캠페인에서 얻은 장군은 부대를 누르고 '장군 배치'로 넣습니다. 그 병종 별 1개마다 공격·방어가 오르고, 다이아 별은 +50%에 체력 +50%. 계급이 높을수록 부대 체력도 오릅니다(소위 +2% ~ 원수 +20%). 한 번 배치하면 바꿀 수 없고 부대가 전멸하면 장군도 전사합니다.</li>
      <li><b>점령</b>: 전쟁 중인 나라의 도시를 공격해 체력을 0으로 만들고 부대를 들여보내면 도시와 주변 땅이 우리 것이 됩니다. 도시 위의 부대를 치면 도시도 함께 피해를 입습니다.</li>
      <li><b>도시</b>: 우리 도시를 누르면 건물을 올리고 부대를 생산합니다. 공장 레벨이 높을수록 강한 부대를 만듭니다. 공항을 올리고 연구하면 낙하산병(먼 곳에 부대 투입, 비용 두 배)과 폭격헬기·전투기·B-2 폭격(한 번 쓰고 끝)을 쓸 수 있습니다.</li>
      <li><b>바다</b>: 우리 항구나 동맹국 항구 칸의 부대가 바다로 나가면 수송선이 됩니다. 다른 나라도 배로 건너와 상륙하니 해안을 지키세요. 함정은 항구 메뉴에서 연구하고 만듭니다.</li>
      <li><b>외교</b>: 원조로 관계를 올리고, 동맹(최대 ${MAX_ALLIANCES}개국)·참전을 요청하거나 선전포고합니다. 동맹국과, 동맹의 동맹처럼 같은 동맹으로 이어진 나라는 땅과 부대를 지나갈 수 있고 서로 선전포고할 수 없습니다. 휴전하면 상대 땅에 있던 부대는 턴마다 우리 땅으로 돌아옵니다. 이웃이 군대를 모은다는 경고가 오면 원조로 전쟁을 피할 수 있습니다.</li>
      <li><b>턴 종료</b>: 다른 나라가 움직이고, 자원이 들어오고, 한 계절이 지납니다. 옆의 '남은 부대'를 누르면 아직 행동할 수 있는 부대로 차례로 이동합니다.</li></ul>
      <div class="row-btns"><button class="gold" id="h-ok">${first ? '시작하기' : '닫기'}</button></div></div>`);
    $('#h-ok').onclick = () => this.closeModal();
  },

  confirm(text, okLabel, onOk, danger = true) {
    this.openModal(`<div class="sheet-head"><h2>확인</h2><button class="x">✕</button></div><div class="scroll"><div style="font-size:15px;margin:4px 0 12px">${esc(text)}</div>
      <div class="row-btns"><button id="cf-no">취소</button><button id="cf-ok" class="${danger ? 'danger' : 'gold'}">${esc(okLabel)}</button></div></div>`);
    $('#cf-no').onclick = () => this.closeModal();
    $('#cf-ok').onclick = () => { this.closeModal(); onOk(); };
  },

  // ---------- 외교 ----------
  openDiplomacy(target) {
    const g = this.g, P = g.player, d = g.dip;
    const nbs = new Set(this.ai.neighbors[P.id]);
    const order = n => d.atWar(P, n) ? 0 : d.allied(P, n) ? 1 : nbs.has(n.id) ? 2 : 3;
    let list = g.nations.filter(n => n !== P && n.cityCount > 0 && !n.elim);
    list.sort((a, b) => order(a) - order(b) || g.power(b) - g.power(a) || b.cityCount - a.cityCount);
    let cur = target || list[0];
    let q = '';
    const renderList = () => {
      const shown = q ? list.filter(n => n.ko.includes(q)) : list;
      $('#dl').innerHTML = shown.map(n => {
        const st = d.status(P, n);
        return `<div class="nrow${n === cur ? ' on' : ''}" data-n="${n.id}"><span class="chip" style="background:${n.color}"></span>${esc(n.ko)}<span class="nfl">${flagEmoji((g.map.countries[n.id] || {}).a2)}</span><span class="badge ${st === '전쟁 중' ? 'war' : st === '동맹' ? 'ally' : ''}">${nbs.has(n.id) && st === '중립' ? '이웃' : st}</span></div>`;
      }).join('');
      document.querySelectorAll('[data-n]').forEach(el => el.onclick = () => { cur = g.nations[+el.dataset.n]; renderList(); renderDetail(); });
    };
    const renderDetail = () => {
      const n = cur, rel = d.rel(P, n), st = d.status(P, n), pw = g.power(n);
      const atWar = d.atWar(P, n), allied = d.allied(P, n), truce = d.truceLeft(P, n), cf = d.cfLeft(P, n);
      const aidCost = d.aidCost(n), alCost = d.allianceCost(n), jwCost = d.joinWarCost(n);
      const targets = d.joinWarTargets(P, n);
      const warn = this.ai.warnings.find(w => w.by === n);
      const btn = (id, label, sub, cls, disabled) => `<button id="${id}" class="${cls || ''}" ${disabled ? 'disabled' : ''}><b>${label}</b><small>${sub}</small></button>`;
      $('#dd').innerHTML = `
        <h3><span class="chip" style="background:${n.color};width:20px;height:20px"></span>${esc(n.ko)}<span class="nfl">${flagEmoji((g.map.countries[n.id] || {}).a2)}</span></h3>
        <div class="kv">상태 <b>${st}</b>${cf ? ` · ${cf}턴 뒤 전쟁 재개` : ''}${truce ? ` · 종전 후 ${truce}턴 동안 선전포고 불가` : ''} · 국력 <b>${'★'.repeat(pw)}</b> · 도시 <b>${n.cityCount}</b> · 군사력 <b>${Math.round(g.strength(n))}</b> (우리 ${Math.round(g.strength(P))})</div>
        <div class="kv">관계 <b>${rel}</b></div>
        <div class="relbar"><i style="${rel >= 0 ? `left:50%;width:${rel / 2}%;background:var(--pos)` : `right:50%;width:${-rel / 2}%;background:var(--neg)`}"></i></div>
        ${warn ? `<div class="ev warn">이 나라가 국경에 군대를 모으고 있습니다. ${Math.max(0, warn.turn - g.turn)}턴 안에 관계를 ${AI_SET.calmRelation} 이상으로 올리세요.</div>` : ''}
        ${d.alliesOf(n).length ? `<div class="kv">동맹: ${d.alliesOf(n).map(a => esc(a.ko) + (d.leaderOf(n, a) === a ? '(동맹장)' : '')).join(', ')}</div>` : ''}
        ${d.enemiesOf(n).length ? `<div class="kv">전쟁 상대: ${d.enemiesOf(n).map(a => esc(a.ko)).join(', ')}</div>` : ''}
        <div class="dip-actions">
          ${btn('d-aid', '자원 원조', `${costText(aidCost)} · 관계 +${d.aidGain(n)}`, '', atWar)}
          ${atWar ? `<div class="kv" style="margin:2px 0 -2px">종전하며 줄 자원 (많이 줄수록 받아들일 확률이 올라갑니다)</div>
            <div class="seg trib">${TRIBUTE_KO.map((k, i) => `<button data-trib="${i}" class="${(this.tribLv || 0) === i ? 'on' : ''}">${k}</button>`).join('')}</div>` +
            btn('d-peace', '종전 제안', d.askedThisTurn('peace', P, n) ? '이번 턴에 이미 제안했습니다. 다음 턴에 다시 할 수 있습니다' : `전쟁을 끝내고 중립으로 · 확률 ${d.peaceChance(P, n, this.tribLv || 0)}%${this.tribLv ? ` · ${costText(d.tributeFor(P, this.tribLv))}을(를) 먼저 보냄(거절돼도 못 돌려받음)` : ''}`, 'blue', d.askedThisTurn('peace', P, n)) +
            (d.canDemand(P, n) ? `<div class="kv" style="margin:6px 0 -2px">배상 요구 (우리가 ${DEMAND_RATIO}배 이상 강할 때, 지금 ${((g.strength(P) + 1) / (g.strength(n) + 1)).toFixed(1)}배): 받을 자원과 양을 고르세요. 강할수록 더 많이 받습니다</div>
            <div class="seg dres">${RES.map(r => `<button data-dres="${r}" class="${(this.demRes || 'money') === r ? 'on' : ''}">${RES_KO[r]}</button>`).join('')}</div>
            <div class="seg dlv">${DEMAND_KO.map((k, i) => `<button data-dlv="${i}" class="${(this.demLv || 0) === i ? 'on' : ''}">${k} ${Math.round(d.demandShare(P, n, i) * 100)}%</button>`).join('')}</div>` +
              btn('d-demand', '배상 받고 종전', d.askedThisTurn('peace', P, n) ? '이번 턴에 이미 제안했습니다. 다음 턴에 다시 할 수 있습니다' : `${costText(d.demandFor(n, this.demRes || 'money', this.demLv || 0))}을(를) 받고 중립으로 · 확률 ${d.demandChance(P, n, this.demLv || 0)}% · 거절당하면 관계 -5`, 'gold', d.askedThisTurn('peace', P, n)) : '') +
            btn('d-cf', '휴전 제안', cf ? `이미 휴전 중 (${cf}턴 남음)` : d.askedThisTurn('cf', P, n) ? '이번 턴에 이미 제안했습니다' : `${CEASEFIRE_TURNS}턴 동안 싸움을 쉼, 끝나면 다시 전쟁 · 확률 ${d.ceasefireChance(P, n)}%`, '', cf > 0 || d.askedThisTurn('cf', P, n))
            : btn('d-war', '선전포고', allied ? '동맹국에는 할 수 없습니다' : d.friendly(P, n) ? '같은 동맹으로 이어진 나라라 할 수 없습니다' : truce ? `종전 후 ${truce}턴 동안 불가` : (lf => lf.length ? `우리가 동맹장이라 ${lf.map(a => a.ko).join(', ')}도 함께 참전합니다` : '전쟁을 시작합니다. 상대 동맹국이 참전할 수 있습니다')(d.followersOf(P).filter(f => f !== n && !d.allied(f, n) && !d.atWar(f, n) && !d.truceLeft(f, n))), 'danger', allied || d.friendly(P, n) || truce > 0)}
          ${btn('d-ally', '동맹 요청', allied ? '이미 동맹입니다' : d.allianceConflict(P, n) ? `${d.allianceConflict(P, n).ko}와(과) 전쟁 중이라 불가` : d.askedThisTurn('ally', P, n) ? '이번 턴에 이미 요청했습니다' : `${costText(alCost)} · 확률 ${d.allianceChance(P, n)}% · 동맹은 서로 땅을 지나갈 수 있습니다`, 'gold', allied || atWar || !!d.allianceConflict(P, n) || d.askedThisTurn('ally', P, n))}
          ${btn('d-join', '전쟁 참가 요청', atWar ? '전쟁 중인 나라입니다' : d.askedThisTurn('join', P, n) ? '이번 턴에 이미 요청했습니다' : targets.length ? `${costText(jwCost)} · 확률 ${d.joinWarChance(P, n)}% · 상대: ${targets.map(t => t.ko).join(', ')}` : d.joinWarBlock(P, n), '', atWar || !targets.length || d.askedThisTurn('join', P, n))}
        </div>`;
      const after = r => { this.toast(r.msg, r.ok ? '' : 'bad'); this.refreshHud(); this.view.dirty = true; renderList(); renderDetail(); };
      $('#d-aid').onclick = () => after(d.aid(P, n));
      if ($('#d-war')) $('#d-war').onclick = () => {
        this.confirm(`${n.ko}에 선전포고할까요? ${d.alliesOf(n).length ? '동맹국 ' + d.alliesOf(n).map(a => a.ko).join(', ') + '도 참전할 수 있습니다.' : ''}`, '선전포고', () => {
          const why = d.declareWar(P, n);
          this.view.baseDirty = true; this.view.dirty = true;
          this.toast(why || `${n.ko}에 선전포고했습니다.`, why ? 'bad' : '');
          const joined = d.enemiesOf(P).filter(e => e !== n && d.allied(e, n) === false && g.events.some(ev => ev.kind === 'war' && ev.a === e.id && ev.b === P.id && ev.turn === g.turn));
          if (joined.length) this.toast(`${joined.map(j => j.ko).join(', ')}도 우리에게 선전포고했습니다.`, 'bad');
          this.refreshHud(); this.select(this.sel);
          this.openDiplomacy(n);
        });
      };
      document.querySelectorAll('[data-trib]').forEach(b => b.onclick = () => { this.tribLv = +b.dataset.trib; renderDetail(); });
      document.querySelectorAll('[data-dres]').forEach(b => b.onclick = () => { this.demRes = b.dataset.dres; renderDetail(); });
      document.querySelectorAll('[data-dlv]').forEach(b => b.onclick = () => { this.demLv = +b.dataset.dlv; renderDetail(); });
      if ($('#d-demand')) $('#d-demand').onclick = () => { after(d.demandPeace(P, n, this.demRes || 'money', this.demLv || 0)); this.select(this.sel); };
      if ($('#d-peace')) $('#d-peace').onclick = () => { after(d.requestPeace(P, n, this.tribLv || 0)); this.select(this.sel); };
      if ($('#d-cf')) $('#d-cf').onclick = () => { after(d.requestCeasefire(P, n)); this.select(this.sel); };
      $('#d-ally').onclick = () => after(d.requestAlliance(P, n));
      $('#d-join').onclick = () => after(d.requestJoinWar(P, n));
    };
    this.openModal(`<div class="sheet-head"><h2>외교</h2><div class="sub">동맹 ${d.allianceCount(P)}/${MAX_ALLIANCES} · 전쟁 ${d.enemiesOf(P).length}</div><button class="x">✕</button></div>
      <div class="seg dip-tabs"><button class="on">나라별</button><button id="t-world">세계 정세</button></div>
      <div class="dip"><div class="dip-list"><input id="dq" placeholder="나라 찾기"><div class="scroll" id="dl"></div></div><div class="dip-detail" id="dd"></div></div>`);
    $('#t-world').onclick = () => this.openWorld(cur);
    $('#dq').oninput = () => { q = $('#dq').value.trim(); renderList(); };
    renderList(); renderDetail();
    const on = document.querySelector('.nrow.on'); if (on) on.scrollIntoView({ block: 'nearest' });
  },

  // 세계 정세: 동맹 묶음과 전쟁(동맹끼리 한 편으로 묶음)
  openWorld(back) {
    const g = this.g, P = g.player, d = g.dip;
    const alive = g.nations.filter(n => !n.elim && n.cityCount > 0);
    const name = n => `<span class="wn${n === P ? ' me' : ''}"><span class="fl">${flagEmoji((g.map.countries[n.id] || {}).a2) || `<span class="chip" style="background:${n.color}"></span>`}</span>${esc(n.ko)}${n === P ? ' (우리)' : ''}</span>`;
    const byPow = (a, b) => (b === P) - (a === P) || g.power(b) - g.power(a) || b.cityCount - a.cityCount;
    // 전쟁: 전쟁으로 이어진 나라들을 한 판으로 묶고, 두 편으로 나눔(같은 편끼리는 전쟁하지 않는 쪽으로)
    const seen = new Set(), wars = [];
    for (const n of alive) {
      if (seen.has(n) || !d.hasWar(n)) continue;
      const side = new Map([[n, 0]]), q = [n]; seen.add(n);
      while (q.length) {
        const a = q.shift();
        for (const e of d.enemiesOf(a)) if (!side.has(e)) { side.set(e, 1 - side.get(a)); seen.add(e); q.push(e); }
      }
      const A = [], B = [];
      for (const [x, sd] of side) (sd ? B : A).push(x);
      A.sort(byPow); B.sort(byPow);
      const hasP = side.has(P);
      if (hasP && side.get(P) === 1) wars.push({ a: B, b: A, p: true }); else wars.push({ a: A, b: B, p: hasP });
      let start = Infinity;
      for (const x of side.keys()) for (const e of d.enemiesOf(x)) start = Math.min(start, d.warStart.get(d.key(x, e)) ?? g.turn);
      wars[wars.length - 1].len = Math.max(0, g.turn - start);
    }
    wars.sort((x, y) => y.p - x.p || (y.a.length + y.b.length) - (x.a.length + x.b.length));
    // 동맹 묶음: 동맹으로 이어진 나라들
    const aseen = new Set(), blocs = [];
    for (const n of alive) {
      if (aseen.has(n) || !d.alliesOf(n).length) continue;
      const grp = [], q = [n]; aseen.add(n);
      while (q.length) { const a = q.shift(); grp.push(a); for (const e of d.alliesOf(a)) if (!aseen.has(e)) { aseen.add(e); q.push(e); } }
      blocs.push(grp.sort(byPow));
    }
    blocs.sort((x, y) => y.includes(P) - x.includes(P) || y.length - x.length);
    const truces = [];
    for (const [k, until] of d.truceUntil) if (until > g.turn) {
      const a = g.nations[(k / 1000) | 0], b = g.nations[k % 1000];
      if (a && b && !a.elim && !b.elim) truces.push({ a, b, left: until - g.turn });
    }
    truces.sort((x, y) => (y.a === P || y.b === P) - (x.a === P || x.b === P) || y.left - x.left);
    const cfs = [];
    for (const [k, until] of d.ceasefire) if (until > g.turn && d.war.has(k)) {
      const a = g.nations[(k / 1000) | 0], b = g.nations[k % 1000];
      if (a && b && !a.elim && !b.elim) cfs.push({ a, b, left: until - g.turn });
    }
    cfs.sort((x, y) => (y.a === P || y.b === P) - (x.a === P || x.b === P) || y.left - x.left);
    const warHtml = wars.length ? wars.map((w, i) => `<div class="wcard tap${w.p ? ' mine' : ''}" data-w="${i}">
        <div class="wside">${w.a.map(name).join('')}</div>
        <div class="wvs">⚔<small>${w.len}턴째</small></div>
        <div class="wside">${w.b.map(name).join('')}</div></div>`).join('') : '<div class="kv">지금 전쟁 중인 나라가 없습니다.</div>';
    const blocHtml = blocs.length ? blocs.map(b => `<div class="wcard ally${b.includes(P) ? ' mine' : ''}"><div class="wside">${b.map(name).join('')}</div></div>`).join('') : '<div class="kv">동맹을 맺은 나라가 없습니다.</div>';
    const line = (t, tail) => `<div class="wline">${name(t.a)}<span class="dim">·</span>${name(t.b)}<span class="dim">${tail}</span></div>`;
    const truceHtml = (cfs.length ? `<h4>휴전 (쉬는 중, 끝나면 다시 전쟁)</h4>` + cfs.slice(0, 30).map(t => line(t, `${t.left}턴 뒤 재개`)).join('') : '')
      + (truces.length ? `<h4>종전 (중립, 한동안 선전포고 불가)</h4>` + truces.slice(0, 30).map(t => line(t, `${t.left}턴 남음`)).join('') : '');
    this.openModal(`<div class="sheet-head"><h2>외교</h2><div class="sub">전쟁 ${wars.length} · 동맹 ${blocs.length}</div><button class="x">✕</button></div>
      <div class="seg dip-tabs"><button id="t-nat">나라별</button><button class="on">세계 정세</button></div>
      <div class="scroll world"><h4>전쟁</h4>${warHtml}<h4>동맹</h4>${blocHtml}${truceHtml}</div>`);
    $('#t-nat').onclick = () => this.openDiplomacy(back);
    document.querySelectorAll('[data-w]').forEach(el => el.onclick = () => this.showWar(wars[+el.dataset.w]));
  },
  // 전쟁 보기: 두 편을 파랑·빨강으로 칠하고 왼쪽 아래에서 비교
  showWar(w) {
    const v = this.view;
    v.allianceMode = false;
    v.warSides = { a: new Set(w.a.map(n => n.id)), b: new Set(w.b.map(n => n.id)), len: w.len };
    v.recolor();
    this.closeModal();
    const big = w.b.slice().sort((x, y) => y.cityCount - x.cityCount)[0];
    if (big && big.capital) v.centerOn(big.capital.cell, Math.min(v.zoom, 10));
    this.refreshAllyLegend();
  },
  warLegend() {
    const g = this.g, v = this.view, P = g.player, ws = v.warSides;
    const side = set => g.nations.filter(n => set.has(n.id) && !n.elim);
    const A = side(ws.a), B = side(ws.b);
    const stat = L => ({ cities: L.reduce((s, n) => s + n.cityCount, 0), str: Math.round(L.reduce((s, n) => s + g.strength(n), 0)), units: g.units.filter(u => L.includes(u.owner)).length });
    const sa = stat(A), sb = stat(B), tot = Math.max(1, sa.str + sb.str);
    const nm = L => L.length ? esc((L.find(n => n === P) ? P.ko + '(우리)' : L.slice().sort((x, y) => g.strength(y) - g.strength(x))[0].ko)) + (L.length > 1 ? ` 외 ${L.length - 1}` : '') : '없음';
    const row = (L, st, c) => `<div class="wl-side"><div class="al"><i style="background:${c}"></i><b>${nm(L)}</b></div><div class="wl-st">도시 ${st.cities} · 부대 ${st.units} · 군사력 ${st.str}</div></div>`;
    return `<div class="wl-head">⚔ 전쟁 보기<button id="wl-x">✕</button></div>${row(A, sa, '#2f7fe0')}
      <div class="wl-bar"><i style="width:${Math.round(sa.str / tot * 100)}%"></i></div>${row(B, sb, '#e0483a')}`;
  },

  // ---------- 턴 ----------
  endTurn() {
    if (this.busy || this.view.anim || this.modalOpen()) return; // 턴 처리 중이거나 결과 창이 떠 있으면 무시
    this.busy = true;
    this.select(null); this.closeSheet();
    $('#busy').classList.remove('hidden');
    const g = this.g;
    const before = { res: { ...g.player.res }, cities: g.player.cityCount, units: g.units.filter(u => u.owner === g.player).length };
    setTimeout(() => {
      const evStart = g.events.length;
      g.playerHits = []; g.recentFx = [];
      if (g.battle) battleAiTurn(g, this.ai); else this.ai.runTurn();
      const turnEvents = g.events.slice(evStart);
      const hits = g.playerHits, fx = g.recentFx;
      const doneTurn = g.turn;
      g.endTurn();
      g.events = g.events.slice(-600);
      if (g.mapDirty) { g.mapDirty = false; this.view.baseDirty = true; }
      this.view.dirty = true;
      $('#busy').classList.add('hidden');
      this.busy = false;
      this.refreshHud();
      // 우리 부대·도시 근처의 전투만 보여 줍니다.
      for (const f of fx.filter(f => g.nations[f.owner] !== g.player).slice(-12)) {
        const [x, y] = this.view.cellScreen(f.target);
        if (this.view.onScreen(x, y, 0) && hits.some(h => h.target === f.target)) this.view.boom(f.target, f.dmg, f.from, {});
      }
      this.save();
      if (g.battle) {
        if (!this.checkBattle(true)) {
          const lost = hits.filter(h => h.killed && h.unit).length;
          this.toast(`적의 차례가 끝났습니다.${hits.length ? ` 공격 ${hits.length}번${lost ? `, 부대 ${lost}개 잃음` : ''}.` : ''} 남은 턴 ${g.battle.turns - g.turn + 1}`, lost ? 'bad' : '');
        }
        return;
      }
      if (!this.checkGameOver(true)) this.showReport(doneTurn, turnEvents, hits, before);
    }, 60);
  },

  showReport(doneTurn, events, hits, before) {
    const g = this.g, P = g.player;
    const mineEv = [], world = [];
    const allyEv = events.filter(e => e.kind === 'alliance' || e.kind === 'allyleave'); // 동맹 합류·탈퇴는 따로 모두 보여 줌
    for (const e of events) {
      if (e.kind === 'alliance' || e.kind === 'allyleave') continue;
      const involves = e.a === P.id || e.b === P.id || e.player;
      (involves ? mineEv : world).push(e);
    }
    const lostUnits = hits.filter(h => h.killed && h.unit).length;
    const cityHits = hits.filter(h => h.city);
    const unitHits = hits.filter(h => h.unit);
    const cls = e => e.kind === 'warn' ? 'warn' : e.kind === 'calm' || e.kind === 'peace' || e.kind === 'alliance' || (e.kind === 'capture' && e.a === P.id) ? 'good' : 'bad';
    const items = [];
    for (const e of mineEv) items.push(`<div class="ev ${cls(e)}">${esc(e.text)}</div>`);
    if (unitHits.length) items.push(`<div class="ev bad">우리 부대가 ${unitHits.length}번 공격받았습니다 (피해 합계 ${unitHits.reduce((s, h) => s + h.dmg, 0)}${lostUnits ? `, 부대 ${lostUnits} 잃음` : ''}).</div>`);
    if (cityHits.length) items.push(`<div class="ev bad">${[...new Set(cityHits.map(h => h.city))].map(esc).join(', ')}${cityHits.length > 1 ? ' 등이' : '이(가)'} 공격받았습니다.</div>`);
    const inc = RES.map(r => `<span style="color:var(--${r})">${RES_KO[r]} +${P.res[r] - before.res[r]}</span>`).join(' · ');
    const offers = (g.offers || []).map((o, i) => {
      const n = g.nations[o.from];
      if (o.type === 'joinwar') { const e = g.nations[o.vs]; return `<div class="ev warn offer"><span class="txt">${o.defend ? `동맹국 ${Ko.iGa(esc(n.ko))} ${esc(e.ko)}에게 선전포고를 받았습니다. 함께 참전할까요?` : o.lead ? `동맹장 ${Ko.iGa(esc(n.ko))} ${esc(e.ko)}에 선전포고했습니다. 동맹국으로서 함께 참전해 달라고 합니다.` : `동맹국 ${Ko.iGa(esc(n.ko))} ${esc(e.ko)}와(과)의 전쟁에 함께 싸워 달라고 요청했습니다.`}</span><button data-of="${i}" data-a="1" class="gold">참전</button><button data-of="${i}" data-a="0">거절</button></div>`; }
      return `<div class="ev warn offer"><span class="txt">${o.type === 'ceasefire' ? `${Ko.iGa(esc(n.ko))} ${CEASEFIRE_TURNS}턴 휴전을 제안했습니다. (끝나면 다시 전쟁)` : o.type === 'peace' ? `${Ko.iGa(esc(n.ko))} ${o.tribute ? `${esc(costText(o.tribute))}을(를) 주겠다며 ` : ''}종전을 제안했습니다. (중립으로)` : `${Ko.iGa(esc(n.ko))} ${o.vs != null && g.nations[o.vs] ? `같은 적 ${esc(g.nations[o.vs].ko)}에 맞서 ` : ''}동맹을 제안했습니다.`}</span><button data-of="${i}" data-a="1" class="gold">수락</button><button data-of="${i}" data-a="0">거절</button></div>`;
    }).join('');
    const elims = this.newEliminations();
    const worldTop = world.filter(e => e.kind !== 'elim').filter(e => e.kind !== 'capture' || g.map.cities.find(c => c.cell === e.cell && (c.capital || c.level >= 4))).slice(-8);
    this.openModal(`<div class="sheet-head"><div><h2>${g.dateLabel(doneTurn)} 결과</h2><div class="sub">이제 ${g.dateLabel()} · 턴 ${g.turn}</div></div></div>
      <div class="scroll">
        ${elims.length ? `<div class="report-sec"><h3>멸망</h3>${this.elimHtml(elims)}</div>` : ''}
        <div class="report-sec"><h3>우리나라</h3>${items.join('') || '<div class="ev">조용한 한 계절이었습니다.</div>'}<div class="kv" style="margin-top:6px">수입: ${inc}</div></div>
        ${offers ? `<div class="report-sec"><h3>제안</h3>${offers}</div>` : ''}
        ${allyEv.length ? `<div class="report-sec"><h3>동맹 소식</h3>${allyEv.map(e => `<div class="ev ${e.kind === 'alliance' ? 'good' : 'bad'}">${e.a === P.id || e.b === P.id ? '<b>[우리]</b> ' : ''}${esc(e.text)}</div>`).join('')}</div>` : ''}
        ${worldTop.length ? `<div class="report-sec"><h3>세계 소식</h3>${worldTop.map(e => `<div class="ev">${esc(e.text)}</div>`).join('')}</div>` : ''}
        <div class="row-btns"><button class="gold" id="r-ok">계속</button></div>
      </div>`, true); // 턴 결과: '계속'으로만 닫힘. 떠 있는 동안 뒤 화면은 못 건드림
    $('#r-ok').onclick = () => { this.closeModal(); this.guardClicks(); };
    document.querySelectorAll('[data-of]').forEach(b => b.onclick = () => {
      const o = g.offers[+b.dataset.of], n = g.nations[o.from];
      if (b.dataset.a === '1') {
        if (o.type === 'joinwar') { const e = g.nations[o.vs]; const why = g.dip.declareWar(P, e); if (!why) { g.dip.changeRel(P, n, 10); this.view.baseDirty = true; } this.toast(why || `${n.ko}와(과) 함께 ${e.ko}에 선전포고했습니다.`, why ? 'bad' : 'good'); this.refreshHud(); }
        else if (o.type === 'ceasefire') { g.dip.makeCeasefire(P, n); this.toast(`${n.ko}와(과) ${CEASEFIRE_TURNS}턴 휴전했습니다. 끝나면 다시 전쟁입니다.`, 'good'); }
        else if (o.type === 'peace') { if (o.tribute) g.dip.payTribute(n, P, o.tribute); g.dip.makePeace(P, n); this.refreshHud(); this.toast(`${o.tribute ? costText(o.tribute) + '을(를) 받고 ' : ''}` + `${n.ko}와(과) 종전했습니다. 이제 중립이고, 서로의 땅에 있던 부대는 몇 턴에 걸쳐 빠져나갑니다.`, 'good'); }
        else { this.toast(g.dip.formAlliance(n, P) ? `${n.ko}와(과) 동맹을 맺었습니다.` : '동맹을 맺을 수 없습니다.', 'good'); }
        this.view.dirty = true;
      } else g.dip.changeRel(P, n, o.type === 'joinwar' ? -10 : -5);
      b.parentElement.remove();
      this.save();
    });
  },

  // 새로 멸망한 나라를 크게 알림
  elimHtml(list) {
    const g = this.g;
    return list.map(n => {
      const ev = [...g.events].reverse().find(e => e.kind === 'elim' && e.b === n.id);
      const by = ev && ev.a >= 0 ? g.nations[ev.a] : null;
      const fl = flagEmoji((g.map.countries[n.id] || {}).a2) || `<span class="chip" style="background:${n.color}"></span>`;
      return `<div class="elim-row"><span class="fl">${fl}</span><div><b>${esc(n.ko)} 멸망</b><small>${by ? `${esc(by.ko)}${by === g.player ? '(우리)' : ''}이(가) 마지막 도시를 점령했습니다.` : '마지막 도시를 잃었습니다.'}</small></div></div>`;
    }).join('');
  },
  newEliminations() {
    const g = this.g; if (!g.elimShown) g.elimShown = new Set();
    const list = g.nations.filter(n => n.elim && n !== g.player && !g.elimShown.has(n.id));
    for (const n of list) g.elimShown.add(n.id);
    return list;
  },
  showEliminations() {
    const list = this.newEliminations();
    if (!list.length) return false;
    this.openModal(`<div class="sheet-head"><h2>나라 멸망</h2><button class="x">✕</button></div><div class="scroll">${this.elimHtml(list)}
      <div class="row-btns"><button class="gold" id="el-ok">확인</button></div></div>`);
    $('#el-ok').onclick = () => this.closeModal();
    return true;
  },

  checkGameOver(inReport) {
    if (this.g.battle) return this.checkBattle(false);
    const g = this.g, P = g.player;
    if (P.elim || P.cityCount <= 0) {
      noteRecord(g, 'loss'); this.dropSave('conq');
      this.openModal(`<div class="sheet-head"><h2>패배</h2></div><div class="scroll"><div style="font-size:15px;margin-bottom:12px">${esc(P.ko)}의 마지막 도시가 함락되었습니다. ${g.dateLabel()}까지 버텼습니다.</div>
        <div class="row-btns"><button class="gold" id="go-new">새 게임</button></div></div>`, true);
      $('#go-new').onclick = () => { this.closeModal(); this.showStart(); };
      return true;
    }
    if (!inReport && this.showEliminations()) return true;
    const caps = g.nations.filter(n => n.capital && n !== P);
    const held = caps.filter(n => g.cityOwner[n.capital.id] === P.id).length;
    if (held >= MODE_GOAL[g.mode || 'campaign'] && !g.wonShown) {
      g.wonShown = true; noteRecord(g, 'win');
      let prize = '';
      if (g.mode === 'conquest' && g.cdiff != null) { // 정복 승리 보상
        const D = CONQ_DIFFS[g.cdiff], st = Campaign.load(); st.medals += D.medals; Campaign.saveState(st); this.save && this.save();
        prize = `<div class="win-medal"><span class="medal-ic"></span><b>+${D.medals.toLocaleString('ko-KR')}</b> 명예메달 · ${D.ko}</div>`;
      }
      this.openModal(`<div class="sheet-head"><h2>승리</h2><button class="x">✕</button></div><div class="scroll"><div style="font-size:15px;margin-bottom:12px">다른 나라 수도 ${held}곳을 차지해 세계 강국이 되었습니다! ${g.mode === 'conquest' ? `정복 모드(${CONQ_DIFFS[g.cdiff ?? 1].ko})` : '캠페인'} 목표를 이뤘습니다. 계속 플레이할 수 있습니다.</div>${prize}
        <div class="row-btns"><button class="gold" id="w-ok">계속하기</button></div></div>`);
      $('#w-ok').onclick = () => this.closeModal();
      return true;
    }
    return false;
  },
};

const REC_KEY = 'ww3-demo-records-v1';
function loadRecords() {
  try { return Object.assign({ games: 0, wins: 0, bestTurn: 0, bestCaps: 0, bestCities: 0, last: '' }, JSON.parse(store.get(REC_KEY) || '{}')); }
  catch (e) { return { games: 0, wins: 0, bestTurn: 0, bestCaps: 0, bestCities: 0, last: '' }; }
}
function noteRecord(g, ev) {
  const r = loadRecords(), P = g.player;
  if (ev === 'start') r.games++;
  if (ev === 'win') r.wins++;
  const caps = g.nations.filter(n => n.capital && n !== P && g.cityOwner[n.capital.id] === P.id).length;
  r.bestTurn = Math.max(r.bestTurn, g.turn); r.bestCaps = Math.max(r.bestCaps, caps); r.bestCities = Math.max(r.bestCities, P.cityCount);
  r.last = `${P.ko} · ${g.mode === 'conquest' ? '정복 모드' : '캠페인'} · ${g.turn}턴${ev === 'loss' ? ' (패배)' : ''}`;
  store.set(REC_KEY, JSON.stringify(r));
}
// 국기: 이모지는 기기마다 안 나오기도 해서 한 장짜리 국기 그림(img/flags.webp, 13칸씩)에서 잘라 보여 줌
const FLAG_CODES = 'aeafalamaoaratauazbabdbebfbgbhbibjbobrbtbwbybzcacdcfcgchciclcmcncocrcucyczdedjdkdodzeceeegeheresetfifjfrgagbgeghgngqgrgtgwgyhnhrhthuidieiliniqirisitjmjojpkekgkhkpkrkwkzlalblklrlsltlvlymamdmemgmkmlmmmnmrmtmwmxmymznanengninlnonpnzompapepgphpkplptpyqarorsrurwsasbsdsesgsiskslsnsosrsssvsysztdtgthtjtmtntrtwtzuaugusuyuzvevnxkyezazmzw', FLAG_COLS = 13, FLAG_ROWS = 13;
function flagIndex(a2) { if (!a2 || a2.length !== 2) return -1; const k = a2.toLowerCase(); for (let i = 0; i < FLAG_CODES.length; i += 2) if (FLAG_CODES.substr(i, 2) === k) return i / 2; return -1; }
function flagEmoji(a2) {
  const i = flagIndex(a2); if (i < 0) return '';
  const c = i % FLAG_COLS, r = (i / FLAG_COLS) | 0;
  return `<span class="flagi" style="background-position:${c ? -c * 1.0933 : 0}em ${r ? -r * 0.82 : 0}em"></span>`;
}
function fmt(n) { return n >= 100000 ? Math.round(n / 1000) + 'k' : n.toLocaleString('ko-KR'); }


// ---------- 저장 형식 ----------
function serialize(g, ai) {
  const d = g.dip;
  return {
    v: 1, rs: 1, player: g.player.code, turn: g.turn, seed: g.seed, nextUnitId: g.nextUnitId,
    nations: g.nations.map(n => ({ r: n.res, e: n.elim ? 1 : 0, s: [...n.researched] })),
    cityOwner: Array.from(g.cityOwner),
    cityState: g.cityState.map(s => [s.lv, s.hp, s.maxHp, s.lastAtk, s.lastProd, s.lastAir ?? -1]),
    country: Array.from(g.map.country),
    units: g.units.map(u => [u.id, u.type.id, u.owner.id, u.cell, u.hp, u.moves, u.attacked ? 1 : 0, u.embarked ? 1 : 0, u.n, u.wd ? 1 : 0, u.gen || 0, u.morUp || 0]),
    gen: g.gen || null,
    dip: { rel: [...d.relation], war: [...d.war], al: [...d.alliance], lead: [...d.lead], ws: [...d.warStart], lc: [...d.lastCombat], tu: [...d.truceUntil], cf: [...d.ceasefire], ask: [...d.asked] },
    ev: g.events.slice(-600).map(e => [e.turn, e.kind, e.text, e.a ?? -1, e.b ?? -1, e.player ? 1 : 0]),
    portLevel: g.portLevel, portProduced: g.portProduced,
    ai: g.battle ? null : { w: ai.warnings.map(w => [w.by.id, w.turn]), lt: ai.lastThreat, rv: ai.rivals.map(([a, b]) => [a.id, b.id]), cw: [...(ai.coast || new Map())].map(([k, w]) => [k, w.t, w.warned]) },
    battle: g.battle ? { id: g.battle.id, diff: g.battle.diff, turns: g.battle.turns, city: g.battle.city } : null,
    wonShown: !!g.wonShown, mode: g.mode || 'campaign', cdiff: g.cdiff ?? null,
  };
}
function deserialize(data, s) {
  const g = new Game(data, s.player, s.seed);
  g.turn = s.turn; g.nextUnitId = s.nextUnitId; g.wonShown = s.wonShown; g.mode = s.mode || 'campaign'; if (s.mode === 'conquest') g.cdiff = s.cdiff ?? 1;
  s.nations.forEach((x, i) => { const n = g.nations[i]; n.res = x.r; n.elim = !!x.e; n.researched = new Set(x.s); n.cityCount = 0; });
  s.cityOwner.forEach((o, i) => { g.cityOwner[i] = o; if (o >= 0) g.nations[o].cityCount++; });
  s.cityState.forEach((x, i) => { const c = g.cityState[i]; c.lv = x[0]; c.hp = x[1]; c.maxHp = x[2]; c.lastAtk = x[3]; c.lastProd = x[4]; c.lastAir = x[5] ?? -1; });
  g.map.country.set(s.country);
  for (const [id, t, o, cell, hp, mv, at, em, n, wd, gid, mup] of s.units) {
    const u = { id, type: g.rules.unitById[t], owner: g.nations[o], cell, hp, moves: mv, attacked: !!at, embarked: !!em };
    if (wd) u.wd = true;
    if (gid) u.gen = gid;
    if (mup) u.morUp = mup;
    setStack(u, n || 1); u.hp = hp;
    g.units.push(u); g.unitAt.set(cell, u);
  }
  const d = g.dip;
  d.relation = new Map(s.dip.rel); d.war = new Set(s.dip.war); d.alliance = new Set(s.dip.al); d.lead = new Map(s.dip.lead || []);
  d.warStart = new Map(s.dip.ws); d.lastCombat = new Map(s.dip.lc); d.truceUntil = new Map(s.dip.tu); d.ceasefire = new Map(s.dip.cf || []); d.asked = new Map(s.dip.ask || []);
  g.events = (s.ev || []).map(([turn, kind, text, a, b, pl]) => Object.assign({ turn, kind, text, a, b }, pl ? { player: true } : {}));
  g.portLevel = s.portLevel; g.portProduced = s.portProduced || {};
  const initGen = () => { // 장군: 저장된 상태, 예전 저장이면 새로 배치
    if (typeof Generals === 'undefined') return;
    Generals.build(data);
    if (s.gen) { g.gen = s.gen; if (!g.battle) g.syncOwnedGenerals(Campaign.load().gens); }
    else if (g.battle) { if (BATTLE_GENERALS[g.battle.id]) g.initGenerals(Campaign.load().gens, [`c_${g.battle.id}_p`, `c_${g.battle.id}_e`]); }
    else g.initGenerals(Campaign.load().gens);
  };
  g.dip.splitWarringBlocs(); // 예전 저장: 전쟁하는 나라가 한 동맹 묶음에 섞여 있으면 나눔
  if (!s.rs) g.applyRealStart(); // 예전 저장: 도시 시설을 현실 반영 기본값까지 올림
  g.recalcIncome();
  if (s.battle) {
    const spec = BATTLES.find(b => b.id === s.battle.id);
    applyBattleMeta(g, spec, s.battle.diff, { turns: s.battle.turns, city: s.battle.city });
    initGen();
    for (const u of g.units) if (u.gen) g.applyGenHp(u, true);
    const bai = Object.create(AI.prototype); bai.g = g;
    return { g, ai: bai };
  }
  initGen();
  for (const u of g.units) if (u.gen) g.applyGenHp(u, true); // 다이아 별 체력 보너스(저장된 체력은 그대로)
  const ai = new AI(g);
  ai.warnings = s.ai.w.map(([b, t]) => ({ by: g.nations[b], turn: t }));
  ai.lastThreat = s.ai.lt;
  ai.rivals = s.ai.rv.map(([a, b]) => [g.nations[a], g.nations[b]]);
  ai.coast = new Map((s.ai.cw || []).map(([k, t, warned]) => [k, { t, warned }]));
  return { g, ai };
}

App.boot().catch(e => { console.error(e); $('#loading').innerHTML = '불러오지 못했습니다. 새로고침해 주세요.<br><small>' + esc(e.message) + '</small>'; });
