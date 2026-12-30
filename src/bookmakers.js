'use strict';

/**
 * Canonical 13 Mainstream Bookmakers (主流 13 家外圍莊家)
 * Maps Asian Handicap / Over-Under companyId (HandicapDataInterface.ashx & goal*.xml)
 * AND 1X2 Standard Odds companyId (1x2d.titan007.com) to unified Cantonese metadata.
 */
const MAINSTREAM_13_BOOKMAKERS = [
  {
    key: 'hkjc',
    rank: 1,
    nameHk: '香港馬會',
    nameEn: 'HKJC',
    badge: '馬會官方',
    tier: 'official',
    roleDesc: '香港足智彩官方盤口，風控極嚴，低水方及急跌方向防守含金量極高',
    ahCompanyIds: [48],
    xmlCompanyId: null,
    euCompanyIds: [432],
    weight: 1.35,
  },
  {
    key: 'crown',
    rank: 2,
    nameHk: '皇冠',
    nameEn: 'Crown',
    badge: '亞盤龍頭',
    tier: 'sharp_asia',
    roleDesc: '亞洲讓球及滾球最大莊家，臨場升降盤與水位走勢最具操盤指標性',
    ahCompanyIds: [3],
    xmlCompanyId: 3,
    euCompanyIds: [545],
    weight: 1.30,
  },
  {
    key: 'macauslot',
    rank: 3,
    nameHk: '澳彩',
    nameEn: 'Macauslot',
    badge: '早盤權威',
    tier: 'sharp_asia',
    roleDesc: '亞洲傳統早盤定價權威，初盤態度鮮明且甚少無故變盤誘買',
    ahCompanyIds: [1],
    xmlCompanyId: 1,
    euCompanyIds: [80],
    weight: 1.28,
  },
  {
    key: 'bet365',
    rank: 4,
    nameHk: 'Bet365',
    nameEn: 'Bet365',
    badge: '全球散戶池',
    tier: 'global_public',
    roleDesc: '全球受注量最大主流機構，反映大眾資金熱度與滾球即時流動性',
    ahCompanyIds: [8],
    xmlCompanyId: 8,
    euCompanyIds: [281],
    weight: 1.18,
  },
  {
    key: 'pinnacle',
    rank: 5,
    nameHk: '平博',
    nameEn: 'Pinnacle',
    badge: '聰明錢基準',
    tier: 'sharp_global',
    roleDesc: '全球最高派彩率低抽水莊家，職業注碼（Sharp Money）真實定價錨點',
    ahCompanyIds: [47],
    xmlCompanyId: null,
    euCompanyIds: [177],
    weight: 1.35,
  },
  {
    key: 'sbobet',
    rank: 6,
    nameHk: '利記',
    nameEn: 'SBOBET',
    badge: '亞洲主力',
    tier: 'sharp_asia',
    roleDesc: '亞洲大額注碼主力莊家，與皇冠形成雙核交叉驗證',
    ahCompanyIds: [31],
    xmlCompanyId: 31,
    euCompanyIds: [474],
    weight: 1.22,
  },
  {
    key: 'ladbrokes',
    rank: 7,
    nameHk: '立博',
    nameEn: 'Ladbrokes',
    badge: '英系權威',
    tier: 'euro_major',
    roleDesc: '英國老牌主流莊家，對英超英冠及歐洲主流聯賽勝負把握精準',
    ahCompanyIds: [4],
    xmlCompanyId: 4,
    euCompanyIds: [82],
    weight: 1.10,
  },
  {
    key: 'williamhill',
    rank: 8,
    nameHk: '威廉希爾',
    nameEn: 'William Hill',
    badge: '歐賠鼻祖',
    tier: 'euro_major',
    roleDesc: '歐洲賠率定價鼻祖，平局防範與冷門賠率結構極具參考價值',
    ahCompanyIds: [9],
    xmlCompanyId: null,
    euCompanyIds: [115],
    weight: 1.12,
  },
  {
    key: 'vcbet',
    rank: 9,
    nameHk: '韋德',
    nameEn: 'BetVictor',
    badge: '高返還歐亞',
    tier: 'euro_major',
    roleDesc: '高返還率歐亞雙線機構，盤口轉換靈敏度高',
    ahCompanyIds: [14],
    xmlCompanyId: 14,
    euCompanyIds: [81],
    weight: 1.08,
  },
  {
    key: 'easybets',
    rank: 10,
    nameHk: '易勝博',
    nameEn: 'Easybets',
    badge: '亞盤老牌',
    tier: 'asia_major',
    roleDesc: '亞洲資深操盤機構，常與澳彩初盤構成冷熱對照',
    ahCompanyIds: [12],
    xmlCompanyId: 12,
    euCompanyIds: [90],
    weight: 1.06,
  },
  {
    key: 'm88',
    rank: 11,
    nameHk: '明陞',
    nameEn: 'M88',
    badge: '亞洲滾球',
    tier: 'asia_major',
    roleDesc: '亞洲主流讓球及滾球莊家，臨場水位調整緊貼大市資金',
    ahCompanyIds: [17],
    xmlCompanyId: 17,
    euCompanyIds: [517, 826],
    weight: 1.05,
  },
  {
    key: '12bet',
    rank: 12,
    nameHk: '壹貳博',
    nameEn: '12BET',
    badge: '臨場敏銳',
    tier: 'asia_major',
    roleDesc: '亞洲同步盤主流機構，臨場半小時變水信號鮮明',
    ahCompanyIds: [24],
    xmlCompanyId: 24,
    euCompanyIds: [18],
    weight: 1.04,
  },
  {
    key: 'wewbet',
    rank: 13,
    nameHk: '盈禾',
    nameEn: 'Wewbet',
    badge: '全盤覆蓋',
    tier: 'asia_major',
    roleDesc: '高覆蓋度亞洲外圍機構（次級聯賽同步兼容 18Bet / 10BET / Bwin 補位）',
    ahCompanyIds: [35, 42, 22, 49],
    xmlCompanyId: 35,
    euCompanyIds: [976, 16, 255, 104],
    weight: 1.02,
  },
];

const EXTRA_XML_COMPANIES = [
  { key: '10bet', xmlCompanyId: 22, nameHk: '10BET' },
  { key: '18bet', xmlCompanyId: 42, nameHk: '18Bet' },
];

const AH_ID_TO_BOOK_KEY = new Map();
const EU_ID_TO_BOOK_KEY = new Map();
const BOOK_BY_KEY = new Map();

for (const bk of MAINSTREAM_13_BOOKMAKERS) {
  BOOK_BY_KEY.set(bk.key, bk);
  for (const cid of bk.ahCompanyIds) {
    if (!AH_ID_TO_BOOK_KEY.has(cid)) {
      AH_ID_TO_BOOK_KEY.set(cid, bk.key);
    }
  }
  for (const eid of bk.euCompanyIds) {
    if (!EU_ID_TO_BOOK_KEY.has(eid)) {
      EU_ID_TO_BOOK_KEY.set(eid, bk.key);
    }
  }
}

const HANDICAP_CN = {
  0: '平手',
  0.25: '平/半',
  0.5: '半球',
  0.75: '半/一',
  1: '一球',
  1.25: '一/球半',
  1.5: '球半',
  1.75: '球半/兩',
  2: '兩球',
  2.25: '兩/兩半',
  2.5: '兩球半',
  2.75: '兩半/三',
  3: '三球',
  3.25: '三/三半',
  3.5: '三球半',
  3.75: '三半/四',
  4: '四球',
};

const TERM_S2HK = [
  ['预计阵容', '預計陣容'],
  ['首发阵容', '首發陣容'],
  ['主教练', '主教練'],
  ['红牌禁赛', '紅牌禁賽'],
  ['黄牌禁赛', '黃牌禁賽'],
  ['累计黄牌停赛', '累計黃牌停賽'],
  ['停赛', '停賽'],
  ['肌肉损伤', '肌肉損傷'],
  ['腿筋受伤', '腿筋受傷'],
  ['膝盖受伤', '膝蓋受傷'],
  ['脚踝受伤', '腳踝受傷'],
  ['腹股沟受伤', '腹股溝受傷'],
  ['十字韧带撕裂', '十字韌帶撕裂'],
  ['脑震荡', '腦震盪'],
  ['身体不适', '身體不適'],
  ['受伤', '受傷'],
  ['伤病', '傷病'],
  ['替补', '後備'],
  ['伤停', '傷停'],
  ['进球', '入球'],
  ['失球', '失球'],
  ['被射门', '被射門'],
  ['射门', '射門'],
  ['射正', '射中目標'],
  ['进攻', '進攻'],
  ['危险进攻', '危險進攻'],
  ['控球率', '控球率'],
  ['角球', '角球'],
  ['黄牌', '黃牌'],
  ['红牌', '紅牌'],
  ['点球', '十二碼'],
  ['乌龙', '烏龍球'],
  ['万欧元', '萬歐元'],
  ['女足', '女足'],
  ['澳超', '澳職'],
  ['澳女联', '澳女聯'],
  ['英超', '英超'],
  ['英冠', '英冠'],
  ['英甲', '英甲'],
  ['英乙', '英乙'],
  ['意甲', '意甲'],
  ['西甲', '西甲'],
  ['德甲', '德甲'],
  ['法甲', '法甲'],
  ['葡超', '葡超'],
  ['苏超', '蘇超'],
  ['荷甲', '荷甲'],
  ['比甲', '比甲'],
  ['土超', '土超'],
  ['沙特联', '沙地聯'],
  ['阿联酋超', '阿聯酋超'],
  ['欧冠', '歐聯'],
  ['欧联', '歐霸'],
  ['亚冠', '亞冠'],
  ['联', '聯'],
  ['杯', '盃'],
  ['队', '隊'],
  ['门', '門'],
  ['马', '馬'],
  ['亚', '亞'],
  ['东', '東'],
  ['兰', '蘭'],
  ['伦', '倫'],
  ['顿', '頓'],
  ['尔', '爾'],
  ['斯', '斯'],
  ['达', '達'],
  ['纳', '納'],
  ['维', '維'],
  ['罗', '羅'],
  ['莱', '萊'],
  ['萨', '薩'],
  ['纽', '紐'],
  ['诺', '諾'],
  ['谢', '謝'],
  ['贝', '貝'],
  ['赫', '赫'],
  ['迪', '迪'],
  ['里斯本', '里斯本'],
  ['狮吼', '獅吼'],
  ['光荣', '光榮'],
  ['胜利', '勝利'],
  ['悉尼', '悉尼'],
  ['墨尔本', '墨爾本'],
  ['阿德莱德', '阿德萊德'],
  ['麦克阿瑟', '麥克阿瑟'],
  ['喷气机', '噴射機'],
  ['凤凰', '鳳凰'],
  ['流浪', '流浪'],
  ['阿森纳', '阿仙奴'],
  ['切尔西', '車路士'],
  ['曼彻斯特联', '曼聯'],
  ['曼联', '曼聯'],
  ['曼彻斯特城', '曼城'],
  ['曼城', '曼城'],
  ['利物浦', '利物浦'],
  ['托特纳姆热刺', '熱刺'],
  ['热刺', '熱刺'],
  ['纽卡斯尔联', '紐卡素'],
  ['阿斯顿维拉', '阿士東維拉'],
  ['布莱顿', '白禮頓'],
  ['西汉姆联', '韋斯咸'],
  ['水晶宫', '水晶宮'],
  ['富勒姆', '富咸'],
  ['布伦特福德', '賓福特'],
  ['诺丁汉森林', '諾定咸森林'],
  ['埃弗顿', '愛華頓'],
  ['狼队', '狼隊'],
  ['莱斯特城', '李斯特城'],
  ['伊普斯维奇', '葉士域治'],
  ['南安普顿', '修咸頓'],
  ['利兹联', '列斯聯'],
  ['伯恩利', '般尼'],
  ['谢菲尔德联', '錫菲聯'],
  ['桑德兰', '新特蘭'],
  ['米德尔斯堡', '米杜士堡'],
  ['考文垂', '高雲地利'],
  ['西布罗姆维奇', '西布朗'],
  ['布莱克本', '布力般流浪'],
  ['诺维奇', '諾域治'],
  ['沃特福德', '屈福特'],
  ['斯旺西', '史雲斯'],
  ['卡迪夫城', '卡迪夫城'],
  ['女王公园巡游者', '昆士柏流浪'],
  ['普利茅斯', '普利茅夫'],
  ['朴茨茅斯', '樸茨茅夫'],
  ['尤文图斯', '祖雲達斯'],
  ['国际米兰', '國際米蘭'],
  ['AC米兰', 'AC米蘭'],
  ['那不勒斯', '拿玻里'],
  ['亚特兰大', '阿特蘭大'],
  ['拉齐奥', '拉素'],
  ['佛罗伦萨', '費倫天拿'],
  ['皇家马德里', '皇家馬德里'],
  ['巴塞罗那', '巴塞隆拿'],
  ['马德里竞技', '馬德里體育會'],
  ['拜仁慕尼黑', '拜仁慕尼黑'],
  ['多特蒙德', '多蒙特'],
  ['勒沃库森', '利華古遜'],
  ['巴黎圣日耳曼', '巴黎聖日耳門'],
  ['本菲卡', '賓菲加'],
  ['葡萄牙体育', '士砵亭'],
  ['波尔圖', '波圖'],
  ['波尔图', '波圖'],
  ['凯尔特人', '些路迪'],
  ['格拉斯哥流浪', '格拉斯哥流浪'],
];

function toHkText(raw, dynamicMap = null) {
  if (!raw) return '';
  let out = String(raw)
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
  if (dynamicMap && dynamicMap.size > 0) {
    for (const [sc, hk] of dynamicMap.entries()) {
      if (sc && hk && sc !== hk && out.includes(sc)) {
        out = out.split(sc).join(hk);
      }
    }
  }
  for (const [sc, hk] of TERM_S2HK) {
    if (out.includes(sc)) {
      out = out.split(sc).join(hk);
    }
  }
  return out;
}

function safeFloat(val) {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : null;
}

function safeInt(val, fallback = 0) {
  if (val === null || val === undefined || val === '') return fallback;
  const n = parseInt(String(val), 10);
  return Number.isFinite(n) ? n : fallback;
}

function formatHandicapHk(line) {
  const n = safeFloat(line);
  if (n === null) return '未開盤';
  if (Math.abs(n) < 1e-6) return '平手 (0)';
  const absV = Math.round(Math.abs(n) * 4) / 4;
  const label = HANDICAP_CN[absV] || `${absV}球`;
  const prefix = n > 0 ? '主讓' : '受讓';
  const signed = n > 0 ? `-${absV}` : `+${absV}`;
  return `${prefix}${label} (${signed})`;
}

function formatOuHk(line) {
  const n = safeFloat(line);
  if (n === null) return '未開盤';
  const whole = Math.floor(n + 1e-6);
  const frac = Math.round((n - whole) * 4) / 4;
  if (Math.abs(frac - 0.25) < 1e-4) return `${whole}/${whole + 0.5} 球`;
  if (Math.abs(frac - 0.75) < 1e-4) return `${whole + 0.5}/${whole + 1} 球`;
  return `${n} 球`;
}

/**
 * Settle Asian Handicap outcome for finished matches (賽果盤路結算)
 * Convention: line > 0 means Home gives `line` goals (e.g. +0.5 => Home -0.5).
 */
function settleAsianHandicap(homeScore, awayScore, line) {
  const hs = safeFloat(homeScore);
  const as = safeFloat(awayScore);
  const ln = safeFloat(line);
  if (hs === null || as === null || ln === null) return null;
  const diff = (hs - as) - ln;
  if (diff > 0.35) return { code: 'HOME_WIN', label: '主贏盤', side: 'home' };
  if (diff > 0.1) return { code: 'HOME_HALF', label: '主贏半', side: 'home' };
  if (Math.abs(diff) <= 0.1) return { code: 'PUSH', label: '走水', side: 'push' };
  if (diff >= -0.35) return { code: 'AWAY_HALF', label: '客贏半', side: 'away' };
  return { code: 'AWAY_WIN', label: '客贏盤', side: 'away' };
}

function settleOverUnder(homeScore, awayScore, ouLine) {
  const hs = safeFloat(homeScore);
  const as = safeFloat(awayScore);
  const ln = safeFloat(ouLine);
  if (hs === null || as === null || ln === null) return null;
  const total = hs + as;
  const diff = total - ln;
  if (diff > 0.35) return { code: 'OVER', label: '大球', total };
  if (diff > 0.1) return { code: 'OVER_HALF', label: '大贏半', total };
  if (Math.abs(diff) <= 0.1) return { code: 'PUSH', label: '走水', total };
  if (diff >= -0.35) return { code: 'UNDER_HALF', label: '細贏半', total };
  return { code: 'UNDER', label: '細球', total };
}

module.exports = {
  MAINSTREAM_13_BOOKMAKERS,
  EXTRA_XML_COMPANIES,
  AH_ID_TO_BOOK_KEY,
  EU_ID_TO_BOOK_KEY,
  BOOK_BY_KEY,
  HANDICAP_CN,
  toHkText,
  safeFloat,
  safeInt,
  formatHandicapHk,
  formatOuHk,
  settleAsianHandicap,
  settleOverUnder,
};
