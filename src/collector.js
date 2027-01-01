'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  MAINSTREAM_13_BOOKMAKERS,
  AH_ID_TO_BOOK_KEY,
  EU_ID_TO_BOOK_KEY,
  BOOK_BY_KEY,
  toHkText,
  safeFloat,
  safeInt,
  formatHandicapHk,
  formatOuHk,
  settleAsianHandicap,
  settleOverUnder,
} = require('./bookmakers');
const { analyzeMatch, buildDailyParlays } = require('./agent');
const { ResilienceGuard } = require('./resilience');
const { ApiFootballProvider } = require('./providers/api_football');
const { registerDynamicMapping, lookupDualLeague, lookupDualTeam } = require('./translations');
const { DragonLearner } = require('./learner');

const DESKTOP_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: '*/*',
  'Accept-Language': 'zh-HK,zh-TW;q=0.9,zh-CN;q=0.8,en-US;q=0.7',
  Referer: 'https://live.titan007.com/',
  Origin: 'https://live.titan007.com',
};

const MOBILE_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  Accept: '*/*',
  'Accept-Language': 'zh-HK,zh-TW;q=0.9,zh-CN;q=0.8',
  Referer: 'https://m.titan007.com/',
};

const FOCUS_LEAGUES = [
  '英超', '英冠', '英甲', '英乙', '意甲', '西甲', '德甲', '法甲',
  '葡超', '蘇超', '荷甲', '比甲', '土超', '歐聯', '歐霸', '歐協',
  '亞冠', '澳職', '日職', '韓職', '沙地聯', '阿聯酋超', '美職',
];

const gbDecoder = new TextDecoder('gb18030');
const utf8Decoder = new TextDecoder('utf-8');
let activeGuard = new ResilienceGuard();

function hktNow() {
  return new Date(Date.now() + 8 * 3600 * 1000);
}

function formatHktIso(date = new Date()) {
  const hk = new Date(date.getTime() + 8 * 3600 * 1000);
  const y = hk.getUTCFullYear();
  const m = String(hk.getUTCMonth() + 1).padStart(2, '0');
  const d = String(hk.getUTCDate()).padStart(2, '0');
  const hh = String(hk.getUTCHours()).padStart(2, '0');
  const mm = String(hk.getUTCMinutes()).padStart(2, '0');
  const ss = String(hk.getUTCSeconds()).padStart(2, '0');
  return `${y}-${m}-${d} ${hh}:${mm}:${ss} HKT`;
}

function hktDateYmd(offsetDays = 0) {
  const hk = new Date(Date.now() + (8 * 3600 + offsetDays * 86400) * 1000);
  const y = hk.getUTCFullYear();
  const m = String(hk.getUTCMonth() + 1).padStart(2, '0');
  const d = String(hk.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

async function fetchText(url, { headers = DESKTOP_HEADERS, timeoutMs = 7500, encoding = 'utf-8' } = {}) {
  const decoder = encoding === 'gb18030' ? gbDecoder : utf8Decoder;
  return activeGuard.fetchConditionalText(url, { headers, timeoutMs, decoder });
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let idx = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const cur = idx++;
      if (cur >= items.length) break;
      try {
        results[cur] = await worker(items[cur], cur);
      } catch (_err) {
        results[cur] = null;
      }
    }
  });
  await Promise.all(runners);
  return results;
}

function computeStatusInfo(code, tsTuple, kickoffHm, dateMd, yearStr) {
  const map = {
    0: ['upcoming', '未開賽'],
    1: ['live', '上半場'],
    2: ['live', '中場'],
    3: ['live', '下半場'],
    4: ['live', '加時'],
    5: ['live', '十二碼'],
    '-1': ['finished', '完場'],
    '-10': ['postponed', '取消'],
    '-11': ['postponed', '待定'],
    '-12': ['postponed', '腰斬'],
    '-13': ['postponed', '中斷'],
    '-14': ['postponed', '推遲'],
  };
  const [group, label] = map[String(code)] || ['upcoming', '未開賽'];

  let kickoffEpoch = 0;
  let kickoffIso = '';
  try {
    if (yearStr && dateMd && kickoffHm && dateMd.includes('-') && kickoffHm.includes(':')) {
      const [mo, dy] = dateMd.split('-').map((v) => parseInt(v, 10));
      const [hh, mm] = kickoffHm.split(':').map((v) => parseInt(v, 10));
      const yr = parseInt(yearStr, 10);
      const utcMs = Date.UTC(yr, mo - 1, dy, hh - 8, mm, 0);
      kickoffEpoch = Math.floor(utcMs / 1000);
      kickoffIso = `${yr}-${String(mo).padStart(2, '0')}-${String(dy).padStart(2, '0')}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+08:00`;
    }
  } catch (_e) {
    // fallback below
  }

  let minute = '';
  if ((code === 1 || code === 3) && tsTuple) {
    const parts = String(tsTuple).split(',').map((s) => parseInt(s.trim(), 10));
    if (parts.length >= 6 && parts.every((n) => Number.isFinite(n))) {
      // Titan007 tuple A[12] is HKT half-start time (month is 0-indexed)
      const halfStartUtcMs = Date.UTC(parts[0], parts[1], parts[2], parts[3] - 8, parts[4], parts[5]);
      const elapsedMin = Math.max(1, Math.floor((Date.now() - halfStartUtcMs) / 60000));
      if (code === 1) {
        minute = elapsedMin > 45 ? '45+' : String(elapsedMin);
      } else {
        const m2 = 45 + elapsedMin;
        minute = m2 > 90 ? '90+' : String(m2);
      }
    }
  } else if (code === 2) {
    minute = 'HT';
  } else if (code === 4) {
    minute = 'ET';
  } else if (code === 5) {
    minute = 'PEN';
  }

  return {
    code,
    group,
    label,
    minute,
    kickoffHm: kickoffHm || '',
    kickoffIso,
    kickoffEpoch,
  };
}

class FootballCollector {
  constructor({ dataDir = path.join(__dirname, '..', 'data') } = {}) {
    this.dataDir = dataDir;
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.resilience = new ResilienceGuard({ dataDir: this.dataDir });
    activeGuard = this.resilience;
    this.learner = new DragonLearner({ dataDir: this.dataDir });
    this.officialApi = new ApiFootballProvider();
    this.activeProvider = this.officialApi.isConfigured() ? 'api_football' : 'tiered_cache';

    this.simpToHk = new Map();
    this.matchesById = new Map();
    this.matchOrder = [];
    this.recentFlashes = [];
    this.prevWaterState = new Map();

    // Caches with timestamps
    this.eu1x2Cache = new Map();       // mid -> { ts, isHkjc, booksByKey, rawCount }
    this.handicap13Cache = new Map();  // mid -> { ts, ahByKey, ouByKey }
    this.deepDetailCache = new Map();  // mid -> { ts, detail }

    this.lastSyncIso = '';
    this.lastSyncEpoch = 0;
    this.syncCount = 0;
    this.rawScannedCount = 0;
    this.subscribers = new Set();
    this._syncPromise = null;
  }

  toHk(str) {
    return toHkText(str, this.simpToHk);
  }

  cacheBuster() {
    return `007${Date.now()}`;
  }

  // 1. Parse live/upcoming/finished global slate from bfdata_ut.js + mobile schedule
  async fetchRawMatches() {
    const r = this.cacheBuster();
    let bfTxt = '';
    try {
      bfTxt = await fetchText(`https://livestatic.titan007.com/vbsxml/bfdata_ut.js?r=${r}`);
    } catch (_e) {
      bfTxt = await fetchText(`https://bf.titan007.com/vbsxml/bfdata_ut.js?r=${r}`);
    }

    const parsed = [];
    const seen = new Set();
    const rowRe = /^A\[\d+\]\s*=\s*"(.*)"\.split\('\^'\);?$/;

    for (const rawLine of bfTxt.replace(/\r/g, '\n').split('\n')) {
      const line = rawLine.trim();
      if (!line.startsWith('A[')) continue;
      const m = line.match(rowRe);
      if (!m) continue;
      const c = m[1].split('^');
      if (c.length < 44) continue;
      const id = c[0].trim();
      if (!id || id === '0' || seen.has(id)) continue;

      const lgOuter = toHkText(c[2] || c[3]);
      const lgEn = toHkText(c[4]);
      const lgHkRaw = toHkText(c[3] || c[2]);
      const hOuter = toHkText(c[5] || c[6]);
      const hEn = toHkText(c[7]);
      const hHkRaw = toHkText(c[6] || c[5]);
      const aOuter = toHkText(c[8] || c[9]);
      const aEn = toHkText(c[10]);
      const aHkRaw = toHkText(c[9] || c[8]);

      const lgDual = lgEn ? lookupDualLeague(lgEn) : { hkjc: '', outer: '' };
      const hDual = hEn ? lookupDualTeam(hEn) : { hkjc: '', outer: '' };
      const aDual = aEn ? lookupDualTeam(aEn) : { hkjc: '', outer: '' };

      const leagueHkjc = (lgDual.hkjc && lgDual.hkjc !== lgEn) ? lgDual.hkjc : this.toHk(lgHkRaw);
      const leagueOuter = (lgDual.outer && lgDual.outer !== lgEn) ? lgDual.outer : lgOuter;
      const homeHkjc = (hDual.hkjc && hDual.hkjc !== hEn) ? hDual.hkjc : this.toHk(hHkRaw);
      const homeOuter = (hDual.outer && hDual.outer !== hEn) ? hDual.outer : hOuter;
      const awayHkjc = (aDual.hkjc && aDual.hkjc !== aEn) ? aDual.hkjc : this.toHk(aHkRaw);
      const awayOuter = (aDual.outer && aDual.outer !== aEn) ? aDual.outer : aOuter;

      if (lgEn) registerDynamicMapping('league', lgEn, leagueHkjc, leagueOuter);
      if (hEn) registerDynamicMapping('team', hEn, homeHkjc, homeOuter);
      if (aEn) registerDynamicMapping('team', aEn, awayHkjc, awayOuter);

      if (lgOuter && leagueHkjc) this.simpToHk.set(lgOuter, leagueHkjc);
      if (hOuter && homeHkjc) this.simpToHk.set(hOuter, homeHkjc);
      if (aOuter && awayHkjc) this.simpToHk.set(aOuter, awayHkjc);

      const code = safeInt(c[13], 0);
      if (code <= -10) continue; // Skip cancelled/postponed matches without active play

      const dateMd = (c[36] || '').trim();
      const yearStr = (c[43] || String(hktNow().getUTCFullYear())).trim();
      const kickoffHm = (c[11] || '').trim();
      const status = computeStatusInfo(code, c[12], kickoffHm, dateMd, yearStr);

      seen.add(id);
      parsed.push({
        id,
        leagueColor: c[1] || '#0A84FF',
        leagueHk: leagueHkjc,
        leagueHkjc,
        leagueOuter,
        leagueEn: lgEn,
        homeHk: homeHkjc,
        homeHkjc,
        homeOuter,
        homeEn: hEn,
        awayHk: awayHkjc,
        awayHkjc,
        awayOuter,
        awayEn: aEn,
        dateMd,
        year: yearStr,
        kickoff: kickoffHm,
        status,
        homeScore: code !== 0 ? safeInt(c[14], 0) : null,
        awayScore: code !== 0 ? safeInt(c[15], 0) : null,
        htScore: c[16] !== '' && c[17] !== '' ? `${c[16]}-${c[17]}` : '',
        homeRed: safeInt(c[18], 0),
        awayRed: safeInt(c[19], 0),
        homeYellow: safeInt(c[20], 0),
        awayYellow: safeInt(c[21], 0),
        homeRank: String(c[22] || '').replace(/[^0-9]/g, ''),
        awayRank: String(c[23] || '').replace(/[^0-9]/g, ''),
        homeCorner: c.length > 49 && c[48] !== '' ? safeInt(c[48], 0) : null,
        awayCorner: c.length > 49 && c[49] !== '' ? safeInt(c[49], 0) : null,
        hasLineup: c.length > 51 && c[51] === '1',
        bfAhHint: c.length > 29 ? safeFloat(c[29]) : null,
        bfOuHint: c.length > 46 ? safeFloat(c[46]) : null,
      });
    }

    // Supplement with today's mobile schedule so earlier finished matches from today stay in 賽果
    try {
      const todayYmd = hktDateYmd(0);
      const mobItems = await this.fetchMobileSchedule(todayYmd);
      for (const item of mobItems) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          parsed.push(item);
        }
      }
    } catch (_e) {
      // ignore optional mobile schedule supplement failure
    }

    return parsed;
  }

  async fetchMobileSchedule(dateYmd) {
    const out = [];
    const txt = await fetchText(`https://m.titan007.com/schedule.htm?date=${dateYmd}`, {
      headers: MOBILE_HEADERS,
      timeoutMs: 7500,
    });
    const mSc = txt.match(/var\s+sclassDataStr\s*=\s*"([^"]*)"/);
    const mSd = txt.match(/var\s+scheduleDataStr\s*=\s*"([^"]*)"/);
    if (!mSd) return out;

    const leagueMap = new Map();
    if (mSc) {
      for (const seg of mSc[1].split('!')) {
        const sc = seg.split('^');
        if (sc.length >= 5 && sc[1].trim()) {
          leagueMap.set(sc[1].trim(), [this.toHk(sc[0].trim()), sc[4].trim() || '#0A84FF']);
        }
      }
    }

    for (const seg of mSd[1].split('!')) {
      const c = seg.split('^');
      if (c.length < 15) continue;
      const id = c[0].trim();
      if (!/^\d+$/.test(id) || id === '0') continue;
      const code = safeInt(c[2], 0);
      if (code <= -10) continue;

      const [leagueHk, leagueColor] = leagueMap.get(c[1].trim()) || ['外圍聯賽', '#0A84FF'];
      const dtRaw = c[3].trim(); // YYYYMMDDHHMMSS
      let year = dateYmd.slice(0, 4);
      let dateMd = dateYmd.slice(5);
      let kickoff = '';
      if (dtRaw.length >= 12 && /^\d{12}/.test(dtRaw)) {
        year = dtRaw.slice(0, 4);
        dateMd = `${dtRaw.slice(4, 6)}-${dtRaw.slice(6, 8)}`;
        kickoff = `${dtRaw.slice(8, 10)}:${dtRaw.slice(10, 12)}`;
      }
      const status = computeStatusInfo(code, '', kickoff, dateMd, year);
      const homeHk = this.toHk(c[5]);
      const awayHk = this.toHk(c[6]);
      if (!homeHk || !awayHk) continue;

      out.push({
        id,
        leagueColor,
        leagueHk,
        leagueEn: '',
        homeHk,
        homeEn: '',
        awayHk,
        awayEn: '',
        dateMd,
        year,
        kickoff,
        status,
        homeScore: code !== 0 ? safeInt(c[7], 0) : null,
        awayScore: code !== 0 ? safeInt(c[8], 0) : null,
        htScore: code !== 0 && c[9] !== '' && c[10] !== '' ? `${c[9]}-${c[10]}` : '',
        homeRed: c.length > 11 ? safeInt(c[11], 0) : 0,
        awayRed: c.length > 12 ? safeInt(c[12], 0) : 0,
        homeYellow: c.length > 13 ? safeInt(c[13], 0) : 0,
        awayYellow: c.length > 14 ? safeInt(c[14], 0) : 0,
        homeRank: c.length > 19 ? String(c[19]).replace(/[^0-9]/g, '') : '',
        awayRank: c.length > 20 ? String(c[20]).replace(/[^0-9]/g, '') : '',
        homeCorner: null,
        awayCorner: null,
        hasLineup: false,
        bfAhHint: c.length > 24 ? safeFloat(c[24]) : null,
        bfOuHint: c.length > 27 ? safeFloat(c[27]) : null,
      });
    }
    return out;
  }

  // 2. Batch Crown Opening + Instant + Rolling odds (sbOddsData.js) & Corners (sbCorner.js)
  async fetchSbOddsAndCorners() {
    const r = this.cacheBuster();
    const [sbRes, cornerRes] = await Promise.allSettled([
      fetchText(`https://livestatic.titan007.com/vbsxml/sbOddsData.js?r=${r}`),
      fetchText(`https://livestatic.titan007.com/vbsxml/sbCorner.js?r=${r}`),
    ]);

    const sbMap = new Map();
    if (sbRes.status === 'fulfilled') {
      const re = /sData\[(\d+)\]\s*=\s*(\[\[.*?\]\]);/g;
      let m;
      while ((m = re.exec(sbRes.value)) !== null) {
        const mid = m[1];
        let arrTxt = m[2].replace(/,(?!\s*[\[\d\-])/g, ',null');
        arrTxt = arrTxt.replace(/\[,/g, '[null,').replace(/,\]/g, ',null]');
        try {
          const arr = JSON.parse(arrTxt);
          const seg = (i) => (Array.isArray(arr[i]) ? arr[i].map(safeFloat) : []);
          const ahS = seg(0);
          const euS = seg(1);
          const ouS = seg(2);
          const htAh = seg(3);
          const htOu = seg(4);

          sbMap.set(mid, {
            ah: {
              openHome: ahS[0] ?? null,
              openLine: ahS[1] ?? null,
              openAway: ahS[2] ?? null,
              liveHome: ahS[3] ?? ahS[0] ?? null,
              liveLine: ahS[4] ?? ahS[1] ?? null,
              liveAway: ahS[5] ?? ahS[2] ?? null,
              runHome: ahS[6] ?? null,
              runLine: ahS[7] ?? null,
              runAway: ahS[8] ?? null,
            },
            eu: {
              open: euS.length >= 3 && euS[0] && euS[1] && euS[2] ? [euS[0], euS[1], euS[2]] : null,
              live:
                euS.length >= 6 && euS[3] && euS[4] && euS[5]
                  ? [euS[3], euS[4], euS[5]]
                  : euS.length >= 3 && euS[0] && euS[1] && euS[2]
                  ? [euS[0], euS[1], euS[2]]
                  : null,
              run: euS.length >= 9 && euS[6] && euS[7] && euS[8] ? [euS[6], euS[7], euS[8]] : null,
            },
            ou: {
              openOver: ouS[0] ?? null,
              openLine: ouS[1] ?? null,
              openUnder: ouS[2] ?? null,
              liveOver: ouS[3] ?? ouS[0] ?? null,
              liveLine: ouS[4] ?? ouS[1] ?? null,
              liveUnder: ouS[5] ?? ouS[2] ?? null,
              runOver: ouS[6] ?? null,
              runLine: ouS[7] ?? null,
              runUnder: ouS[8] ?? null,
            },
            htAh: {
              openLine: htAh[1] ?? null,
              liveLine: htAh[4] ?? htAh[1] ?? null,
              liveHome: htAh[3] ?? null,
              liveAway: htAh[5] ?? null,
            },
            htOu: {
              openLine: htOu[1] ?? null,
              liveLine: htOu[4] ?? htOu[1] ?? null,
              liveOver: htOu[3] ?? null,
              liveUnder: htOu[5] ?? null,
            },
          });
        } catch (_e) {
          // skip malformed entry
        }
      }
    }

    const cornerMap = new Map();
    if (cornerRes.status === 'fulfilled') {
      const re = /sCornerData\[(\d+)\]="([^"]+)"/g;
      let m;
      while ((m = re.exec(cornerRes.value)) !== null) {
        const mid = m[1];
        const parts = m[2].split('^');
        const letP = (parts[0] || '').split(',').map(safeFloat);
        const totP = (parts[1] || '').split(',').map(safeFloat);
        cornerMap.set(mid, {
          ahOpen: letP.length >= 3 && letP[1] !== null ? [letP[0], letP[1], letP[2]] : null,
          ahLive: letP.length >= 6 && letP[4] !== null ? [letP[3], letP[4], letP[5]] : null,
          ouOpen: totP.length >= 3 && totP[1] !== null ? [totP[0], totP[1], totP[2]] : null,
          ouLive: totP.length >= 6 && totP[4] !== null ? [totP[3], totP[4], totP[5]] : null,
        });
      }
    }

    return { sbMap, cornerMap };
  }

  // 3. Batch Multi-Bookmaker XML feeds (goalBf3.xml + goal1..42.xml)
  async fetchBatchGoalXmls() {
    const r = this.cacheBuster();
    const xmlTargets = [
      { key: 'crown', cid: 3 },
      { key: 'macauslot', cid: 1 },
      { key: 'ladbrokes', cid: 4 },
      { key: 'bet365', cid: 8 },
      { key: 'easybets', cid: 12 },
      { key: 'vcbet', cid: 14 },
      { key: 'm88', cid: 17 },
      { key: '12bet', cid: 24 },
      { key: 'sbobet', cid: 31 },
      { key: 'wewbet', cid: 35 },
      { key: 'wewbet_alt42', cid: 42 },
      { key: 'wewbet_alt22', cid: 22 },
    ];

    const perBookMap = new Map();
    await Promise.all(
      xmlTargets.map(async ({ key, cid }) => {
        const fname = cid === 3 ? 'goalBf3' : `goal${cid}`;
        try {
          const xml = await fetchText(`https://livestatic.titan007.com/vbsxml/${fname}.xml?r=${r}`, {
            timeoutMs: 6500,
          });
          const matchMap = new Map();
          const re = /<m>(.*?)<\/m>/g;
          let m;
          while ((m = re.exec(xml)) !== null) {
            const d = m[1].split(',');
            if (d.length < 17) continue;
            const mid = d[0].trim();
            const ahClosed = d[14].trim() !== '0';
            const euClosed = d[15].trim() !== '0';
            const ouClosed = d[16].trim() !== '0';
            const isRunning = d[13].trim() === '2' || (d.length > 17 && d[17].trim() === '3');

            const ahLiveLine = ahClosed ? null : safeFloat(d[2]);
            const ahHome = ahClosed ? null : safeFloat(d[3]);
            const ahAway = ahClosed ? null : safeFloat(d[4]);
            const euH = euClosed ? null : safeFloat(d[6]);
            const euD = euClosed ? null : safeFloat(d[7]);
            const euA = euClosed ? null : safeFloat(d[8]);
            const ouLiveLine = ouClosed ? null : safeFloat(d[10]);
            const ouOver = ouClosed ? null : safeFloat(d[11]);
            const ouUnder = ouClosed ? null : safeFloat(d[12]);

            const ahOpenLine = safeFloat(d[d.length - 2]) ?? ahLiveLine;
            const ouOpenLine = safeFloat(d[d.length - 1]) ?? ouLiveLine;

            matchMap.set(mid, {
              cid,
              isRunning,
              ahOpenLine,
              ahLiveLine,
              ahHome,
              ahAway,
              euLive: euH && euD && euA && !isRunning ? [euH, euD, euA] : null,
              euInplay: euH && euD && euA && isRunning ? [euH, euD, euA] : null,
              ouOpenLine,
              ouLiveLine,
              ouOver,
              ouUnder,
            });
          }
          perBookMap.set(key, matchMap);
        } catch (_e) {
          perBookMap.set(key, new Map());
        }
      })
    );
    return perBookMap;
  }

  // 4. Scan 1x2d/{mid}.js for ALL 13 mainstream bookmakers' Opening & Instant 1X2 + HKJC detection (ID=432)
  async scanOne1x2Header(mid) {
    const info = { ts: Date.now(), isHkjc: false, booksByKey: {}, rawCount: 0 };
    try {
      const txt = await fetchText(`https://1x2d.titan007.com/${mid}.js`, {
        headers: { ...DESKTOP_HEADERS, Range: 'bytes=0-22000' },
        timeoutMs: 4800,
      });
      const items = txt.match(/"(\d+\|\d+\|[^"]+)"/g) || [];
      info.rawCount = items.length;
      for (const raw of items) {
        const f = raw.slice(1, -1).split('|');
        if (f.length < 20) continue;
        const cid = safeInt(f[0], -1);
        const nameRaw = f[2] || '';
        let bKey = EU_ID_TO_BOOK_KEY.get(cid) || null;
        if (!bKey && /HK Jockey/i.test(nameRaw)) bKey = 'hkjc';
        if (!bKey) continue;

        const openArr = [safeFloat(f[3]), safeFloat(f[4]), safeFloat(f[5])];
        let liveArr = [safeFloat(f[10]), safeFloat(f[11]), safeFloat(f[12])];
        if (!liveArr.every((v) => v && v > 1)) liveArr = openArr;
        if (!openArr.every((v) => v && v > 1)) continue;

        if (bKey === 'hkjc') info.isHkjc = true;
        if (!info.booksByKey[bKey]) {
          info.booksByKey[bKey] = {
            cid,
            oddsId: f[1],
            open: openArr,
            live: liveArr,
            returnRate: safeFloat(f[16]),
            kelly: [safeFloat(f[17]), safeFloat(f[18]), safeFloat(f[19])],
          };
        }
      }
    } catch (_e) {
      // ignore timeout on individual match
    }
    this.eu1x2Cache.set(mid, info);
    return info;
  }

  // 5. Exact 13-Bookmaker Asian Handicap (oddskind=0), Over/Under (oddskind=1) & First-Half O/U (isHalf=1) Initial + Instant Water JSON
  async fetchHandicap13ForMatch(mid) {
    const ahByKey = {};
    const ouByKey = {};
    const htOuByKey = {};
    let hasHkjc48 = false;

    const [ahRes, ouRes, htOuRes] = await Promise.allSettled([
      fetchText(
        `https://m.titan007.com/HandicapDataInterface.ashx?scheid=${mid}&type=1&oddskind=0&isHalf=0`,
        { headers: MOBILE_HEADERS, timeoutMs: 5500 }
      ),
      fetchText(
        `https://m.titan007.com/HandicapDataInterface.ashx?scheid=${mid}&type=1&oddskind=1&isHalf=0`,
        { headers: MOBILE_HEADERS, timeoutMs: 5500 }
      ),
      fetchText(
        `https://m.titan007.com/HandicapDataInterface.ashx?scheid=${mid}&type=1&oddskind=1&isHalf=1`,
        { headers: MOBILE_HEADERS, timeoutMs: 5500 }
      ),
    ]);

    if (ahRes.status === 'fulfilled' && ahRes.value) {
      try {
        const obj = JSON.parse(ahRes.value);
        for (const comp of obj.companies || []) {
          const cid = safeInt(comp.companyId, -1);
          if (cid === 48) hasHkjc48 = true;
          const bKey = AH_ID_TO_BOOK_KEY.get(cid);
          if (!bKey || ahByKey[bKey]) continue;
          const d0 = (comp.details || [])[0];
          if (!d0) continue;
          ahByKey[bKey] = {
            cid,
            oddsId: d0.oddsId,
            openHome: safeFloat(d0.firstHomeOdds),
            openLine: safeFloat(d0.firstDrawOdds),
            openAway: safeFloat(d0.firstAwayOdds),
            liveHome: safeFloat(d0.homeOdds) ?? safeFloat(d0.firstHomeOdds),
            liveLine: safeFloat(d0.drawOdds) ?? safeFloat(d0.firstDrawOdds),
            liveAway: safeFloat(d0.awayOdds) ?? safeFloat(d0.firstAwayOdds),
            isClosed: Boolean(d0.isStopLive),
          };
        }
      } catch (_e) {
        // ignore JSON parse errors
      }
    }

    if (ouRes.status === 'fulfilled' && ouRes.value) {
      try {
        const obj = JSON.parse(ouRes.value);
        for (const comp of obj.companies || []) {
          const cid = safeInt(comp.companyId, -1);
          if (cid === 48) hasHkjc48 = true;
          const bKey = AH_ID_TO_BOOK_KEY.get(cid);
          if (!bKey || ouByKey[bKey]) continue;
          const d0 = (comp.details || [])[0];
          if (!d0) continue;
          ouByKey[bKey] = {
            cid,
            oddsId: d0.oddsId,
            openOver: safeFloat(d0.firstHomeOdds),
            openLine: safeFloat(d0.firstDrawOdds),
            openUnder: safeFloat(d0.firstAwayOdds),
            liveOver: safeFloat(d0.homeOdds) ?? safeFloat(d0.firstHomeOdds),
            liveLine: safeFloat(d0.drawOdds) ?? safeFloat(d0.firstDrawOdds),
            liveUnder: safeFloat(d0.awayOdds) ?? safeFloat(d0.firstAwayOdds),
            isClosed: Boolean(d0.isStopLive),
          };
        }
      } catch (_e) {
        // ignore JSON parse errors
      }
    }

    if (htOuRes.status === 'fulfilled' && htOuRes.value) {
      try {
        const obj = JSON.parse(htOuRes.value);
        for (const comp of obj.companies || []) {
          const cid = safeInt(comp.companyId, -1);
          if (cid === 48) hasHkjc48 = true;
          const bKey = AH_ID_TO_BOOK_KEY.get(cid);
          if (!bKey || htOuByKey[bKey]) continue;
          const d0 = (comp.details || [])[0];
          if (!d0) continue;
          htOuByKey[bKey] = {
            cid,
            oddsId: d0.oddsId,
            openOver: safeFloat(d0.firstHomeOdds),
            openLine: safeFloat(d0.firstDrawOdds),
            openUnder: safeFloat(d0.firstAwayOdds),
            liveOver: safeFloat(d0.homeOdds) ?? safeFloat(d0.firstHomeOdds),
            liveLine: safeFloat(d0.drawOdds) ?? safeFloat(d0.firstDrawOdds),
            liveUnder: safeFloat(d0.awayOdds) ?? safeFloat(d0.firstAwayOdds),
            isClosed: Boolean(d0.isStopLive),
          };
        }
      } catch (_e) {
        // ignore JSON parse errors
      }
    }

    const entry = { ts: Date.now(), ahByKey, ouByKey, htOuByKey, hasHkjc48 };
    this.handicap13Cache.set(mid, entry);
    return entry;
  }

  // Assemble the unified 13-bookmaker matrix for a single match
  buildBookmakers13Matrix(mid, sbEntry, xmlMaps) {
    const euInfo = this.eu1x2Cache.get(mid) || { booksByKey: {} };
    const h13 = this.handicap13Cache.get(mid) || { ahByKey: {}, ouByKey: {}, htOuByKey: {} };

    return MAINSTREAM_13_BOOKMAKERS.map((bk) => {
      const xmlPrimary = (xmlMaps.get(bk.key) || new Map()).get(mid);
      const xmlAlt =
        bk.key === 'wewbet'
          ? (xmlMaps.get('wewbet_alt42') || new Map()).get(mid) ||
            (xmlMaps.get('wewbet_alt22') || new Map()).get(mid)
          : null;
      const xmlRow = xmlPrimary || xmlAlt || null;

      let ah = h13.ahByKey[bk.key] ? { ...h13.ahByKey[bk.key] } : null;
      if (!ah && bk.key === 'crown' && sbEntry && sbEntry.ah && sbEntry.ah.openHome !== null) {
        ah = {
          openHome: sbEntry.ah.openHome,
          openLine: sbEntry.ah.openLine,
          openAway: sbEntry.ah.openAway,
          liveHome: sbEntry.ah.liveHome,
          liveLine: sbEntry.ah.liveLine,
          liveAway: sbEntry.ah.liveAway,
          isClosed: false,
        };
      } else if (!ah && xmlRow && xmlRow.ahHome !== null) {
        ah = {
          openHome: xmlRow.ahHome,
          openLine: xmlRow.ahOpenLine,
          openAway: xmlRow.ahAway,
          liveHome: xmlRow.ahHome,
          liveLine: xmlRow.ahLiveLine,
          liveAway: xmlRow.ahAway,
          isClosed: false,
        };
      }
      if (ah) {
        ah.openLineHk = formatHandicapHk(ah.openLine);
        ah.liveLineHk = formatHandicapHk(ah.liveLine);
        ah.homeTrend =
          ah.openHome !== null && ah.liveHome !== null
            ? ah.liveHome < ah.openHome - 0.005
              ? 'down'
              : ah.liveHome > ah.openHome + 0.005
              ? 'up'
              : 'flat'
            : 'flat';
        ah.awayTrend =
          ah.openAway !== null && ah.liveAway !== null
            ? ah.liveAway < ah.openAway - 0.005
              ? 'down'
              : ah.liveAway > ah.openAway + 0.005
              ? 'up'
              : 'flat'
            : 'flat';
        ah.lineTrend =
          ah.openLine !== null && ah.liveLine !== null
            ? ah.liveLine > ah.openLine + 0.05
              ? 'up'
              : ah.liveLine < ah.openLine - 0.05
              ? 'down'
              : 'flat'
            : 'flat';
      }

      let ou = h13.ouByKey[bk.key] ? { ...h13.ouByKey[bk.key] } : null;
      if (!ou && bk.key === 'crown' && sbEntry && sbEntry.ou && sbEntry.ou.openOver !== null) {
        ou = {
          openOver: sbEntry.ou.openOver,
          openLine: sbEntry.ou.openLine,
          openUnder: sbEntry.ou.openUnder,
          liveOver: sbEntry.ou.liveOver,
          liveLine: sbEntry.ou.liveLine,
          liveUnder: sbEntry.ou.liveUnder,
          isClosed: false,
        };
      } else if (!ou && xmlRow && xmlRow.ouOver !== null) {
        ou = {
          openOver: xmlRow.ouOver,
          openLine: xmlRow.ouOpenLine,
          openUnder: xmlRow.ouUnder,
          liveOver: xmlRow.ouOver,
          liveLine: xmlRow.ouLiveLine,
          liveUnder: xmlRow.ouUnder,
          isClosed: false,
        };
      }
      if (ou) {
        ou.openLineHk = formatOuHk(ou.openLine);
        ou.liveLineHk = formatOuHk(ou.liveLine);
        ou.overTrend =
          ou.openOver !== null && ou.liveOver !== null
            ? ou.liveOver < ou.openOver - 0.005
              ? 'down'
              : ou.liveOver > ou.openOver + 0.005
              ? 'up'
              : 'flat'
            : 'flat';
      }

      let eu = euInfo.booksByKey[bk.key] ? { ...euInfo.booksByKey[bk.key] } : null;
      if (!eu && bk.key === 'crown' && sbEntry && sbEntry.eu && sbEntry.eu.open) {
        eu = {
          open: sbEntry.eu.open,
          live: sbEntry.eu.live || sbEntry.eu.open,
          returnRate: null,
          kelly: null,
        };
      } else if (!eu && xmlRow && xmlRow.euLive) {
        eu = {
          open: xmlRow.euLive,
          live: xmlRow.euLive,
          returnRate: null,
          kelly: null,
        };
      }

      let htOu = h13.htOuByKey && h13.htOuByKey[bk.key] ? { ...h13.htOuByKey[bk.key] } : null;
      if (!htOu && bk.key === 'crown' && sbEntry && sbEntry.htOu && sbEntry.htOu.liveLine !== null) {
        htOu = {
          openOver: sbEntry.htOu.liveOver,
          openLine: sbEntry.htOu.openLine ?? sbEntry.htOu.liveLine,
          openUnder: sbEntry.htOu.liveUnder,
          liveOver: sbEntry.htOu.liveOver,
          liveLine: sbEntry.htOu.liveLine,
          liveUnder: sbEntry.htOu.liveUnder,
          isClosed: false,
        };
      }
      if (htOu) {
        htOu.openLineHk = formatOuHk(htOu.openLine);
        htOu.liveLineHk = formatOuHk(htOu.liveLine);
        htOu.overTrend =
          htOu.openOver !== null && htOu.liveOver !== null
            ? htOu.liveOver < htOu.openOver - 0.005
              ? 'down'
              : htOu.liveOver > htOu.openOver + 0.005
              ? 'up'
              : 'flat'
            : 'flat';
      }

      return {
        key: bk.key,
        rank: bk.rank,
        nameHk: bk.nameHk,
        nameEn: bk.nameEn,
        badge: bk.badge,
        tier: bk.tier,
        roleDesc: bk.roleDesc,
        weight: bk.weight,
        hasData: Boolean(ah || ou || eu || htOu),
        ah,
        ou,
        eu,
        htOu,
      };
    });
  }

  // Main full synchronization cycle (Single-Flight + Circuit-Breaker + Official API Slot + Tiered Polling)
  async syncAllMatches({ forceDeepRefresh = false } = {}) {
    if (this._syncPromise) return this._syncPromise;

    // Circuit-breaker protection: serve last good snapshot while cooling down after rate-limit/5xx
    if (!forceDeepRefresh && this.resilience.isCircuitOpen() && this.matchOrder.length > 0) {
      return this.getOverviewPayload();
    }

    this._syncPromise = this._doSync({ forceDeepRefresh }).finally(() => {
      this._syncPromise = null;
    });
    return this._syncPromise;
  }

  async _doSync({ forceDeepRefresh = false } = {}) {
    // Track A: If official API_FOOTBALL_KEY is configured, try official zero-blocking API first
    if (this.officialApi.isConfigured()) {
      try {
        // Best-effort lightweight dictionary warm-up from bfdata_ut.js so obscure English team names also map to Chinese
        await this.fetchRawMatches().catch(() => {});
        const officialMatches = await this.officialApi.fetchTodayOpenMatches(this.learner.getModelProfile());
        if (officialMatches.length > 0) {
          this.learner.reviewBatch(officialMatches);
          this.learner.trackAndReviewParlays(buildDailyParlays(officialMatches), officialMatches);
          this.activeProvider = 'api_football';
          this.rawScannedCount = officialMatches.length;
          this.matchesById = new Map(officialMatches.map((m) => [m.id, m]));
          this.matchOrder = officialMatches.map((m) => m.id);
          this.lastSyncEpoch = Date.now();
          this.lastSyncIso = formatHktIso();
          this.syncCount += 1;
          this.resilience.recordSuccess();
          const ov = this.getOverviewPayload();
          this.broadcastSse({ type: 'sync', updatedAt: this.lastSyncIso, syncCount: this.syncCount, counts: ov.counts });
          return ov;
        }
      } catch (_err) {
        // Gracefully fall back to Track B tiered cache engine
        this.activeProvider = 'tiered_cache';
      }
    }

    this.activeProvider = 'tiered_cache';
    const [rawMatches, { sbMap, cornerMap }, xmlMaps] = await Promise.all([
      this.fetchRawMatches(),
      this.fetchSbOddsAndCorners(),
      this.fetchBatchGoalXmls(),
    ]);
    this.rawScannedCount = rawMatches.length;

    // Filter candidate matches that have ANY betting market hint or batch feed presence
    const now = Date.now();
    const candidateMatches = [];
    for (const m of rawMatches) {
      // Reuse frozen immutable finished match from disk cache without hitting upstream odds APIs again
      if (m.status.group === 'finished' && this.resilience.isSettledCached(m.id)) {
        candidateMatches.push(m);
        continue;
      }
      let xmlHit = false;
      for (const mp of xmlMaps.values()) {
        if (mp.has(m.id)) {
          xmlHit = true;
          break;
        }
      }
      const hasHint =
        sbMap.has(m.id) ||
        xmlHit ||
        cornerMap.has(m.id) ||
        m.bfAhHint !== null ||
        m.bfOuHint !== null;
      if (hasHint) {
        candidateMatches.push(m);
      }
    }

    // Tiered 1x2d scan: skip already-settled matches completely; use smart TTL for live vs upcoming
    const need1x2Ids = candidateMatches
      .filter((m) => !(m.status.group === 'finished' && this.resilience.isSettledCached(m.id)))
      .filter((m) => {
        const c = this.eu1x2Cache.get(m.id);
        const ttl = Math.max(120000, this.resilience.getTieredTtlMs(m));
        return !c || forceDeepRefresh || now - c.ts > ttl;
      })
      .map((m) => m.id);
    if (need1x2Ids.length) {
      await mapLimit(need1x2Ids, 10, (id) => this.scanOne1x2Header(id));
    }

    // Smart Tiered 13-bookmaker hydration: skip frozen settled matches; poll live (25s), pre-kickoff (60s), early (180s)
    const priorityForH13 = [...candidateMatches]
      .filter((m) => !(m.status.group === 'finished' && this.resilience.isSettledCached(m.id)))
      .sort((a, b) => {
        const aHk = this.eu1x2Cache.get(a.id)?.isHkjc ? 0 : 1;
        const bHk = this.eu1x2Cache.get(b.id)?.isHkjc ? 0 : 1;
        if (aHk !== bHk) return aHk - bHk;
        const rankGrp = (g) => (g === 'live' ? 0 : g === 'upcoming' ? 1 : 2);
        return rankGrp(a.status.group) - rankGrp(b.status.group);
      })
      .slice(0, 65)
      .filter((m) => {
        const c = this.handicap13Cache.get(m.id);
        const ttl = this.resilience.getTieredTtlMs(m);
        return !c || forceDeepRefresh || now - c.ts > ttl;
      })
      .map((m) => m.id);

    if (priorityForH13.length) {
      await mapLimit(priorityForH13, 8, (id) => this.fetchHandicap13ForMatch(id));
    }

    const enriched = [];
    const flashes = [];
    const timeLabel = formatHktIso().slice(11, 19);

    for (const m of candidateMatches) {
      if (m.status.group === 'finished' && this.resilience.isSettledCached(m.id)) {
        const frozen = this.resilience.getSettled(m.id);
        if (frozen) {
          enriched.push(frozen);
          continue;
        }
      }
      const sb = sbMap.get(m.id) || null;
      const bookmakers13 = this.buildBookmakers13Matrix(m.id, sb, xmlMaps);
      const activeBooks = bookmakers13.filter((b) => b.hasData);

      // Strict "有開盤" requirement: must have at least 1 real opened market across bookmakers or sbOdds
      if (!activeBooks.length && !sb) continue;

      const euInfo = this.eu1x2Cache.get(m.id);
      const h13Info = this.handicap13Cache.get(m.id);
      const hkjcRow = bookmakers13.find((b) => b.key === 'hkjc');
      const isHkjc = Boolean(
        (euInfo && euInfo.isHkjc) ||
          (h13Info && h13Info.hasHkjc48) ||
          (hkjcRow && hkjcRow.hasData)
      );

      // Primary headline odds object (prefer Crown -> Bet365 -> HKJC -> first active bookmaker)
      const refBook =
        bookmakers13.find((b) => b.key === 'crown' && b.ah) ||
        bookmakers13.find((b) => b.key === 'bet365' && b.ah) ||
        bookmakers13.find((b) => b.ah) ||
        null;
      const refOuBook =
        bookmakers13.find((b) => b.key === 'crown' && b.ou) ||
        bookmakers13.find((b) => b.key === 'bet365' && b.ou) ||
        bookmakers13.find((b) => b.ou) ||
        null;
      const refEuBook =
        (hkjcRow && hkjcRow.eu ? hkjcRow : null) ||
        bookmakers13.find((b) => b.key === 'bet365' && b.eu) ||
        bookmakers13.find((b) => b.eu) ||
        null;

      const odds = {
        ah: sb
          ? {
              ...sb.ah,
              openLineHk: formatHandicapHk(sb.ah.openLine),
              liveLineHk: formatHandicapHk(sb.ah.liveLine),
              runLineHk: formatHandicapHk(sb.ah.runLine),
            }
          : {
              openHome: refBook?.ah?.openHome ?? null,
              openLine: refBook?.ah?.openLine ?? m.bfAhHint,
              openAway: refBook?.ah?.openAway ?? null,
              liveHome: refBook?.ah?.liveHome ?? null,
              liveLine: refBook?.ah?.liveLine ?? m.bfAhHint,
              liveAway: refBook?.ah?.liveAway ?? null,
              runHome: null,
              runLine: null,
              runAway: null,
              openLineHk: formatHandicapHk(refBook?.ah?.openLine ?? m.bfAhHint),
              liveLineHk: formatHandicapHk(refBook?.ah?.liveLine ?? m.bfAhHint),
              runLineHk: '未開滾球',
            },
        ou: sb
          ? {
              ...sb.ou,
              openLineHk: formatOuHk(sb.ou.openLine),
              liveLineHk: formatOuHk(sb.ou.liveLine),
              runLineHk: formatOuHk(sb.ou.runLine),
            }
          : {
              openOver: refOuBook?.ou?.openOver ?? null,
              openLine: refOuBook?.ou?.openLine ?? m.bfOuHint,
              openUnder: refOuBook?.ou?.openUnder ?? null,
              liveOver: refOuBook?.ou?.liveOver ?? null,
              liveLine: refOuBook?.ou?.liveLine ?? m.bfOuHint,
              liveUnder: refOuBook?.ou?.liveUnder ?? null,
              runOver: null,
              runLine: null,
              runUnder: null,
              openLineHk: formatOuHk(refOuBook?.ou?.openLine ?? m.bfOuHint),
              liveLineHk: formatOuHk(refOuBook?.ou?.liveLine ?? m.bfOuHint),
              runLineHk: '未開滾球',
            },
        eu: sb && sb.eu && sb.eu.live
          ? sb.eu
          : {
              open: refEuBook?.eu?.open ?? null,
              live: refEuBook?.eu?.live ?? null,
              run: null,
            },
        htOu: (() => {
          const refHt =
            bookmakers13.find((b) => b.key === 'crown' && b.htOu) ||
            bookmakers13.find((b) => b.key === 'macauslot' && b.htOu) ||
            bookmakers13.find((b) => b.htOu) ||
            null;
          if (refHt && refHt.htOu) return refHt.htOu;
          if (sb && sb.htOu && sb.htOu.liveLine !== null) {
            return {
              openOver: sb.htOu.liveOver,
              openLine: sb.htOu.openLine ?? sb.htOu.liveLine,
              openUnder: sb.htOu.liveUnder,
              liveOver: sb.htOu.liveOver,
              liveLine: sb.htOu.liveLine,
              liveUnder: sb.htOu.liveUnder,
              openLineHk: formatOuHk(sb.htOu.openLine ?? sb.htOu.liveLine),
              liveLineHk: formatOuHk(sb.htOu.liveLine),
            };
          }
          return null;
        })(),
        corners: cornerMap.get(m.id) || null,
      };

      // Water-level flash detection
      const curAhW =
        m.status.group === 'live' && odds.ah.runHome !== null ? odds.ah.runHome : odds.ah.liveHome;
      const curOuW =
        m.status.group === 'live' && odds.ou.runOver !== null ? odds.ou.runOver : odds.ou.liveOver;
      const prev = this.prevWaterState.get(m.id);
      if (prev && curAhW !== null && prev.ahW !== null && Math.abs(curAhW - prev.ahW) >= 0.01) {
        flashes.push({
          matchId: m.id,
          time: timeLabel,
          league: m.leagueHk,
          match: `${m.homeHk} vs ${m.awayHk}`,
          market: m.status.group === 'live' ? '滾球主水' : '亞盤主水',
          oldVal: prev.ahW,
          newVal: curAhW,
          dir: curAhW < prev.ahW ? 'down' : 'up',
        });
      }
      if (prev && curOuW !== null && prev.ouW !== null && Math.abs(curOuW - prev.ouW) >= 0.01) {
        flashes.push({
          matchId: m.id,
          time: timeLabel,
          league: m.leagueHk,
          match: `${m.homeHk} vs ${m.awayHk}`,
          market: m.status.group === 'live' ? '滾球大水' : '大球水位',
          oldVal: prev.ouW,
          newVal: curOuW,
          dir: curOuW < prev.ouW ? 'down' : 'up',
        });
      }
      this.prevWaterState.set(m.id, { ahW: curAhW, ouW: curOuW });

      const cachedDetail = this.deepDetailCache.get(m.id)?.detail || null;

      const matchObj = {
        ...m,
        isHkjc,
        isFocusLeague: FOCUS_LEAGUES.some((kw) => m.leagueHk.includes(kw)),
        activeBookmakerCount: activeBooks.length,
        hkjcOdds: hkjcRow && hkjcRow.hasData ? { ah: hkjcRow.ah, ou: hkjcRow.ou, eu: hkjcRow.eu } : null,
        odds,
        bookmakers13,
        settlement: null,
      };

      // Dual-Stage Agent Analysis (初預測 & 即時預測 + 龍帥 v3 動態學習權重)
      matchObj.agentReport = analyzeMatch(matchObj, cachedDetail, this.learner.getModelProfile());

      // Finished match results & panlu settlement (賽果與盤路結算)
      if (m.status.group === 'finished' && m.homeScore !== null && m.awayScore !== null) {
        const settleLine = odds.ah.liveLine ?? odds.ah.openLine;
        const settleOuLine = odds.ou.liveLine ?? odds.ou.openLine;
        const ahSettle = settleAsianHandicap(m.homeScore, m.awayScore, settleLine);
        const ouSettle = settleOverUnder(m.homeScore, m.awayScore, settleOuLine);
        const hadResult =
          m.homeScore > m.awayScore ? '主勝 (H)' : m.homeScore < m.awayScore ? '客勝 (A)' : '和局 (D)';

        const initSide = matchObj.agentReport.initialPrediction.pickSide;
        const instSide = matchObj.agentReport.instantPrediction.pickSide;
        matchObj.settlement = {
          hadResult,
          ahLineHk: formatHandicapHk(settleLine),
          ahOutcome: ahSettle,
          ouLineHk: formatOuHk(settleOuLine),
          ouOutcome: ouSettle,
          initialAgentHit: ahSettle ? (ahSettle.side === 'push' ? '走水' : ahSettle.side === initSide ? '命中' : '未中') : null,
          instantAgentHit: ahSettle ? (ahSettle.side === 'push' ? '走水' : ahSettle.side === instSide ? '命中' : '未中') : null,
        };
        this.resilience.freezeSettledMatch(matchObj);
      }

      enriched.push(matchObj);
    }
    this.learner.reviewBatch(enriched);
    this.learner.trackAndReviewParlays(buildDailyParlays(enriched), enriched);
    this.resilience.saveSettledStore();

    // Sort order: Live In-Play first -> Upcoming by kickoff time -> Finished Results (most recent first)
    enriched.sort((a, b) => {
      const grpRank = (g) => (g === 'live' ? 0 : g === 'upcoming' ? 1 : 2);
      const ga = grpRank(a.status.group);
      const gb = grpRank(b.status.group);
      if (ga !== gb) return ga - gb;
      if (ga === 2) {
        return (b.status.kickoffEpoch || 0) - (a.status.kickoffEpoch || 0);
      }
      return (a.status.kickoffEpoch || 0) - (b.status.kickoffEpoch || 0);
    });

    // Assign stable HKJC match codes (FBxxxx) in chronological order
    let hkIdx = 1;
    for (const m of enriched) {
      m.hkjcCode = m.isHkjc ? `FB${String(1000 + hkIdx++)}` : '';
    }

    this.matchesById = new Map(enriched.map((m) => [m.id, m]));
    this.matchOrder = enriched.map((m) => m.id);
    if (flashes.length) {
      this.recentFlashes = [...flashes, ...this.recentFlashes].slice(0, 40);
    }
    this.lastSyncEpoch = Date.now();
    this.lastSyncIso = formatHktIso();
    this.syncCount += 1;

    const overview = this.getOverviewPayload();
    this.broadcastSse({
      type: 'sync',
      updatedAt: this.lastSyncIso,
      syncCount: this.syncCount,
      counts: overview.counts,
      flashes,
    });
    return overview;
  }

  // Deep match intelligence: full 13-bookmaker refresh + H2H/Form panlu + Lineups/Injuries + Live Stats + Odds Tick Timeline
  async getMatchDeepDetail(mid) {
    const match = this.matchesById.get(String(mid));
    const cached = this.deepDetailCache.get(String(mid));
    const isLive = match?.status?.group === 'live';
    const ttl = isLive ? 25000 : 180000;

    if (cached && Date.now() - cached.ts < ttl) {
      return {
        match: this.matchesById.get(String(mid)) || cached.matchSnapshot,
        ...cached.detail,
      };
    }

    const homeHk = match?.homeHk || '主隊';
    const awayHk = match?.awayHk || '客隊';

    const [h13Res, euRes, panluRes, liveHtmlRes, timelineRes] = await Promise.allSettled([
      this.fetchHandicap13ForMatch(String(mid)),
      this.scanOne1x2Header(String(mid)),
      this.fetchPanluIntel(String(mid), homeHk, awayHk),
      this.fetchDetailPageIntel(String(mid)),
      this.fetchOddsTickTimeline(String(mid), 3),
    ]);

    const detail = {
      fetchedAt: formatHktIso(),
      panlu:
        panluRes.status === 'fulfilled'
          ? panluRes.value
          : { h2h: [], homeRecent: [], awayRecent: [], homeSummary: {}, awaySummary: {} },
      lineup:
        liveHtmlRes.status === 'fulfilled'
          ? liveHtmlRes.value.lineup
          : { title: '陣容待公佈', homeRows: [], awayRows: [], homeSubs: [], awaySubs: [], homeValueWanEur: 0, awayValueWanEur: 0 },
      injuries:
        liveHtmlRes.status === 'fulfilled' ? liveHtmlRes.value.injuries : { home: [], away: [] },
      techStats:
        liveHtmlRes.status === 'fulfilled' ? liveHtmlRes.value.techStats : { rows: [] },
      liveStats:
        liveHtmlRes.status === 'fulfilled' ? liveHtmlRes.value.liveStats : null,
      teamBadges:
        liveHtmlRes.status === 'fulfilled' ? liveHtmlRes.value.teamBadges : { homeLogo: '', awayLogo: '' },
      oddsTimeline:
        timelineRes.status === 'fulfilled' ? timelineRes.value : [],
    };

    // Re-hydrate match's 13-bookmaker matrix & Dual-Stage Agent Report with fresh deep intel!
    if (match) {
      // Rebuild 13-bookmaker matrix merging freshly fetched h13 + eu1x2 with existing match data
      const prevByKey = new Map((match.bookmakers13 || []).map((b) => [b.key, b]));
      const h13 = h13Res.status === 'fulfilled' ? h13Res.value : this.handicap13Cache.get(String(mid));
      const eu = euRes.status === 'fulfilled' ? euRes.value : this.eu1x2Cache.get(String(mid));

      match.bookmakers13 = MAINSTREAM_13_BOOKMAKERS.map((bk) => {
        const old = prevByKey.get(bk.key) || {};
        const ahRaw = h13?.ahByKey?.[bk.key] || old.ah || null;
        const ouRaw = h13?.ouByKey?.[bk.key] || old.ou || null;
        const htOuRaw = h13?.htOuByKey?.[bk.key] || old.htOu || null;
        const euRaw = eu?.booksByKey?.[bk.key] || old.eu || null;

        const ah = ahRaw
          ? {
              ...ahRaw,
              openLineHk: formatHandicapHk(ahRaw.openLine),
              liveLineHk: formatHandicapHk(ahRaw.liveLine),
              homeTrend:
                ahRaw.openHome !== null && ahRaw.liveHome !== null
                  ? ahRaw.liveHome < ahRaw.openHome - 0.005
                    ? 'down'
                    : ahRaw.liveHome > ahRaw.openHome + 0.005
                    ? 'up'
                    : 'flat'
                  : 'flat',
              awayTrend:
                ahRaw.openAway !== null && ahRaw.liveAway !== null
                  ? ahRaw.liveAway < ahRaw.openAway - 0.005
                    ? 'down'
                    : ahRaw.liveAway > ahRaw.openAway + 0.005
                    ? 'up'
                    : 'flat'
                  : 'flat',
              lineTrend:
                ahRaw.openLine !== null && ahRaw.liveLine !== null
                  ? ahRaw.liveLine > ahRaw.openLine + 0.05
                    ? 'up'
                    : ahRaw.liveLine < ahRaw.openLine - 0.05
                    ? 'down'
                    : 'flat'
                  : 'flat',
            }
          : null;

        const ou = ouRaw
          ? {
              ...ouRaw,
              openLineHk: formatOuHk(ouRaw.openLine),
              liveLineHk: formatOuHk(ouRaw.liveLine),
              overTrend:
                ouRaw.openOver !== null && ouRaw.liveOver !== null
                  ? ouRaw.liveOver < ouRaw.openOver - 0.005
                    ? 'down'
                    : ouRaw.liveOver > ouRaw.openOver + 0.005
                    ? 'up'
                    : 'flat'
                  : 'flat',
            }
          : null;

        const htOu = htOuRaw
          ? {
              ...htOuRaw,
              openLineHk: formatOuHk(htOuRaw.openLine),
              liveLineHk: formatOuHk(htOuRaw.liveLine),
              overTrend:
                htOuRaw.openOver !== null && htOuRaw.liveOver !== null
                  ? htOuRaw.liveOver < htOuRaw.openOver - 0.005
                    ? 'down'
                    : htOuRaw.liveOver > htOuRaw.openOver + 0.005
                    ? 'up'
                    : 'flat'
                  : 'flat',
            }
          : null;

        return {
          key: bk.key,
          rank: bk.rank,
          nameHk: bk.nameHk,
          nameEn: bk.nameEn,
          badge: bk.badge,
          tier: bk.tier,
          roleDesc: bk.roleDesc,
          weight: bk.weight,
          hasData: Boolean(ah || ou || euRaw || htOu),
          ah,
          ou,
          eu: euRaw,
          htOu,
        };
      });

      match.activeBookmakerCount = match.bookmakers13.filter((b) => b.hasData).length;
      if (detail.liveStats) match.liveStats = detail.liveStats;
      const hkRow = match.bookmakers13.find((b) => b.key === 'hkjc');
      if (hkRow && hkRow.hasData) {
        match.isHkjc = true;
        match.hkjcOdds = { ah: hkRow.ah, ou: hkRow.ou, eu: hkRow.eu };
        if (!match.hkjcCode) match.hkjcCode = `FB${1000 + (parseInt(String(mid).slice(-3), 10) || 88)}`;
      }
      match.agentReport = analyzeMatch(match, detail, this.learner.getModelProfile());
      if (match.settlement && match.settlement.ahOutcome) {
        const ahS = match.settlement.ahOutcome;
        const initSide = match.agentReport.initialPrediction.pickSide;
        const instSide = match.agentReport.instantPrediction.pickSide;
        match.settlement.initialAgentHit = ahS.side === 'push' ? '走水' : ahS.side === initSide ? '命中' : '未中';
        match.settlement.instantAgentHit = ahS.side === 'push' ? '走水' : ahS.side === instSide ? '命中' : '未中';
      }
    }

    this.deepDetailCache.set(String(mid), {
      ts: Date.now(),
      matchSnapshot: match || null,
      detail,
    });

    return { match, ...detail };
  }

  async fetchPanluIntel(mid, homeHk, awayHk) {
    const out = { h2h: [], homeRecent: [], awayRecent: [], homeSummary: {}, awaySummary: {} };
    const txt = await fetchText(`https://bf.titan007.com/panlu/${mid}cn.htm`, {
      timeoutMs: 6500,
      encoding: 'gb18030',
    });

    const idMatch = txt.match(/var\s+hometeamid\s*=\s*(\d+)\s*,\s*guestteamid\s*=\s*(\d+)/);
    const hTid = idMatch ? parseInt(idMatch[1], 10) : -1;
    const gTid = idMatch ? parseInt(idMatch[2], 10) : -2;

    const rows = [];
    const rowRe = /a\[\d+\]\s*=\s*\[(.*?)\];/g;
    let m;
    while ((m = rowRe.exec(txt)) !== null) {
      const tokens = m[1]
        .split(/,(?=(?:[^']*'[^']*')*[^']*$)/)
        .map((t) => t.trim().replace(/^['"]|['"]$/g, ''));
      if (tokens.length < 13) continue;
      const rHtid = safeInt(tokens[6], 0);
      const rGtid = safeInt(tokens[7], 0);
      const hs = safeInt(tokens[8], 0);
      const gs = safeInt(tokens[9], 0);
      const hhs = safeInt(tokens[10], 0);
      const ghs = safeInt(tokens[11], 0);
      const line = safeFloat(tokens[12]);
      const ouRef = tokens.length > 15 ? safeFloat(tokens[15]) : null;

      const rHome = rHtid === hTid ? homeHk : rHtid === gTid ? awayHk : this.toHk(tokens[4]);
      const rAway = rGtid === hTid ? homeHk : rGtid === gTid ? awayHk : this.toHk(tokens[5]);

      rows.push({
        matchId: tokens[0],
        league: this.toHk(tokens[1]),
        date: tokens[3],
        home: rHome,
        away: rAway,
        homeTid: rHtid,
        awayTid: rGtid,
        score: `${hs}-${gs}`,
        htScore: `${hhs}-${ghs}`,
        hs,
        gs,
        line,
        lineHk: line !== null ? formatHandicapHk(line) : '—',
        totalGoals: hs + gs,
        ouRef,
      });
    }

    const summarize = (teamId, subset) => {
      const enriched = [];
      let wins = 0;
      let draws = 0;
      let losses = 0;
      let coverW = 0;
      let coverL = 0;
      let overCnt = 0;
      let htOver05Cnt = 0;
      let htOver15Cnt = 0;
      let htGoalsSum = 0;
      let gf = 0;
      let ga = 0;

      for (const r of subset.slice(0, 10)) {
        const isHome = r.homeTid === teamId;
        const myG = isHome ? r.hs : r.gs;
        const opG = isHome ? r.gs : r.hs;
        gf += myG;
        ga += opG;
        const htParts = String(r.htScore || '').split('-').map((x) => parseInt(x, 10));
        const htTot = htParts.length === 2 && Number.isFinite(htParts[0]) && Number.isFinite(htParts[1]) ? htParts[0] + htParts[1] : 0;
        htGoalsSum += htTot;
        if (htTot >= 1) htOver05Cnt++;
        if (htTot >= 2) htOver15Cnt++;
        let wdl = '和';
        if (myG > opG) {
          wdl = '勝';
          wins++;
        } else if (myG < opG) {
          wdl = '負';
          losses++;
        } else {
          draws++;
        }

        let panRes = '—';
        if (r.line !== null) {
          let net = r.hs - r.gs - r.line;
          if (!isHome) net = -net;
          if (net > 0.05) {
            panRes = '贏';
            coverW++;
          } else if (Math.abs(net) <= 0.05) {
            panRes = '走';
          } else {
            panRes = '輸';
            coverL++;
          }
        }

        const refOu = r.ouRef && r.ouRef >= 1.5 ? r.ouRef : 2.5;
        const isOver = r.totalGoals > refOu;
        if (isOver) overCnt++;
        const ouRes = isOver ? '大' : Math.abs(r.totalGoals - refOu) < 1e-4 ? '走' : '細';

        enriched.push({ ...r, wdl, panRes, ouRes, htTotalGoals: htTot });
      }

      const cnt = enriched.length;
      const panTot = coverW + coverL;
      return [
        enriched,
        {
          count: cnt,
          wins,
          draws,
          losses,
          winRate: cnt ? Math.round((wins * 100) / cnt) : 0,
          coverRate: panTot ? Math.round((coverW * 100) / panTot) : 50,
          overRate: cnt ? Math.round((overCnt * 100) / cnt) : 50,
          htOver05Rate: cnt ? Math.round((htOver05Cnt * 100) / cnt) : 65,
          htOver15Rate: cnt ? Math.round((htOver15Cnt * 100) / cnt) : 32,
          avgHtGoals: cnt ? Math.round((htGoalsSum / cnt) * 100) / 100 : 1.05,
          avgGf: cnt ? Math.round((gf / cnt) * 100) / 100 : 0,
          avgGa: cnt ? Math.round((ga / cnt) * 100) / 100 : 0,
        },
      ];
    };

    const h2hRaw = rows.filter(
      (r) =>
        (r.homeTid === hTid && r.awayTid === gTid) || (r.homeTid === gTid && r.awayTid === hTid)
    );
    let homeRaw = rows.filter((r) => (r.homeTid === hTid || r.awayTid === hTid) && !h2hRaw.includes(r));
    let awayRaw = rows.filter((r) => (r.homeTid === gTid || r.awayTid === gTid) && !h2hRaw.includes(r));
    if (homeRaw.length < 8) homeRaw = rows.filter((r) => r.homeTid === hTid || r.awayTid === hTid);
    if (awayRaw.length < 8) awayRaw = rows.filter((r) => r.homeTid === gTid || r.awayTid === gTid);

    const [h2hList] = summarize(hTid, h2hRaw);
    const [homeRecent, homeSummary] = summarize(hTid, homeRaw);
    const [awayRecent, awaySummary] = summarize(gTid, awayRaw);

    out.h2h = h2hList;
    out.homeRecent = homeRecent;
    out.awayRecent = awayRecent;
    out.homeSummary = homeSummary;
    out.awaySummary = awaySummary;
    return out;
  }

  async fetchDetailPageIntel(mid) {
    const lineup = {
      title: '預計首發陣容',
      homeFormation: '',
      awayFormation: '',
      homeCoach: '',
      awayCoach: '',
      homeRows: [],
      awayRows: [],
      homeSubs: [],
      awaySubs: [],
      homeValueWanEur: 0,
      awayValueWanEur: 0,
    };
    const injuries = { home: [], away: [] };
    const techStats = { rows: [] };
    let liveStats = null;
    const teamBadges = { homeLogo: '', awayLogo: '' };

    const txt = await fetchText(`https://live.titan007.com/detail/${mid}cn.htm`, {
      timeoutMs: 6500,
    });

    const hFlg = txt.match(/var\s+homeTeamFlg\s*=\s*'([^']+)'/);
    const gFlg = txt.match(/var\s+guestTeamFlg\s*=\s*'([^']+)'/);
    if (hFlg && hFlg[1]) teamBadges.homeLogo = hFlg[1].startsWith('//') ? `https:${hFlg[1]}` : hFlg[1];
    if (gFlg && gFlg[1]) teamBadges.awayLogo = gFlg[1].startsWith('//') ? `https:${gFlg[1]}` : gFlg[1];

    // Live match technical statistics (shots, SOT, dangerous attacks, possession, live xG)
    const techVar = txt.match(/var\s+techStatisticData\s*=\s*"(\[\[.*?\]\])";/);
    if (techVar && techVar[1]) {
      try {
        const jsonReady = techVar[1].replace(/'/g, '"');
        const arr = JSON.parse(jsonReady);
        const fullMatch = Array.isArray(arr[0]) ? arr[0].slice(1) : [];
        const statLabelMap = {
          0: ['corners', '角球'],
          2: ['yellowCards', '黃牌'],
          3: ['redCards', '紅牌'],
          4: ['shots', '射門'],
          5: ['shotsOnTarget', '射中目標'],
          6: ['attacks', '進攻'],
          7: ['dangerousAttacks', '危險進攻'],
          11: ['possession', '控球率'],
          14: ['passAccuracy', '傳球成功率'],
          47: ['xg', '實時期望入球 (xG)'],
        };
        const items = [];
        const parsedObj = {};
        for (const row of fullMatch) {
          if (!Array.isArray(row) || row.length < 5) continue;
          const meta = statLabelMap[row[0]];
          if (!meta) continue;
          items.push({
            code: row[0],
            key: meta[0],
            label: meta[1],
            homeVal: String(row[1]),
            awayVal: String(row[2]),
            homePct: safeInt(row[3], 50),
            awayPct: safeInt(row[4], 50),
          });
          parsedObj[meta[0]] = [row[1], row[2]];
        }
        if (items.length) {
          liveStats = {
            items,
            homeShotsOnTarget: safeInt(parsedObj.shotsOnTarget?.[0], 0),
            awayShotsOnTarget: safeInt(parsedObj.shotsOnTarget?.[1], 0),
            homeDangerousAttacks: safeInt(parsedObj.dangerousAttacks?.[0], 0),
            awayDangerousAttacks: safeInt(parsedObj.dangerousAttacks?.[1], 0),
            homePossession: parsedObj.possession?.[0] || '',
            awayPossession: parsedObj.possession?.[1] || '',
            homeXg: safeFloat(parsedObj.xg?.[0]),
            awayXg: safeFloat(parsedObj.xg?.[1]),
          };
        }
      } catch (_e) {
        // ignore live tech parse error
      }
    }

    if (txt.includes('首发阵容')) lineup.title = '官方首發陣容';
    const mHn = txt.match(/<div class="homeN">([\s\S]*?)<\/div>/);
    if (mHn) {
      const fm = mHn[1].replace(/<[^>]+>/g, ' ').match(/(\d(?:-\d){2,4})/);
      if (fm) lineup.homeFormation = fm[1];
      const cm = mHn[1].match(/主教练[:：]\s*([^)）<]+)/);
      if (cm) lineup.homeCoach = this.toHk(cm[1]);
    }
    const mGn = txt.match(/<div class="guestN">([\s\S]*?)<\/div>/);
    if (mGn) {
      const fm = mGn[1].replace(/<[^>]+>/g, ' ').match(/(\d(?:-\d){2,4})/);
      if (fm) lineup.awayFormation = fm[1];
      const cm = mGn[1].match(/主教练[:：]\s*([^)）<]+)/);
      if (cm) lineup.awayCoach = this.toHk(cm[1]);
    }

    const parsePitch = (sideHtml) => {
      const rows = [];
      let totalVal = 0;
      const boxes = sideHtml.split(/<div class=['"]playBox['"][^>]*>/).slice(1);
      for (const box of boxes) {
        const players = [];
        const chunks = box.split(/<div class=['"]play['"]/).slice(1);
        for (const pc of chunks) {
          const numM = pc.match(/<em class="num">\s*(\d+)\s*<\/em>/);
          const nameM = pc.match(/<div class=['"]name['"]>\s*<a[^>]*>([^<]+)<\/a>/);
          if (!nameM) continue;
          const valM = pc.match(/身价：(\d+)/);
          const valNum = valM ? parseInt(valM[1], 10) : 0;
          totalVal += valNum;
          players.push({
            number: numM ? numM[1] : '',
            name: this.toHk(nameM[1]),
            valueWanEur: valNum,
            isCaptain: pc.includes('class="captain"') || pc.includes("class='captain'"),
          });
        }
        if (players.length) rows.push(players);
      }
      return [rows, totalVal];
    };

    const mb2Idx = txt.indexOf('id="matchBox2"');
    if (mb2Idx !== -1) {
      const subIdx = txt.indexOf('<div class="backupPlay', mb2Idx);
      const endPitch = subIdx !== -1 ? subIdx : txt.indexOf('id="icons"', mb2Idx);
      const mb2 = txt.slice(mb2Idx, endPitch !== -1 ? endPitch : mb2Idx + 20000);
      const hStart = mb2.indexOf('<div class="home">');
      const gSplit = mb2.indexOf('<div class="guest">');
      if (hStart !== -1 && gSplit !== -1) {
        const [hRows, hVal] = parsePitch(mb2.slice(hStart, gSplit));
        const [aRows, aVal] = parsePitch(mb2.slice(gSplit));
        lineup.homeRows = hRows;
        lineup.awayRows = aRows;
        lineup.homeValueWanEur = hVal;
        lineup.awayValueWanEur = aVal;
      }
    }

    const parseBackup = (chunk) => {
      const items = [];
      const re =
        /<div class=['"]name['"]>\s*<i>(\d*)<\/i>\s*<a[^>]*>([^<]+)<\/a>\s*<\/div>(?:\s*<div class=['"]eventicon['"]>([^<]*)<\/div>)?/g;
      let pm;
      while ((pm = re.exec(chunk)) !== null) {
        items.push({
          number: pm[1].trim(),
          name: this.toHk(pm[2]),
          reason: this.toHk(pm[3] || ''),
        });
      }
      return items;
    };

    const iconsIdx = txt.indexOf('id="icons"');
    const bpRegion = txt.slice(mb2Idx !== -1 ? mb2Idx : 0, iconsIdx !== -1 ? iconsIdx : txt.length);
    for (const bpChunk of bpRegion.split('<div class="backupPlay').slice(1)) {
      const buPos = bpChunk.indexOf('<div class="bu_txt">');
      const gPos = bpChunk.indexOf('<div class="guest">', buPos !== -1 ? buPos : 0);
      if (buPos === -1 || gPos === -1) continue;
      const headAndHome = bpChunk.slice(0, buPos);
      const centerTxt = bpChunk.slice(buPos, gPos);
      const guestPart = bpChunk.slice(gPos);
      if (headAndHome.slice(0, 80).includes('hurtPlay') || centerTxt.includes('伤停')) {
        injuries.home = parseBackup(headAndHome);
        injuries.away = parseBackup(guestPart);
      } else if (centerTxt.includes('替补')) {
        lineup.homeSubs = parseBackup(headAndHome);
        lineup.awaySubs = parseBackup(guestPart);
      }
    }

    const mTech = txt.match(/<table id="techCountAll"[^>]*>([\s\S]*?)<\/table>/);
    if (mTech) {
      const trRe = /<tr>([\s\S]*?)<\/tr>/g;
      let tr;
      while ((tr = trRe.exec(mTech[1])) !== null) {
        const tds = (tr[1].match(/<td[^>]*>[\s\S]*?<\/td>/g) || []).map((td) =>
          td.replace(/<[^>]+>/g, '').trim()
        );
        if (tds.length === 5) {
          const label = this.toHk(tds[2]);
          const h3 = safeFloat(tds[0]);
          const h10 = safeFloat(tds[1]);
          const a3 = safeFloat(tds[3]);
          const a10 = safeFloat(tds[4]);
          if (label && (h10 !== null || a10 !== null)) {
            techStats.rows.push({ label, home3: h3, home10: h10, away3: a3, away10: a10 });
          }
        }
      }
    }

    return { lineup, injuries, techStats, liveStats, teamBadges };
  }

  async fetchOddsTickTimeline(mid, companyId = 3) {
    try {
      const raw = await fetchText(
        `https://m.titan007.com/HandicapDataInterface.ashx?scheid=${mid}&type=3&oddskind=0&companyid=${companyId}&isHalf=0`,
        { headers: MOBILE_HEADERS, timeoutMs: 5000 }
      );
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      const clean = [];
      for (const item of arr.slice(0, 36)) {
        if (item.IsClosed === '封') continue;
        const h = safeFloat(item.HomeOdds);
        const p = safeFloat(item.PanKou);
        const a = safeFloat(item.AwayOdds);
        if (h === null || a === null || (h === 0 && a === 0)) continue;
        const mt = String(item.ModifyTime || '');
        const timeStr =
          mt.length >= 12 ? `${mt.slice(4, 6)}-${mt.slice(6, 8)} ${mt.slice(8, 10)}:${mt.slice(10, 12)}` : mt;
        clean.push({
          minute: item.HappenTime ? `${item.HappenTime}'` : '賽前',
          stage: item.HappenTime ? '滾球' : '早/即盤',
          score: item.Score === '早' ? '賽前' : item.Score || '',
          homeWater: h,
          line: p,
          lineHk: formatHandicapHk(p),
          awayWater: a,
          time: timeStr,
        });
      }
      return clean;
    } catch (_e) {
      return [];
    }
  }

  getOverviewPayload() {
    const matches = this.matchOrder.map((id) => this.matchesById.get(id)).filter(Boolean);
    const hkjcMatches = matches.filter((m) => m.isHkjc);
    const liveMatches = matches.filter((m) => m.status.group === 'live');
    const upcomingMatches = matches.filter((m) => m.status.group === 'upcoming');
    const finishedMatches = matches.filter((m) => m.status.group === 'finished');
    const agentEliteMatches = matches.filter(
      (m) =>
        m.status.group !== 'finished' &&
        (m.agentReport?.instantPrediction?.tier === 'S' ||
          m.agentReport?.instantPrediction?.tier === 'A' ||
          m.agentReport?.instantPrediction?.confidence >= 78)
    );
    const htOverHotMatches = matches.filter(
      (m) =>
        m.status.group !== 'finished' &&
        m.agentReport?.halfTimeAnalysis?.isStrongHtOver
    );
    const reverseTrapMatches = matches.filter(
      (m) =>
        m.status.group !== 'finished' &&
        m.agentReport?.traderSurveillance?.hasReverseTrap
    );
    const dailyParlays = buildDailyParlays(matches);

    const leagueCounts = new Map();
    for (const m of matches) {
      const prev = leagueCounts.get(m.leagueHk) || {
        name: m.leagueHk,
        color: m.leagueColor,
        total: 0,
        hkjc: 0,
        live: 0,
      };
      prev.total += 1;
      if (m.isHkjc) prev.hkjc += 1;
      if (m.status.group === 'live') prev.live += 1;
      leagueCounts.set(m.leagueHk, prev);
    }

    const leagues = [...leagueCounts.values()].sort((a, b) => b.hkjc - a.hkjc || b.total - a.total);

    return {
      updatedAt: this.lastSyncIso || formatHktIso(),
      syncCount: this.syncCount,
      engineHealth: this.resilience.getHealthStatus(this.activeProvider),
      dragonLearning: this.learner.getModelProfile(),
      bookmakersMeta: MAINSTREAM_13_BOOKMAKERS.map((b) => ({
        key: b.key,
        rank: b.rank,
        nameHk: b.nameHk,
        nameEn: b.nameEn,
        badge: b.badge,
        roleDesc: b.roleDesc,
      })),
      counts: {
        rawScanned: this.rawScannedCount,
        openMarketTotal: matches.length,
        hkjcTotal: hkjcMatches.length,
        liveTotal: liveMatches.length,
        upcomingTotal: upcomingMatches.length,
        finishedTotal: finishedMatches.length,
        eliteTotal: agentEliteMatches.length,
        htOverTotal: htOverHotMatches.length,
        reverseTrapTotal: reverseTrapMatches.length,
      },
      dailyParlays,
      leagues,
      recentFlashes: this.recentFlashes,
      matches,
    };
  }

  addSseSubscriber(res) {
    this.subscribers.add(res);
    res.on('close', () => {
      this.subscribers.delete(res);
    });
  }

  broadcastSse(payload) {
    const msg = `data: ${JSON.stringify(payload)}\n\n`;
    for (const res of this.subscribers) {
      try {
        res.write(msg);
      } catch (_e) {
        this.subscribers.delete(res);
      }
    }
  }
}

module.exports = {
  FootballCollector,
  formatHktIso,
};
