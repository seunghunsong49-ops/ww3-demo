// 캠페인: 1800년 이후 실제 전투를 승리한 나라 편에서 다시 해 봅니다.
// 지도는 전투가 일어난 지역만 잘라 쓰고, 그때의 영토와 병력을 대략 옮겨 놓습니다.
// 좌표는 [경도, 위도]. 병력은 '종류:수' 목록입니다.
'use strict';

const U_CODE = {
  li: 'light_infantry', ai: 'assault_infantry', mi: 'motorized_infantry', ms: 'mobile_squad', cm: 'commando', mo: 'mortar',
  fg: 'field_gun', hf: 'heavy_field_gun', sp: 'self_propelled_gun', rl: 'rocket_launcher', sh: 'super_heavy_howitzer',
  lt: 'light_tank', mt: 'medium_tank', ht: 'heavy_tank', mb: 'main_battle_tank',
  de: 'destroyer', cr: 'cruiser', fa: 'fast_attack_craft', su: 'submarine',
};
const DIFFS = [
  { key: 'easy', ko: '쉬움', medals: 100, enemy: 0.8, turns: 5, hold: -1, aggro: 4, morale: 0 },
  { key: 'normal', ko: '보통', medals: 300, enemy: 1.25, turns: 2, hold: 1, aggro: 6, morale: 0 },
  { key: 'hard', ko: '어려움', medals: 500, enemy: 1.7, turns: 0, hold: 3, aggro: 9, morale: 3 }, // morale: 적이 처음 몇 턴 사기 증가 상태
];
// 그때 실제 병력 규모: [우리 편, 적 편] 부대 중첩 수(1~4). 큰 전쟁일수록 한 칸에 사단·군단급이 겹쳐 있음
const BATTLE_STACK = {
  bongodong: [1, 1], cheongsanri: [1, 2], nakdong: [3, 3], incheon: [3, 2], portarthur: [3, 3], tsushima: [2, 2],
  tarutino: [3, 3], stalingrad: [4, 4], kursk: [4, 4], berlin: [4, 3], austerlitz: [3, 3], jena: [3, 3], solferino: [3, 3],
  marne: [4, 4], verdun: [4, 4], trafalgar: [2, 2], waterloo: [3, 3], alamein: [3, 3], neworleans: [1, 2], santiago: [2, 1],
  normandy: [4, 3], desertstorm: [4, 3], sedan: [3, 3], tannenberg: [3, 3], taierzhuang: [3, 3], dienbienphu: [3, 2],
  sixday: [3, 3], gallipoli: [3, 3], adwa: [3, 2], suomussalmi: [1, 2], afghanistan: [2, 2], iraq2003: [3, 3],
  georgia2008: [2, 1], daecheong: [1, 1], karabakh2020: [2, 2], kyiv2022: [3, 3],
};
const battleStack = (b, side) => (BATTLE_STACK[b.id] || [1, 1])[side === 'p' ? 0 : 1];
const GOAL_KO = { destroy: '적 부대 전멸', capture: '점령', hold: '지키기' };

// win: 플레이어 나라, foe: 적 나라(지도의 현재 나라 코드). own/enemy: 그 지역에서 우리 편·적 편 땅이 될 나라들.
// zones: [경도1, 위도1, 경도2, 위도2, 편('p'|'e'|'n'), 나라 코드(없으면 모든 나라)] 상자 안의 땅을 바꿉니다.
const BATTLES = [
  // ----- 대한민국 -----
  { id: 'bongodong', win: 'KOR', foe: 'JPN', year: 1920, name: '봉오동 전투', at: [129.6, 42.6], rx: 7, ry: 4,
    desc: '홍범도의 대한독립군이 국경을 넘어온 일본군 추격대를 봉오동 골짜기로 끌어들여 무찔렀습니다. 수는 적지만 지형을 살려 싸우세요.',
    enemy: ['PRK'], zones: [[124, 37.6, 131, 43, 'e', 'KOR']],
    p: [{ at: [129.8, 43.2], u: 'li:4,cm:2' }], e: [{ at: [129.6, 41.6], u: 'li:4,ai:1,fg:1' }], goal: 'destroy', turns: 12 },
  { id: 'cheongsanri', win: 'KOR', foe: 'JPN', year: 1920, name: '청산리 전투', at: [128.8, 42.4], rx: 7, ry: 4,
    desc: '김좌진의 북로군정서와 홍범도의 연합 부대가 엿새 동안 백운평, 어랑촌에서 일본군 대부대를 연달아 격파했습니다.',
    enemy: ['PRK'], zones: [[124, 37.6, 131, 43, 'e', 'KOR']],
    p: [{ at: [128.4, 42.9], u: 'li:5,cm:3' }], e: [{ at: [129.6, 41.8], u: 'li:5,ai:1,fg:2,ms:1' }], goal: 'destroy', turns: 12 },
  { id: 'nakdong', win: 'KOR', foe: 'PRK', year: 1950, name: '낙동강 방어선 전투', at: [128.4, 36.2], rx: 7, ry: 4,
    desc: '북한군이 남쪽 끝까지 밀고 내려왔습니다. 국군과 유엔군은 낙동강을 따라 마지막 방어선을 치고 부산을 지켜 냈습니다.',
    own: ['JPN'], enemy: ['KOR'], zones: [[127.9, 34, 131, 36.6, 'p', 'KOR'], [125.5, 32.5, 127.5, 33.8, 'p', 'KOR']],
    p: [{ at: [128.8, 35.6], u: 'li:3,ai:2,fg:2,mt:1' }], e: [{ at: [127.6, 36.8], u: 'li:5,ai:2,mt:2,fg:2' }],
    goal: 'hold', target: [129.0, 35.1], turns: 10 },
  { id: 'incheon', win: 'KOR', foe: 'PRK', year: 1950, name: '인천 상륙작전', at: [127.4, 37.4], rx: 7, ry: 4,
    desc: '바다로 돌아 들어가 인천에 상륙하고 서울을 되찾는 작전입니다. 남쪽 방어선의 부대도 함께 북쪽으로 밀어 올리세요.',
    own: ['JPN'], enemy: ['KOR'], zones: [[127.9, 34, 131, 36.6, 'p', 'KOR'], [125.5, 32.5, 127.5, 33.8, 'p', 'KOR']],
    p: [{ at: [125.6, 37.2], u: 'ai:3,mt:1', sea: true }, { at: [125.2, 36.6], u: 'cr:1,de:1' }, { at: [128.8, 35.6], u: 'li:2,fg:1,mt:1' }],
    e: [{ at: [126.9, 37.5], u: 'li:3,fg:1' }, { at: [128.0, 36.4], u: 'li:3,mt:2' }], goal: 'capture', target: [127.0, 37.5], turns: 10 },

  // ----- 일본 -----
  { id: 'portarthur', win: 'JPN', foe: 'RUS', year: 1904, name: '뤼순 공방전', at: [122.0, 39.6], rx: 7, ry: 4,
    desc: '러시아 태평양 함대의 기지 뤼순 요새를 포위해 무너뜨린 싸움입니다. 큰 대포로 요새를 깎은 뒤 보병으로 들어가세요.',
    zones: [[119.5, 38, 125, 42, 'e', 'CHN']],
    p: [{ at: [124.2, 39.2], u: 'ai:3,li:4', sea: true }, { at: [124.0, 38.0], u: 'hf:2,sh:1', sea: true }, { at: [123.0, 37.8], u: 'cr:2' }],
    e: [{ at: [121.6, 39.2], u: 'li:4,fg:2,ai:1' }, { at: [121.5, 38.4], u: 'cr:1' }], goal: 'destroy', turns: 14 },
  { id: 'tsushima', win: 'JPN', foe: 'RUS', year: 1905, name: '쓰시마 해전', at: [129.5, 34.5], rx: 7, ry: 4,
    desc: '지구 반 바퀴를 돌아온 러시아 발트 함대를 대한해협에서 맞아 거의 전멸시킨 해전입니다. 함정끼리만 싸웁니다.',
    p: [{ at: [130.8, 35.4], u: 'cr:3,de:3' }], e: [{ at: [127.4, 33.0], u: 'cr:4,de:2' }], goal: 'destroy', turns: 10 },

  // ----- 러시아 -----
  { id: 'tarutino', win: 'RUS', foe: 'FRA', year: 1812, name: '타루티노 전투', at: [36.5, 55.2], rx: 8, ry: 4,
    desc: '나폴레옹이 모스크바를 차지했지만 러시아군은 남쪽에서 힘을 모아 반격했습니다. 모스크바를 되찾으세요.',
    zones: [[34.5, 54.8, 39.5, 57, 'e', 'RUS']],
    p: [{ at: [36.6, 53.6], u: 'li:5,ms:3,fg:2' }], e: [{ at: [37.6, 55.6], u: 'li:4,ai:1,ms:2,fg:2' }], goal: 'capture', target: [37.6, 55.75], turns: 12 },
  { id: 'stalingrad', win: 'RUS', foe: 'DEU', year: 1942, name: '스탈린그라드 전투', at: [42.0, 48.5], rx: 8, ry: 4,
    desc: '독일군이 볼가강의 도시까지 밀고 들어왔습니다. 도시를 지키며 버티다가 양옆에서 포위해 독일 제6군을 무너뜨리세요.',
    enemy: ['UKR'], zones: [[35, 45, 43, 51, 'e', 'RUS']],
    p: [{ at: [44.5, 48.7], u: 'li:3,ai:2,hf:1' }, { at: [43.5, 50.8], u: 'mt:2,rl:1' }, { at: [45.0, 46.5], u: 'mt:1,rl:1,li:1' }],
    e: [{ at: [41.5, 48.6], u: 'li:5,ai:2,mt:3,ht:1,hf:2' }], goal: 'hold', target: [44.5, 48.7], cityName: '스탈린그라드', turns: 12 },
  { id: 'kursk', win: 'RUS', foe: 'DEU', year: 1943, name: '쿠르스크 전투', at: [36.2, 51.2], rx: 8, ry: 4,
    desc: '역사상 가장 큰 전차전입니다. 독일 중전차의 공세를 깊은 방어선으로 받아 낸 뒤 반격하세요.',
    enemy: ['UKR'], zones: [[30, 47, 35.5, 53, 'e', 'RUS']],
    p: [{ at: [37.0, 51.7], u: 'mt:4,li:3,ai:2,rl:2,hf:2,sp:1' }], e: [{ at: [33.6, 51.2], u: 'ht:3,mt:3,sp:2,li:3' }], goal: 'destroy', turns: 12 },
  { id: 'berlin', win: 'RUS', foe: 'DEU', year: 1945, name: '베를린 전투', at: [15.5, 52.5], rx: 8, ry: 4,
    desc: '전쟁의 마지막 싸움입니다. 오데르강을 건너 베를린으로 들어가세요.',
    own: ['POL'],
    p: [{ at: [19.0, 52.4], u: 'mt:4,ht:2,li:4,rl:3,sh:1' }], e: [{ at: [13.4, 52.4], u: 'li:4,ai:2,mt:2,ht:1,hf:2' }], goal: 'capture', target: [13.4, 52.5], turns: 12 },

  // ----- 프랑스 -----
  { id: 'austerlitz', win: 'FRA', foe: 'AUT', year: 1805, name: '아우스터리츠 전투', at: [16.0, 49.2], rx: 8, ry: 4,
    desc: '나폴레옹의 가장 빛나는 승리로 꼽히는 삼제회전입니다. 수가 더 많은 오스트리아·러시아 연합군을 무찌르세요.',
    own: ['CZE'], enemy: ['AUT', 'SVK', 'HUN'],
    p: [{ at: [15.0, 49.6], u: 'li:5,ai:2,ms:2,fg:2' }], e: [{ at: [17.5, 48.6], u: 'li:6,ai:1,ms:2,fg:3' }], goal: 'destroy', turns: 12 },
  { id: 'jena', win: 'FRA', foe: 'DEU', year: 1806, name: '예나 전투', at: [12.0, 51.2], rx: 8, ry: 4,
    desc: '프로이센군을 예나와 아우어슈테트에서 한꺼번에 무너뜨리고 베를린까지 내달렸습니다.',
    enemy: ['DEU'],
    p: [{ at: [9.0, 50.2], u: 'li:5,ai:2,ms:3,fg:2' }], e: [{ at: [12.0, 51.0], u: 'li:5,ms:2,fg:2' }, { at: [13.4, 52.5], u: 'li:1' }],
    goal: 'capture', target: [13.4, 52.5], turns: 14 },
  { id: 'solferino', win: 'FRA', foe: 'AUT', year: 1859, name: '솔페리노 전투', at: [10.5, 45.6], rx: 8, ry: 4,
    desc: '프랑스와 사르데냐가 함께 오스트리아군과 맞붙은 큰 싸움입니다. 이 전투의 참상을 본 앙리 뒤낭이 적십자를 만들었습니다.',
    own: ['ITA', 'CHE'], enemy: ['AUT', 'SVN'], zones: [[10.8, 44.8, 14, 47, 'e', 'ITA']],
    p: [{ at: [9.0, 45.4], u: 'li:6,ai:1,ms:2,fg:3' }], e: [{ at: [11.6, 45.6], u: 'li:6,ai:1,ms:2,fg:3' }], goal: 'destroy', turns: 12 },
  { id: 'marne', win: 'FRA', foe: 'DEU', year: 1914, name: '마른 전투', at: [3.5, 49.6], rx: 8, ry: 4,
    desc: '독일군이 파리 코앞까지 밀려왔습니다. 택시까지 동원해 병력을 보내 파리를 지켜 낸 "마른의 기적"입니다.',
    enemy: ['DEU', 'BEL', 'LUX'], zones: [[-1, 49.6, 8, 52, 'e', 'FRA']],
    p: [{ at: [2.4, 48.6], u: 'li:4,ai:1,fg:2,mi:1' }, { at: [5.0, 48.6], u: 'li:1,fg:1' }],
    e: [{ at: [3.4, 50.0], u: 'li:6,ai:2,hf:2,fg:2' }], goal: 'hold', target: [2.35, 48.85], turns: 10 },
  { id: 'verdun', win: 'FRA', foe: 'DEU', year: 1916, name: '베르됭 전투', at: [5.4, 49.2], rx: 8, ry: 4,
    desc: '열 달 동안 이어진 소모전입니다. "그들은 지나가지 못한다." 독일군의 끝없는 포격을 견디며 요새를 지키세요.',
    enemy: ['DEU', 'BEL', 'LUX'], zones: [[-1, 49.6, 8, 52, 'e', 'FRA']],
    p: [{ at: [6.0, 49.0], u: 'li:5,ai:2,hf:2,mo:1,fg:2' }], e: [{ at: [6.4, 50.0], u: 'li:5,ai:2,hf:2,sh:1' }],
    goal: 'hold', target: [5.4, 49.2], cityName: '베르됭', turns: 12 },

  // ----- 영국 -----
  { id: 'trafalgar', win: 'GBR', foe: 'FRA', year: 1805, name: '트라팔가르 해전', at: [-7.0, 36.6], rx: 8, ry: 4,
    desc: '넬슨 제독의 함대가 프랑스·스페인 연합 함대를 부수고 바다의 주인이 되었습니다. 함정끼리만 싸웁니다.',
    p: [{ at: [-9.6, 36.6], u: 'cr:4,de:2' }], e: [{ at: [-6.8, 36.0], u: 'cr:5,de:3' }], goal: 'destroy', turns: 10 },
  { id: 'waterloo', win: 'GBR', foe: 'FRA', year: 1815, name: '워털루 전투', at: [4.6, 50.6], rx: 8, ry: 4,
    desc: '돌아온 나폴레옹의 마지막 싸움입니다. 웰링턴의 연합군이 버티는 동안 동쪽에서 프로이센군이 달려옵니다.',
    own: ['BEL', 'NLD', 'DEU', 'LUX'],
    p: [{ at: [4.4, 50.8], u: 'li:4,ai:1,ms:1,fg:2' }, { at: [7.0, 51.0], u: 'li:3,ms:1,fg:1' }],
    e: [{ at: [4.2, 49.6], u: 'li:6,ai:2,ms:2,fg:3' }], goal: 'destroy', turns: 12 },
  { id: 'alamein', win: 'GBR', foe: 'DEU', year: 1942, name: '엘 알라메인 전투', at: [27.5, 30.6], rx: 8, ry: 4,
    desc: '사막의 여우 롬멜의 아프리카 군단을 이집트 앞에서 막아 세우고 몰아낸 전투입니다.',
    own: ['EGY'], enemy: ['LBY'],
    p: [{ at: [29.6, 30.6], u: 'mt:4,li:4,hf:3,ai:1' }], e: [{ at: [26.0, 30.8], u: 'mt:3,lt:2,li:4,hf:2' }], goal: 'destroy', turns: 12 },

  // ----- 미국 -----
  { id: 'neworleans', win: 'USA', foe: 'GBR', year: 1815, name: '뉴올리언스 전투', at: [-90.0, 31.0], rx: 8, ry: 4,
    desc: '영국군이 바다로 와서 미시시피강 어귀의 뉴올리언스를 노립니다. 앤드루 잭슨의 군대로 상륙군을 물리치세요.',
    p: [{ at: [-90.2, 30.4], u: 'li:4,ms:1,fg:2' }], e: [{ at: [-89.2, 28.6], u: 'li:3,ai:2,fg:1', sea: true }, { at: [-88.2, 28.8], u: 'cr:1' }],
    goal: 'hold', target: [-90.1, 29.95], cityName: '뉴올리언스', turns: 8 },
  { id: 'santiago', win: 'USA', foe: 'ESP', year: 1898, name: '산티아고 데 쿠바 전투', at: [-77.5, 21.0], rx: 8, ry: 4,
    desc: '쿠바에 상륙해 산후안 언덕을 넘고 산티아고 데 쿠바를 함락시킨 미국-스페인 전쟁의 결정적 싸움입니다.',
    enemy: ['CUB'],
    p: [{ at: [-75.6, 19.4], u: 'li:3,ai:2,ms:1,fg:1', sea: true }, { at: [-76.6, 19.0], u: 'cr:2,de:1' }],
    e: [{ at: [-76.0, 20.2], u: 'li:4,fg:1' }, { at: [-77.0, 19.6], u: 'cr:2' }], goal: 'capture', target: [-75.8, 20.0], cityName: '산티아고 데 쿠바', turns: 12 },
  { id: 'normandy', win: 'USA', foe: 'DEU', year: 1944, name: '노르망디 상륙작전', at: [0.5, 50.0], rx: 8, ry: 4,
    desc: '역사상 가장 큰 상륙작전, D-데이입니다. 해안에 올라 교두보를 넓히고 파리까지 밀고 나가세요.',
    own: ['GBR'], enemy: ['FRA', 'BEL', 'NLD', 'LUX'],
    p: [{ at: [-0.8, 50.4], u: 'ai:3,li:2,mt:2', sea: true }, { at: [-1.0, 51.2], u: 'li:1,mt:1,sp:1' }, { at: [-2.6, 50.2], u: 'cr:2,de:1' }],
    e: [{ at: [0.0, 49.0], u: 'li:4,ai:1,mt:2,hf:2' }, { at: [2.3, 48.9], u: 'li:1,ht:1' }], goal: 'capture', target: [2.35, 48.85], turns: 14 },
  { id: 'desertstorm', win: 'USA', foe: 'IRQ', year: 1991, name: '사막의 폭풍 작전', at: [46.5, 29.8], rx: 8, ry: 4,
    desc: '쿠웨이트를 점령한 이라크군을 다국적군이 100시간의 지상전으로 몰아냈습니다. 쿠웨이트를 되찾으세요.',
    own: ['SAU'], enemy: ['IRQ', 'KWT'],
    p: [{ at: [45.0, 28.0], u: 'mb:5,mi:4,rl:2,sp:2' }], e: [{ at: [47.8, 29.4], u: 'mt:3,li:3,hf:1' }, { at: [46.0, 30.6], u: 'mt:1,mb:1,li:2,hf:1' }],
    goal: 'capture', target: [47.98, 29.37], turns: 10 },

  // ----- 독일 -----
  { id: 'sedan', win: 'DEU', foe: 'FRA', year: 1870, name: '스당 전투', at: [5.4, 49.8], rx: 8, ry: 4,
    desc: '프로이센군이 스당에서 프랑스군을 포위해 나폴레옹 3세를 사로잡았습니다. 크루프 대포를 앞세우세요.',
    own: ['DEU', 'LUX'],
    p: [{ at: [7.2, 49.8], u: 'li:6,ai:1,fg:4,ms:1' }], e: [{ at: [4.6, 49.4], u: 'li:5,ai:1,fg:2,ms:2' }], goal: 'destroy', turns: 12 },
  { id: 'tannenberg', win: 'DEU', foe: 'RUS', year: 1914, name: '탄넨베르크 전투', at: [20.5, 53.4], rx: 8, ry: 4,
    desc: '동프로이센으로 쳐들어온 러시아 2군을 철도로 재빨리 병력을 옮겨 포위 섬멸한 전투입니다.',
    own: ['DEU'], enemy: ['LTU', 'BLR'], zones: [[14, 53.3, 24, 56, 'p', 'POL'], [14, 53.3, 24, 56, 'p', 'RUS'], [14, 48, 26, 53.3, 'e', 'POL']],
    p: [{ at: [20.4, 54.0], u: 'li:5,ai:1,hf:2,fg:2,mi:1' }], e: [{ at: [20.6, 52.4], u: 'li:7,ai:1,ms:2,fg:2' }], goal: 'destroy', turns: 12 },

  // ----- 중국 -----
  { id: 'taierzhuang', win: 'CHN', foe: 'JPN', year: 1938, name: '타이얼좡 전투', at: [117.6, 34.8], rx: 8, ry: 4,
    desc: '중일 전쟁에서 중국군이 처음으로 거둔 큰 승리입니다. 전차와 대포가 앞선 일본군을 병력과 끈기로 포위하세요.',
    zones: [[110, 35.2, 125, 42, 'e', 'CHN']],
    p: [{ at: [117.6, 33.8], u: 'li:7,ai:1,fg:2' }], e: [{ at: [117.4, 35.6], u: 'li:3,ai:1,lt:1,hf:2' }], goal: 'destroy', turns: 12 },

  // ----- 베트남 -----
  { id: 'dienbienphu', win: 'VNM', foe: 'FRA', year: 1954, name: '디엔비엔푸 전투', at: [103.6, 21.4], rx: 8, ry: 4,
    desc: '베트민이 대포를 산 위로 끌어 올려 프랑스군 요새를 포위했습니다. 이 승리로 프랑스의 인도차이나 지배가 끝났습니다.',
    zones: [[102.4, 20.8, 103.6, 22.2, 'e', 'VNM']],
    p: [{ at: [104.6, 21.4], u: 'li:6,ai:2,hf:3,fg:2' }], e: [{ at: [103.0, 21.4], u: 'li:4,ai:2,hf:2,lt:1' }], goal: 'destroy', turns: 14 },

  // ----- 이스라엘 -----
  { id: 'sixday', win: 'ISR', foe: 'EGY', year: 1967, name: '6일 전쟁', at: [33.6, 31.0], rx: 8, ry: 4,
    desc: '세 나라에 둘러싸인 이스라엘이 엿새 만에 시나이반도를 휩쓴 전쟁입니다. 빠른 전차로 먼저 치세요.',
    own: ['PSE'], enemy: ['EGY', 'JOR', 'SYR'],
    p: [{ at: [34.8, 31.4], u: 'mt:5,li:3,ai:2,sp:1' }], e: [{ at: [33.0, 30.4], u: 'mt:4,li:3,hf:2' }, { at: [35.8, 32.0], u: 'mt:1,li:2' }], goal: 'destroy', turns: 10 },

  // ----- 튀르키예 -----
  { id: 'gallipoli', win: 'TUR', foe: 'GBR', year: 1915, name: '갈리폴리 전투', at: [27.0, 40.4], rx: 8, ry: 4,
    desc: '영국·프랑스·안작 연합군이 해협을 뚫고 이스탄불로 가려고 상륙했습니다. 해안을 지켜 물리치세요.',
    p: [{ at: [26.6, 40.4], u: 'li:3,ai:2,fg:2,hf:1' }, { at: [29.0, 41.0], u: 'li:1' }],
    e: [{ at: [25.6, 40.0], u: 'li:3,ai:2', sea: true }, { at: [25.0, 39.4], u: 'cr:3' }], goal: 'hold', target: [28.97, 41.0], turns: 10 },

  // ----- 에티오피아 -----
  { id: 'adwa', win: 'ETH', foe: 'ITA', year: 1896, name: '아두와 전투', at: [38.6, 14.4], rx: 8, ry: 4,
    desc: '메넬리크 2세의 에티오피아군이 침략한 이탈리아군을 크게 무찔러 아프리카에서 독립을 지켜 냈습니다.',
    enemy: ['ERI'],
    p: [{ at: [38.8, 13.0], u: 'li:6,ms:3,fg:2' }], e: [{ at: [38.8, 15.2], u: 'li:4,ai:2,fg:3' }], goal: 'destroy', turns: 12 },

  // ----- 핀란드 -----
  { id: 'suomussalmi', win: 'FIN', foe: 'RUS', year: 1939, name: '수오무살미 전투', at: [28.6, 64.6], rx: 8, ry: 4,
    desc: '겨울 전쟁에서 핀란드 스키 부대가 눈 덮인 숲에서 몇 배나 많은 소련군 사단들을 토막 내 무찔렀습니다.',
    p: [{ at: [27.4, 64.8], u: 'li:4,cm:4' }], e: [{ at: [30.6, 64.8], u: 'li:6,lt:1,fg:2' }], goal: 'destroy', turns: 12 },

  // ----- 2000년대 -----
  { id: 'afghanistan', win: 'USA', foe: 'AFG', year: 2001, name: '아프가니스탄 전쟁 · 카불 진격', at: [68.6, 35.6], rx: 8, ry: 4,
    desc: '9·11 테러 뒤 미국 특수부대가 북부동맹과 손잡고 탈레반 정권을 몰아낸 작전입니다. 북쪽에서 내려가 카불을 차지하세요.',
    enemy: ['AFG'], zones: [[64, 35.8, 75, 39, 'p', 'AFG']],
    p: [{ at: [69.0, 36.8], u: 'li:3,cm:3,mi:2,rl:1' }], e: [{ at: [69.2, 34.6], u: 'li:5,mt:1,fg:2' }, { at: [66.0, 33.2], u: 'li:2' }],
    goal: 'capture', target: [69.2, 34.5], turns: 12 },
  { id: 'iraq2003', win: 'USA', foe: 'IRQ', year: 2003, name: '이라크 전쟁 · 바그다드 함락', at: [45.4, 31.8], rx: 8, ry: 4,
    desc: '연합군이 쿠웨이트에서 출발해 3주 만에 바그다드까지 밀고 올라간 작전입니다. 빠른 기갑 부대로 수도를 차지하세요.',
    own: ['KWT', 'SAU'], enemy: ['IRQ'],
    p: [{ at: [47.4, 29.4], u: 'mb:5,mi:4,sp:2,rl:2,cm:1' }], e: [{ at: [44.4, 33.3], u: 'li:3,ai:2,mb:1,hf:1' }, { at: [46.4, 31.0], u: 'li:2,mt:3,hf:1' }],
    goal: 'capture', target: [44.4, 33.3], turns: 12 },
  { id: 'georgia2008', win: 'RUS', foe: 'GEO', year: 2008, name: '러시아-조지아 전쟁', at: [43.8, 42.2], rx: 7, ry: 4,
    desc: '남오세티야를 둘러싸고 닷새 동안 벌어진 전쟁입니다. 캅카스산맥의 터널을 넘어 조지아군을 몰아내세요.',
    own: ['RUS'], enemy: ['GEO'],
    p: [{ at: [44.2, 43.6], u: 'mb:3,mi:3,rl:1,sp:1,li:2' }], e: [{ at: [44.0, 41.9], u: 'mt:2,li:4,hf:1,mi:1' }], goal: 'destroy', turns: 10 },
  { id: 'daecheong', win: 'KOR', foe: 'PRK', year: 2009, name: '대청해전', at: [125.4, 37.6], rx: 7, ry: 4,
    desc: '서해 대청도 앞바다에서 북방한계선을 넘어온 북한 경비정을 우리 해군 고속정과 초계함이 몇 분 만에 물리쳤습니다. 함정끼리만 싸웁니다.',
    enemy: ['PRK'], zones: [[124, 37.6, 127.5, 39.5, 'e', 'KOR']],
    p: [{ at: [125.0, 36.8], u: 'fa:3,de:1' }], e: [{ at: [124.8, 38.4], u: 'fa:3,su:1' }], goal: 'destroy', turns: 8 },
  { id: 'karabakh2020', win: 'AZE', foe: 'ARM', year: 2020, name: '2차 나고르노-카라바흐 전쟁', at: [46.4, 40.0], rx: 7, ry: 4,
    desc: '44일 동안 이어진 전쟁에서 아제르바이잔이 드론과 정밀 포격으로 산악 요새를 하나씩 무너뜨렸습니다. 포병으로 먼저 깎고 들어가세요.',
    own: ['AZE'], enemy: ['ARM'], zones: [[45.8, 39.2, 47.2, 40.4, 'e', 'AZE']],
    p: [{ at: [47.8, 39.9], u: 'mb:3,mi:3,rl:2,sp:2,cm:1' }], e: [{ at: [46.6, 39.8], u: 'mt:3,li:4,hf:2' }], goal: 'destroy', turns: 12 },
  { id: 'kyiv2022', win: 'UKR', foe: 'RUS', year: 2022, name: '키이우 전투', at: [30.6, 50.9], rx: 8, ry: 4,
    desc: '북쪽 국경을 넘어 수도로 몰려온 기갑 부대를 우크라이나군이 숲과 강을 끼고 막아 내 물러가게 했습니다. 수도를 끝까지 지키세요.',
    own: ['UKR'], enemy: ['RUS', 'BLR'],
    p: [{ at: [30.5, 50.4], u: 'li:3,mi:2,mb:2,rl:2,sp:1,cm:2' }, { at: [31.3, 51.4], u: 'li:1,cm:1' }],
    e: [{ at: [29.8, 52.0], u: 'mb:3,mi:2,rl:1,sp:1' }, { at: [32.6, 51.8], u: 'mb:1,mi:1,sp:1' }], goal: 'hold', target: [30.5, 50.45], turns: 10 },
];

// ---------- 진행 상황과 명예메달 ----------
const CAMP_KEY = 'ww3-campaign-v1';
const Campaign = {
  load() {
    let s;
    try { s = Object.assign({ medals: 0, done: {} }, JSON.parse(store.get(CAMP_KEY) || '{}')); }
    catch (e) { s = { medals: 0, done: {} }; }
    s.gens = s.gens || {};
    // 깬 전투의 아군 장군은 보유(장군이 생기기 전에 깬 전투도)
    for (const id of Object.keys(s.done)) if (s.done[id] > 0 && BATTLE_GENERALS[id] && !s.gens[`c_${id}_p`]) s.gens[`c_${id}_p`] = [0, 0, 0, 0, 0];
    return s;
  },
  saveState(s) { store.set(CAMP_KEY, JSON.stringify(s)); },
  cleared(id) { return this.load().done[id] || 0; }, // 0~3: 깬 난이도 수
  countries() {
    const seen = [];
    for (const b of BATTLES) if (!seen.includes(b.win)) seen.push(b.win);
    return seen;
  },
  battlesOf(code) { return BATTLES.filter(b => b.win === code).sort((a, b) => a.year - b.year); },
  // 앞 전투를 (쉬움 이상) 깨야 다음 전투가 열립니다.
  unlocked(b) {
    const list = this.battlesOf(b.win), i = list.indexOf(b);
    return i <= 0 || this.cleared(list[i - 1].id) > 0;
  },
  // 난이도는 쉬움 → 보통 → 어려움 순서로 엽니다.
  diffOpen(b, d) { return this.unlocked(b) && this.cleared(b.id) >= d; },
  // 약소국 보너스: 우리 병력이 적보다 약할수록 보상이 커집니다.
  ratio(data, b) {
    const types = {}; for (const t of data.units.units) types[t.id] = t;
    const sum = groups => groups.reduce((s, gr) => s + parseForces(gr.u).reduce((a, [id, n]) => a + types[id].hp * types[id].attack * n, 0), 0);
    const kp = battleStack(b, 'p'), ke = battleStack(b, 'e');
    return sum(b.p) * kp * kp / Math.max(1, sum(b.e) * ke * ke);
  },
  bonus(data, b) { const r = this.ratio(data, b); return r < 0.65 ? 2 : r < 0.9 ? 1.5 : 1; },
  reward(data, b, d) { return Math.round(DIFFS[d].medals * this.bonus(data, b)); },
  // 이기면 처음 깬 난이도만 메달을 줍니다.
  win(data, b, d) {
    const s = this.load();
    const before = s.done[b.id] || 0;
    let got = 0;
    if (d + 1 > before) { got = this.reward(data, b, d); s.medals += got; s.done[b.id] = d + 1; }
    if (BATTLE_GENERALS[b.id] && !s.gens[`c_${b.id}_p`]) { s.gens[`c_${b.id}_p`] = [0, 0, 0, 0, 0]; s.newGen = `c_${b.id}_p`; }
    this.saveState(s);
    return got;
  },
};

function parseForces(str) {
  return str.split(',').map(x => { const [k, n] = x.split(':'); return [U_CODE[k], +n]; });
}
function lonLatCell(map, lon, lat) {
  const col = Math.round(lon + 179.3), row = Math.max(0, Math.min(map.H - 1, Math.round(79 - lat)));
  return map.idx(col, row);
}
function cellLonLat(map, i) { return [map.col(i) - 179.3, 79 - map.row(i)]; }

// ---------- 전투 만들기 ----------
function battleRegion(g, b) {
  const m = g.map, c0 = lonLatCell(m, b.at[0], b.at[1]);
  const cc = m.col(c0), rr = m.row(c0);
  const mask = new Uint8Array(m.terrain.length);
  for (let dr = -b.ry; dr <= b.ry; dr++) {
    const r = rr + dr; if (r < 0 || r >= m.H) continue;
    for (let dc = -b.rx; dc <= b.rx; dc++) mask[m.idx(cc + dc, r)] = 1;
  }
  return { mask, center: c0 };
}

function applyBattleMeta(g, b, diff, extra) {
  const reg = battleRegion(g, b);
  g.mode = 'battle';
  g.region = reg.mask;
  g.battle = Object.assign({ id: b.id, spec: b, diff, center: reg.center, enemy: g.byCode[b.foe] }, extra || {});
  g.dateLabel = () => `${b.year}년`;
  // 전투에서는 우리 편 파랑, 적 빨강으로 구분
  g.player.color = '#2f7fe0'; g.byCode[b.foe].color = '#e0483a';
  // 그때의 도시 이름으로 바꿔 보여 줌(이 판의 지도에서만)
  if (b.cityName && g.battle.city != null) {
    const old = g.map.cities[g.battle.city], c = Object.assign({}, old, { ko: b.cityName });
    g.map.cities[c.id] = c; g.map.cityAt.set(c.cell, c);
  }
}

function setupBattle(data, b, diff) {
  const g = new Game(data, b.win);
  const P = g.player, E = g.byCode[b.foe], m = g.map, D = DIFFS[diff];
  const turns = Math.max(6, b.turns + (b.goal === 'hold' ? D.hold : D.turns)); // 지키기는 오래 버틸수록 어려움
  applyBattleMeta(g, b, diff, { turns });
  // 땅 나누기
  const own = new Set([b.win, ...(b.own || [])]), en = new Set([b.foe, ...(b.enemy || [])]);
  for (let i = 0; i < m.terrain.length; i++) {
    if (!g.region[i] || !m.isLand(i)) continue;
    const o = m.country[i]; if (o < 0) continue;
    const code = g.nations[o].code;
    let side = (b.enemy || []).includes(code) ? 'e' : own.has(code) ? 'p' : en.has(code) ? 'e' : 'n';
    if (b.zones) {
      const [lon, lat] = cellLonLat(m, i);
      for (const z of b.zones) if ((!z[5] || z[5] === code) && lon >= z[0] && lon <= z[2] && lat >= z[1] && lat <= z[3]) side = z[4] === 'n' ? side : z[4];
    }
    if (side === 'p') m.country[i] = P.id; else if (side === 'e') m.country[i] = E.id;
  }
  for (const n of g.nations) n.cityCount = 0;
  for (const c of m.cities) {
    const o = g.region[c.cell] ? m.country[c.cell] : g.cityOwner[c.id];
    g.cityOwner[c.id] = o;
    if (o >= 0) g.nations[o].cityCount++;
  }
  g.dip.startWar(P, E, false);
  g.events = [];
  // 목표 도시
  if (b.goal !== 'destroy') {
    const t = lonLatCell(m, b.target[0], b.target[1]);
    let best = null, bd = 1e9;
    for (const c of m.cities) if (g.region[c.cell]) { const d = m.distance(c.cell, t); if (d < bd) { bd = d; best = c; } }
    if (best && bd <= 3) {
      g.battle.city = best.id;
      applyBattleMeta(g, b, diff, { turns, city: best.id });
      const want = b.goal === 'hold' ? P : E;
      if (g.cityOwner[best.id] !== want.id) { // 목표 도시 주인을 맞춤
        if (g.cityOwner[best.id] >= 0) g.nations[g.cityOwner[best.id]].cityCount--;
        g.cityOwner[best.id] = want.id; want.cityCount++; m.country[best.cell] = want.id;
      }
    }
  }
  // 병력 배치. 지도 한 칸이 위도·경도 1도쯤이라 두 군대가 너무 붙어 있으면 조금 떼어 놓습니다.
  const cc = m.col(g.battle.center), cr = m.row(g.battle.center);
  const rel = at => { const i = lonLatCell(m, at[0], at[1]); let dc = m.col(i) - cc; dc -= Math.round(dc / m.W) * m.W; return [dc, m.row(i) - cr]; };
  const avg = gs => { const v = gs.map(gr => rel(gr.at)); return [v.reduce((a, x) => a + x[0], 0) / v.length, v.reduce((a, x) => a + x[1], 0) / v.length]; };
  const pa = avg(b.p), ea = avg(b.e);
  let dx = ea[0] - pa[0], dy = (ea[1] - pa[1]) * 1.15;
  const len = Math.hypot(dx, dy) || 1, MIN = 5;
  const shift = len < MIN ? (MIN - len) / 2 / len : 0;
  if (!dx && !dy) dx = 1;
  const anchorOf = (at, sign) => {
    const [c0, r0] = rel(at);
    const c1 = Math.max(-b.rx + 1, Math.min(b.rx - 1, Math.round(c0 + sign * dx * shift)));
    const r1 = Math.max(-b.ry + 1, Math.min(b.ry - 1, Math.round(r0 + sign * (dy / 1.15) * shift)));
    return m.idx(cc + c1, cr + r1);
  };
  const place = (groups, owner, scale, stack) => {
    for (const gr of groups) {
      const anchor = anchorOf(gr.at, owner === P ? -1 : 1);
      for (const [id, n0] of parseForces(gr.u)) {
        const type = g.rules.unitById[id];
        const n = Math.max(1, Math.round(n0 * scale));
        for (let k = 0; k < n; k++) {
          const cell = freeCellNear(g, anchor, type.naval || gr.sea ? 'sea' : 'land', owner);
          if (cell < 0) break;
          const u = g.spawnUnit(type, owner, cell, !!gr.sea);
          if (u && stack > 1) setStack(u, stack);
        }
      }
    }
  };
  place(b.p, P, 1, battleStack(b, 'p'));
  place(b.e, E, D.enemy, battleStack(b, 'e'));
  if (D.morale) for (const u of g.units) if (u.owner === E) u.morUp = g.turn + D.morale;
  if (typeof Generals !== 'undefined' && BATTLE_GENERALS[b.id]) { // 그 전투의 아군·적군 장군
    Generals.build(data);
    g.initGenerals(Campaign.load().gens, [`c_${b.id}_p`, `c_${b.id}_e`]);
  }
  for (const u of g.units) { u.moves = g.maxMoves(u); u.attacked = false; }
  return g;
}

function freeCellNear(g, anchor, kind, owner) {
  const m = g.map, seen = new Set([anchor]), q = [anchor];
  while (q.length) {
    const c = q.shift();
    const city = m.getCity(c);
    const ok = kind === 'sea' ? m.isSea(c) : m.isLand(c) && (!city || g.cityOwner[city.id] === owner.id);
    if (ok && g.region[c] && !g.unitAt.has(c)) return c;
    for (const n of m.neighbors(c)) if (!seen.has(n) && g.region[n] && m.isPassable(n)) { seen.add(n); q.push(n); }
  }
  return -1;
}

// ---------- 적 AI(전투용) ----------
function battleAiTurn(g, ai) {
  const b = g.battle, E = b.enemy, P = g.player, m = g.map;
  const aggro = DIFFS[b.diff].aggro;
  const mine = g.units.filter(u => u.owner === E);
  const foes = () => g.units.filter(u => u.owner === P && !u.dead);
  const goalCity = b.city != null ? m.cities[b.city] : null;
  for (const u of mine) {
    if (u.dead) continue;
    ai.attackBest(u);
    if (u.dead || u.moves <= 0) continue;
    const { cells } = g.reachable(u);
    // 무너진 우리 도시가 있으면 들어감
    let cap = -1;
    for (const [c] of cells) { const city = m.getCity(c); if (city && g.cityOwner[city.id] === P.id && g.cs(city).hp <= 0) { cap = c; break; } }
    if (cap >= 0) { g.tryMove(u, cap); ai.attackBest(u); continue; }
    // 목표 고르기: 지키기 전투면 적은 목표 도시로, 아니면 가까운 우리 부대로
    const fs = foes();
    let goal = -1, gd = 1e9;
    for (const f of fs) {
      if (u.type.naval && !m.isSea(f.cell) && m.distance(u.cell, f.cell) > 1) continue;
      const d = m.distance(u.cell, f.cell); if (d < gd) { gd = d; goal = f.cell; }
    }
    const defending = b.spec.goal !== 'hold';
    if (b.spec.goal === 'hold' && goalCity && !u.type.naval) { goal = goalCity.cell; gd = 0; }
    else if (defending && gd > aggro) {
      // 지키는 쪽: 도시 위에 있거나 멀리 있으면 자리를 지킴
      const here = m.getCity(u.cell);
      if (here || g.turn < 3) { ai.attackBest(u); continue; }
    }
    if (goal < 0) continue;
    let best = -1, bs = m.distance(u.cell, goal);
    for (const [c] of cells) {
      if (u.type.naval && !m.isSea(c)) continue;
      const d = m.distance(c, goal);
      if (d < bs || (d === bs && best >= 0 && m.mountain[c] && !m.mountain[best])) { bs = d; best = c; }
    }
    if (best >= 0) g.tryMove(u, best);
    ai.attackBest(u);
  }
}

// 'win' | 'loss' | null
function battleOutcome(g, endOfTurn) {
  const b = g.battle, P = g.player, E = b.enemy;
  const mine = g.units.some(u => u.owner === P), theirs = g.units.some(u => u.owner === E);
  const city = b.city != null ? g.map.cities[b.city] : null;
  if (!mine) return 'loss';
  if (!theirs) return 'win';
  if (b.spec.goal === 'capture' && city && g.cityOwner[city.id] === P.id) return 'win';
  // 지키기: 중간에 빼앗겨도 마지막 턴이 끝날 때 되찾아 두면 승리
  if (endOfTurn && g.turn > b.turns) return b.spec.goal === 'hold' ? (city && g.cityOwner[city.id] === P.id ? 'win' : 'loss') : 'loss';
  return null;
}

function battleGoalText(g) {
  const b = g.battle, city = b.city != null ? g.map.cities[b.city] : null;
  if (b.spec.goal === 'capture' && city) return `${city.ko} 점령`;
  if (b.spec.goal === 'hold' && city) return `${b.turns}턴 끝까지 ${city.ko} 지키기`;
  return '적 부대 전멸';
}
