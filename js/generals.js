// 장군: 나라마다 군사력에 따라 1~5명, 캠페인 전투마다 아군·적군 1명.
// 능력치는 보병·전차·포·함선·이동력 5가지, 별 0~7개. 별 7개는 한 장군에 최대 2부문.
// 얼굴은 img/gen/g001~g400.webp (가상의 그림)
'use strict';

const GEN_CATS = [['inf', '보병'], ['arm', '전차'], ['art', '포'], ['nav', '함선'], ['mov', '이동력']];
const GEN_RANKS = ['소위', '중위', '대위', '소령', '중령', '대령', '준장', '소장', '중장', '대장', '원수'];
const GEN_BUDGET = [2, 3, 4, 5, 6, 7, 8, 10, 11, 13, 16]; // 직위별 처음 별 합계
const GEN_RANK_CAP = [2, 2, 2, 3, 3, 3, 4, 4, 5, 6, 8]; // 직위별 한 부문 최대 별(별 7개는 원수만, 8 = 별 7개에서 한 번 더 올린 다이아 별)
const GEN_DIAMOND = 8; // 다이아 별: 공격·방어 +50%, 이동 +4, 그 병종 부대 최대 체력 +50%
const GEN_DIAMOND_HP = 0.5;
// 계급별 배치 부대 최대 체력 보너스(소위 → 원수)
const GEN_RANK_HP = [0.02, 0.03, 0.04, 0.05, 0.06, 0.08, 0.1, 0.12, 0.14, 0.17, 0.2];
const genRankHp = r => GEN_RANK_HP[Math.max(0, Math.min(GEN_RANK_HP.length - 1, r))];
const GEN_MARSHAL_TRAIN = 10000; // 원수는 더 진급할 수 없으니, 이 메달로 업그레이드 2번을 얻음
const GEN_PROMO_COST = [0, 15, 25, 40, 60, 100, 160, 250, 400, 600, 1000]; // 그 직위로 진급하는 데 드는 명예메달
const GEN_UPS_PER_PROMO = 2; // 진급 1번마다 능력치 업그레이드 2번
const GEN_PRICE = [10, 20, 30, 40, 80, 150, 250, 400, 650, 1000, 2000]; // 명예메달 구매 가격
const GEN_DEAD = 1e9; // 전사 표시(hurt 값)
const GEN_OLD_RANK = [6, 7, 8, 9, 10]; // 캠페인 표의 옛 직위(준장~원수) → 새 직위
const GEN_MAX_STAR = 7, GEN_MAX_SEVENS = 2;
const GEN_CAT_OF_UNIT = { infantry: 0, armor: 1, artillery: 2, ship: 3 };
const GEN_BONUS_PER_STAR = 0.05; // 별 1개당 공격·방어 +5%
const GEN_INJURY_TURNS = 3; // 부대가 전멸하면 장군은 3턴 동안 다쳐서 못 나감

// 캠페인 장군: [이름, 직위(0~4), 얼굴, 주특기(i 보병, a 전차, r 포, n 함선, m 이동력)]
const BATTLE_GENERALS = {
  bongodong: [['홍범도', 3, 160, 'im'], ['야스카와 지로', 1, 166, 'ir']],
  cheongsanri: [['김좌진', 3, 216, 'im'], ['아즈마 마사히코', 2, 220, 'ir']],
  nakdong: [['백선엽', 3, 141, 'ir'], ['김책', 3, 361, 'ia']],
  incheon: [['더글러스 맥아더', 4, 39, 'ni'], ['최용건', 3, 347, 'ir']],
  portarthur: [['노기 마레스케', 3, 305, 'ri'], ['아나톨리 스테셀', 2, 29, 'ir']],
  tsushima: [['도고 헤이하치로', 4, 93, 'nm'], ['지노비 로제스트벤스키', 3, 214, 'nr']],
  tarutino: [['미하일 쿠투조프', 4, 303, 'im'], ['조아킴 뮈라', 4, 45, 'mi']],
  stalingrad: [['게오르기 주코프', 4, 316, 'ar'], ['프리드리히 파울루스', 4, 16, 'ia']],
  kursk: [['콘스탄틴 로코솝스키', 4, 239, 'ar'], ['에리히 폰 만슈타인', 4, 244, 'am']],
  berlin: [['이반 코네프', 4, 145, 'ra'], ['헬무트 바이틀링', 2, 190, 'ir']],
  austerlitz: [['나폴레옹 보나파르트', 4, 33, 'ri'], ['프란츠 폰 바이로터', 1, 73, 'ir']],
  jena: [['루이 다부', 4, 397, 'im'], ['호엔로에 공', 3, 70, 'ir']],
  solferino: [['나폴레옹 3세', 4, 211, 'ri'], ['프란츠 요제프 1세', 4, 107, 'ir']],
  marne: [['조제프 조프르', 4, 363, 'ir'], ['헬무트 폰 몰트케(소)', 3, 269, 'ir']],
  verdun: [['로베르 니벨', 3, 257, 'ri'], ['에리히 폰 팔켄하인', 3, 57, 'ri']],
  trafalgar: [['허레이쇼 넬슨', 3, 310, 'nm'], ['피에르 빌뇌브', 2, 286, 'nr']],
  waterloo: [['웰링턴 공작', 4, 301, 'ir'], ['나폴레옹 보나파르트', 4, 33, 'ri']],
  alamein: [['버나드 몽고메리', 4, 225, 'ar'], ['에르빈 롬멜', 4, 128, 'am']],
  neworleans: [['앤드루 잭슨', 2, 43, 'ir'], ['에드워드 패커넘', 2, 121, 'im']],
  santiago: [['윌리엄 섀프터', 2, 308, 'in'], ['아르세니오 리나레스', 2, 157, 'ir']],
  normandy: [['드와이트 아이젠하워', 4, 326, 'na'], ['게르트 폰 룬트슈테트', 4, 99, 'ar']],
  desertstorm: [['노먼 슈워츠코프', 3, 389, 'am'], ['살라 아부드 마흐무드', 2, 284, 'ai']],
  sedan: [['헬무트 폰 몰트케(대)', 4, 337, 'rm'], ['파트리스 드 마크마옹', 4, 183, 'ir']],
  tannenberg: [['파울 폰 힌덴부르크', 4, 267, 'ir'], ['알렉산드르 삼소노프', 3, 334, 'im']],
  taierzhuang: [['리쭝런', 3, 242, 'ir'], ['이소가이 렌스케', 2, 391, 'ai']],
  dienbienphu: [['보응우옌잡', 3, 168, 'ri'], ['크리스티앙 드 카스트리', 1, 376, 'ia']],
  sixday: [['모셰 다얀', 3, 185, 'am'], ['압델 하킴 아메르', 4, 87, 'ar']],
  gallipoli: [['무스타파 케말', 1, 367, 'ir'], ['이언 해밀턴', 3, 132, 'ni']],
  adwa: [['메넬리크 2세', 4, 136, 'im'], ['오레스테 바라티에리', 3, 379, 'ri']],
  suomussalmi: [['얄마르 실라스부오', 1, 342, 'mi'], ['알렉세이 비노그라도프', 1, 112, 'ar']],
  afghanistan: [['토미 프랭크스', 3, 116, 'ma'], ['오바이둘라 아쿤드', 1, 241, 'im']],
  iraq2003: [['윌리엄 월리스', 2, 248, 'am'], ['술탄 하심 아마드', 3, 329, 'ir']],
  georgia2008: [['아나톨리 흐룰료프', 2, 148, 'am'], ['다비트 케제라슈빌리', 1, 223, 'ir']],
  daecheong: [['김준혁', 0, 263, 'nm'], ['리철민', 0, 155, 'nr']],
  karabakh2020: [['자키르 하산로프', 3, 262, 'ra'], ['다비트 토노얀', 2, 140, 'ir']],
  kyiv2022: [['발레리 잘루즈니', 3, 353, 'rm'], ['알렉산드르 추이코', 3, 370, 'am']],
};

// 얼굴 묶음(대략적인 지역): 동아시아·아프리카·중동/남아시아, 나머지는 공용
const FACE_EA = [1, 7, 12, 13, 15, 17, 21, 26, 30, 32, 36, 42, 46, 48, 54, 56, 61, 63, 64, 65, 69, 75, 76, 77, 81, 82, 84, 88, 92, 95, 97, 99, 105, 111, 115, 119, 120, 129, 133, 134, 138, 144, 149, 150, 154, 162, 172, 176, 178, 181, 186, 188, 189, 193, 196, 197, 202, 204, 212, 231, 233, 235, 238, 246, 251, 253, 264, 270, 271, 273, 276, 279, 283, 289, 292, 297, 302, 311, 314, 318, 321, 327, 332, 335, 344, 349, 354, 356, 365, 368, 371, 374, 377, 381, 390, 394, 396, 398];
const FACE_AF = [3, 6, 14, 18, 23, 40, 41, 47, 53, 60, 67, 78, 94, 100, 101, 109, 122, 131, 147, 152, 156, 164, 169, 175, 187, 201, 207, 215, 222, 228, 240, 245, 252, 259, 278, 285, 291, 298, 306, 319, 331, 343, 359, 380, 383, 400];
const FACE_ME = [5, 8, 10, 24, 49, 58, 62, 106, 118, 130, 135, 137, 143, 151, 173, 205, 209, 221, 249, 268, 280, 313, 315, 341, 351, 364, 369, 393];

const GEN_REGION = {
  ea: 'KOR PRK JPN CHN TWN MNG VNM LAO KHM THA MMR PHL IDN MYS SGP KAZ KGZ UZB TKM TJK BTN NPL',
  me: 'IND PAK BGD LKA AFG IRN IRQ SAU ARE QAT KWT OMN YEM JOR SYR LBN TUR EGY LBY TUN DZA MAR SAH MRT AZE BHR SDN SOM DJI',
  af: 'COD COG SDS MLI TCD AGO NER ETH TZA NGA NAM MOZ ZMB CAF BWA MDG KEN CMR ZWE CIV BFA GIN UGA GHA GAB SEN ERI BEN MWI SLE LBR TGO RWA LSO GNB BDI SWZ GNQ ZAF HTI JAM',
};
// 이름 묶음: [성 목록, 이름 목록(없으면 머리글자)]
const GEN_NAMES = {
  ko: [['김', '이', '박', '최', '정', '강', '조', '윤', '장', '임', '한', '오', '서', '신', '권', '황', '안', '송', '류', '홍'], ['민준', '서준', '도윤', '예준', '시우', '하준', '지호', '지훈', '준서', '현우', '도현', '건우', '우진', '선우', '서진', '민재', '현준', '지환', '승현', '윤호', '태윤', '하린', '서연', '지민', '수빈', '예린', '다은', '유진', '채원', '지우']],
  ja: [['사토', '스즈키', '다카하시', '다나카', '와타나베', '이토', '야마모토', '나카무라', '고바야시', '가토', '요시다', '야마다', '사사키', '마쓰모토', '이노우에', '기무라', '하야시', '시미즈'], ['히로시', '다케시', '겐지', '유키', '아키라', '마코토', '하루키', '쇼타', '렌', '하야토', '가즈키', '나오', '히카루', '료']],
  zh: [['왕', '리', '장', '류', '천', '양', '황', '자오', '우', '저우', '쉬', '쑨', '마', '주', '후', '궈', '허', '가오', '린', '뤄'], ['웨이', '창', '쥔', '펑', '레이', '하오', '밍', '량', '타오', '빈', '제', '융', '신', '위', '후이']],
  vi: [['응우옌', '쩐', '레', '팜', '호앙', '부', '보', '당', '부이', '도'], ['반 훙', '꾸옥 바오', '득 안', '반 동', '띠엔', '민 뚜안', '탄 손', '후 탕']],
  sea: [['분낙', '찬오차', '위보워', '수르야', '하리얀토', '산토스', '레예스', '크루스', '라흐만', '이스마일', '탄', '림', '아웅', '세인', '폰사반', '소완'], null],
  ru: [['이바노프', '스미르노프', '쿠즈네초프', '포포프', '볼코프', '소콜로프', '레베데프', '코즐로프', '노비코프', '모로조프', '파블로프', '세묘노프', '골루베프', '보그다노프', '오를로프', '코발렌코', '셰우첸코', '보이코'], null],
  ar: [['알하산', '알카티브', '하다드', '알사이드', '알라시드', '만수르', '나세르', '하미드', '살레', '유세프', '아지즈', '카림', '파루크', '자베르', '아바스', '하킴'], null],
  tr: [['이을드즈', '카야', '데미르', '셰힌', '첼리크', '이을마즈', '아이든', '외즈튀르크', '아르슬란', '도안', '알리예프', '마메도프'], null],
  fa: [['호세이니', '레자이', '모하마디', '카리미', '라히미', '자파리', '사데기', '헤이다리', '아마디', '와르다크'], null],
  hi: [['샤르마', '싱', '파텔', '쿠마르', '굽타', '레디', '나이르', '메논', '초드리', '라오', '칸', '바르마', '아마드', '후세인'], null],
  en: [['스미스', '존슨', '윌리엄스', '브라운', '존스', '밀러', '데이비스', '윌슨', '앤더슨', '테일러', '토머스', '무어', '마틴', '잭슨', '톰프슨', '해리스', '클라크', '루이스', '워커', '홀', '영', '킹', '라이트', '스콧', '그린', '베이커', '애덤스', '넬슨', '캠벨', '켈리'], null],
  fr: [['마르탱', '베르나르', '뒤부아', '토마', '로베르', '리샤르', '프티', '뒤랑', '르루아', '모로', '시몽', '로랑', '르페브르', '미셸', '다비드', '페랭'], null],
  de: [['뮐러', '슈미트', '슈나이더', '피셔', '베버', '마이어', '바그너', '베커', '슐츠', '호프만', '코흐', '리히터', '클라인', '볼프', '슈뢰더', '노이만', '그루버', '후버'], null],
  es: [['가르시아', '로드리게스', '곤살레스', '페르난데스', '로페스', '마르티네스', '산체스', '페레스', '고메스', '히메네스', '루이스', '에르난데스', '디아스', '모레노', '알바레스', '로메로', '토레스', '바르가스'], null],
  pt: [['실바', '산투스', '올리베이라', '소자', '페헤이라', '아우메이다', '코스타', '카르발류', '헤이스', '마르칭스'], null],
  it: [['로시', '루소', '페라리', '에스포지토', '비앙키', '로마노', '콜롬보', '리치', '마리노', '그레코'], null],
  af: [['오콘쿼', '음벡키', '은코시', '디알로', '트라오레', '케이타', '므왕기', '오티에노', '반다', '아데예미', '코나테', '시소코', '은다이', '카바', '투레', '음왕기', '아베베', '케베데', '은돌로'], null],
  eu: [['코발스키', '노박', '얀센', '데 브리스', '안데르손', '한센', '닐센', '비르타넨', '호르바트', '코바치', '포포비치', '파파도풀로스', '이오네스쿠', '페트로프', '오브라이언', '피터스', '요한손', '베르그', '니에미', '카잘스'], null],
};
const GEN_NAME_GROUP = {
  KOR: 'ko', PRK: 'ko', JPN: 'ja', CHN: 'zh', TWN: 'zh', SGP: 'zh', MNG: 'sea', VNM: 'vi',
  RUS: 'ru', BLR: 'ru', UKR: 'ru', KAZ: 'ru', KGZ: 'ru', TJK: 'fa', UZB: 'tr', TKM: 'tr', AZE: 'tr', TUR: 'tr', MDA: 'eu',
  IRN: 'fa', AFG: 'fa', IND: 'hi', PAK: 'hi', BGD: 'hi', NPL: 'hi', LKA: 'hi', BTN: 'hi',
  USA: 'en', GBR: 'en', CAN: 'en', AUS: 'en', NZL: 'en', IRL: 'en', JAM: 'en', FJI: 'en', SLB: 'en', PNG: 'en', BLZ: 'en', GUY: 'en',
  FRA: 'fr', BEL: 'fr', CHE: 'de', DEU: 'de', AUT: 'de', ITA: 'it', MLT: 'it',
  ESP: 'es', MEX: 'es', ARG: 'es', COL: 'es', PER: 'es', VEN: 'es', CHL: 'es', ECU: 'es', BOL: 'es', PRY: 'es', URY: 'es', CUB: 'es', DOM: 'es', GTM: 'es', HND: 'es', SLV: 'es', NIC: 'es', CRI: 'es', PAN: 'es', GNQ: 'es',
  BRA: 'pt', PRT: 'pt', AGO: 'pt', MOZ: 'pt', GNB: 'pt',
};
const GEN_CAT_KEYS = { i: 0, a: 1, r: 2, n: 3, m: 4 };

function genRng(seed) { // mulberry32
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function genHash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

// 별 나누기: 주특기 순서대로 많이, 나머지는 조금. 한 부문 최대 7, 7은 최대 2부문
function genStats(rank, spec, rnd) {
  const w = [1, 1, 1, 1, 0.8].map(x => x * (0.7 + rnd() * 0.6));
  [...(spec || '')].forEach((ch, k) => { const i = GEN_CAT_KEYS[ch]; if (i != null) w[i] += k === 0 ? 3.2 : 1.8; });
  let budget = GEN_BUDGET[rank] + Math.round((rnd() - 0.5) * 2);
  const st = [0, 0, 0, 0, 0];
  while (budget > 0) {
    const cap = Math.min(GEN_MAX_STAR, GEN_RANK_CAP[rank]), sevens = st.filter(x => x >= GEN_MAX_STAR).length;
    const ok = i => st[i] < cap && !(st[i] === GEN_MAX_STAR - 1 && sevens >= GEN_MAX_SEVENS);
    let best = -1, bs = -1;
    for (let i = 0; i < 5; i++) { if (!ok(i)) continue; const s = w[i] / (st[i] + 1) + rnd() * 0.15; if (s > bs) { bs = s; best = i; } }
    if (best < 0) break;
    st[best]++; budget--;
  }
  return st;
}
function genCanRaise(st, i, rank) {
  const cap = GEN_RANK_CAP[rank ?? GEN_RANKS.length - 1];
  if (st[i] >= cap) return cap >= GEN_MAX_STAR ? '이미 최고(다이아 별)입니다.' : `${GEN_RANKS[rank]}은(는) 별 ${cap}개까지입니다. 진급하면 더 올릴 수 있습니다.`;
  if (st[i] === GEN_MAX_STAR - 1 && st.filter(x => x >= GEN_MAX_STAR).length >= GEN_MAX_SEVENS) return `별 7개는 ${GEN_MAX_SEVENS}부문까지만 가질 수 있습니다.`;
  return null;
}
function genUpgradeCost(star) { return star >= GEN_MAX_STAR ? 10000 : 80 * (star + 1); }
// 별 수에 따른 효과
function genBonus(star) { return star >= GEN_DIAMOND ? 0.5 : star * GEN_BONUS_PER_STAR; }
function genMoveBonus(star) { return star >= GEN_DIAMOND ? 4 : star >= 7 ? 2 : star >= 4 ? 1 : 0; }
function genStarTier(n) { return n >= 7 ? 'plat' : n >= 5 ? 'gold' : n >= 3 ? 'silver' : n >= 1 ? 'bronze' : 'none'; }

const Generals = {
  list: null, byId: null,
  build(data) {
    if (this.list) return this.list;
    const list = [], used = new Set();
    // 1) 캠페인 장군(얼굴을 정해 둠)
    for (const b of BATTLES) {
      const pair = BATTLE_GENERALS[b.id]; if (!pair) continue;
      pair.forEach(([name, rank, face, spec], side) => {
        const code = side ? b.foe : b.win;
        used.add(face);
        list.push({ id: `c_${b.id}_${side ? 'e' : 'p'}`, name, rank: GEN_OLD_RANK[rank], face, code, battle: b.id, side: side ? 'e' : 'p', buy: false,
          stats: genStats(GEN_OLD_RANK[rank], spec, genRng(genHash(b.id + side))) });
      });
    }
    // 2) 나라 장군: 군사력 순위에 따라 1~5명
    const sf = data.start_forces || {};
    const rankOf = c => (sf[c.code] && sf[c.code].military_rank) || 999;
    const countries = data.countries.slice().sort((a, b) => rankOf(a) - rankOf(b));
    const pools = { ea: FACE_EA.filter(f => !used.has(f)), af: FACE_AF.filter(f => !used.has(f)), me: FACE_ME.filter(f => !used.has(f)) };
    const special = new Set([...FACE_EA, ...FACE_AF, ...FACE_ME]);
    pools.gen = [];
    for (let f = 1; f <= 400; f++) if (!special.has(f) && !used.has(f)) pools.gen.push(f);
    const regionOf = code => Object.keys(GEN_REGION).find(r => GEN_REGION[r].split(' ').includes(code)) || 'gen';
    const takeFace = (region, rnd) => {
      for (const r of [region, 'gen', 'ea', 'me', 'af']) {
        const p = pools[r]; if (!p.length) continue;
        return p.splice(Math.floor(rnd() * p.length), 1)[0];
      }
      return 1 + Math.floor(rnd() * 400);
    };
    const usedNames = new Set(list.map(x => x.name));
    countries.forEach((c, idx) => {
      const mr = idx + 1; // 군사력 순위(없는 나라는 뒤로)
      const count = mr <= 5 ? 5 : mr <= 15 ? 4 : mr <= 35 ? 3 : mr <= 70 ? 2 : 1;
      const ranks = mr <= 5 ? [10, 8, 6, 4, 1] : mr <= 15 ? [8, 6, 3, 0] : mr <= 35 ? [6, 3, 0] : mr <= 70 ? [4, 1] : [2];
      const rnd = genRng(genHash('n_' + c.code));
      const grp = GEN_NAME_GROUP[c.code] || (regionOf(c.code) === 'af' ? 'af' : regionOf(c.code) === 'me' ? 'ar' : regionOf(c.code) === 'ea' ? 'sea' : 'eu');
      const [sur, given] = GEN_NAMES[grp];
      const navy = ['USA', 'GBR', 'JPN', 'FRA', 'CHN', 'RUS', 'IND', 'KOR', 'ITA', 'ESP', 'AUS', 'TWN', 'NLD', 'NOR', 'TUR', 'GRC', 'IDN', 'BRA', 'CAN'].includes(c.code);
      for (let k = 0; k < count; k++) {
        let name = '';
        for (let t = 0; t < 30 && (!name || usedNames.has(name)); t++) {
          const s = sur[Math.floor(rnd() * sur.length)];
          name = given ? ((grp === 'vi' || grp === 'ja') ? `${s} ${given[Math.floor(rnd() * given.length)]}` : s + given[Math.floor(rnd() * given.length)])
            : `${'ABCDEFGHJKLMNPRST'[Math.floor(rnd() * 17)]}. ${s}`;
        }
        usedNames.add(name);
        const specs = navy && k === count - 1 ? 'nm' : ['ia', 'ar', 'ri', 'am', 'mi', 'ra', 'ai'][Math.floor(rnd() * 7)];
        list.push({ id: `n_${c.code}_${k + 1}`, name, rank: ranks[k], face: takeFace(regionOf(c.code), rnd), code: c.code, buy: true,
          stats: genStats(ranks[k], specs, rnd) });
      }
    });
    this.list = list;
    this.byId = Object.fromEntries(list.map(x => [x.id, x]));
    return list;
  },
  get(id) { return this.byId && this.byId[id]; },
  ofCountry(code) { return this.list.filter(x => x.code === code && x.id.startsWith('n_')); },
  // 보유 장군의 업그레이드까지 더한 능력치
  stats(gen, owned) {
    const up = owned && owned[gen.id], cap = GEN_RANK_CAP[this.rankIdx(gen, owned)];
    return gen.stats.map((s, i) => Math.min(cap, s + ((up && up[i]) || 0)));
  },
  // 직위: 처음 직위 + 명예메달로 진급한 횟수(owned[id][5])
  rankIdx(gen, owned) { const up = owned && owned[gen.id]; return Math.min(GEN_RANKS.length - 1, gen.rank + ((up && up[5]) || 0)); },
  rankName(gen, owned) { return GEN_RANKS[this.rankIdx(gen, owned)]; },
  price(gen) { return GEN_PRICE[gen.rank]; },
  // 남은 업그레이드 횟수 = 진급 횟수 × 2 − 이미 올린 수
  upsLeft(gen, owned) { const up = owned && owned[gen.id]; if (!up) return 0; return Math.max(0, (up[5] || 0) * GEN_UPS_PER_PROMO - [0, 1, 2, 3, 4].reduce((a, i) => a + (up[i] || 0), 0)); },
  face(gen) { return `img/gen/g${String(gen.face).padStart(3, '0')}.webp`; },
  starsHtml(n) {
    if (n >= GEN_DIAMOND) return '<span class="gstars dia"><img src="img/gen_diamond.webp" alt="다이아 별"></span>';
    const t = genStarTier(n);
    return `<span class="gstars ${t}">${n ? '★'.repeat(n) : '☆'}</span>`;
  },
};
