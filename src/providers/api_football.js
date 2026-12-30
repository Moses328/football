'use strict';

const {
  MAINSTREAM_13_BOOKMAKERS,
  formatHandicapHk,
  formatOuHk,
  safeFloat,
  safeInt,
} = require('../bookmakers');
const { analyzeMatch } = require('../agent');

/**
 * Official API-Football v3 Provider (api-sports.io)
 * Zero anti-bot / blocking risk. Automatically activates when `API_FOOTBALL_KEY` is configured.
 * Maps official fixtures & multi-bookmaker odds into Football Pro's unified 13-bookmaker schema.
 */
class ApiFootballProvider {
  constructor({ apiKey = process.env.API_FOOTBALL_KEY || '', host = 'v3.football.api-sports.io' } = {}) {
    this.apiKey = String(apiKey || '').trim();
    this.host = String(host || 'v3.football.api-sports.io').trim();
  }

  isConfigured() {
    return Boolean(this.apiKey);
  }

  async _get(endpoint) {
    if (!this.apiKey) throw new Error('API_FOOTBALL_KEY is not configured');
    const url = `https://${this.host}${endpoint}`;
    const res = await fetch(url, {
      headers: {
        'x-apisports-key': this.apiKey,
        Accept: 'application/json',
      },
    });
    if (!res.ok) {
      throw new Error(`API-Football HTTP ${res.status}`);
    }
    return res.json();
  }

  static mapStatus(shortCode, elapsed) {
    const liveCodes = new Set(['1H', 'HT', '2H', 'ET', 'BT', 'P', 'LIVE']);
    const finCodes = new Set(['FT', 'AET', 'PEN']);
    if (liveCodes.has(shortCode)) {
      const labelMap = { '1H': '上半場', HT: '中場', '2H': '下半場', ET: '加時', P: '十二碼' };
      return {
        code: shortCode === '1H' ? 1 : shortCode === 'HT' ? 2 : 3,
        group: 'live',
        label: labelMap[shortCode] || '進行中',
        minute: shortCode === 'HT' ? 'HT' : elapsed ? String(elapsed) : '',
      };
    }
    if (finCodes.has(shortCode)) {
      return { code: -1, group: 'finished', label: '完場', minute: '' };
    }
    return { code: 0, group: 'upcoming', label: '未開賽', minute: '' };
  }

  async fetchTodayOpenMatches() {
    const hkNow = new Date(Date.now() + 8 * 3600 * 1000);
    const ymd = `${hkNow.getUTCFullYear()}-${String(hkNow.getUTCMonth() + 1).padStart(2, '0')}-${String(hkNow.getUTCDate()).padStart(2, '0')}`;

    const [fixJson, oddsJson] = await Promise.all([
      this._get(`/fixtures?date=${ymd}&timezone=Asia/Hong_Kong`),
      this._get(`/odds?date=${ymd}&timezone=Asia/Hong_Kong&page=1`),
    ]);

    const oddsByFixId = new Map();
    for (const row of oddsJson.response || []) {
      const fid = String(row.fixture?.id || '');
      if (fid) oddsByFixId.set(fid, row.bookmakers || []);
    }

    const matches = [];
    for (const f of fixJson.response || []) {
      const fid = String(f.fixture?.id || '');
      const rawBooks = oddsByFixId.get(fid);
      if (!fid || !rawBooks || !rawBooks.length) continue;

      const st = ApiFootballProvider.mapStatus(f.fixture?.status?.short, f.fixture?.status?.elapsed);
      const dt = new Date(f.fixture?.date || Date.now());
      const hk = new Date(dt.getTime() + 8 * 3600 * 1000);
      const dateMd = `${String(hk.getUTCMonth() + 1).padStart(2, '0')}-${String(hk.getUTCDate()).padStart(2, '0')}`;
      const kickoff = `${String(hk.getUTCHours()).padStart(2, '0')}:${String(hk.getUTCMinutes()).padStart(2, '0')}`;

      // Map official API-Football bookmakers into canonical 13-bookmaker matrix
      const mappedByKey = new Map();
      for (const b of rawBooks) {
        const nameLower = String(b.name || '').toLowerCase();
        let key = null;
        if (nameLower.includes('bet365')) key = 'bet365';
        else if (nameLower.includes('pinnacle')) key = 'pinnacle';
        else if (nameLower.includes('sbobet')) key = 'sbobet';
        else if (nameLower.includes('william hill')) key = 'williamhill';
        else if (nameLower.includes('ladbrokes')) key = 'ladbrokes';
        else if (nameLower.includes('188bet') || nameLower.includes('crown')) key = 'crown';
        else if (nameLower.includes('10bet') || nameLower.includes('bwin')) key = 'wewbet';
        else if (nameLower.includes('12bet')) key = '12bet';
        else if (nameLower.includes('betvictor') || nameLower.includes('vcbet')) key = 'vcbet';
        if (!key) continue;

        const entry = { eu: null, ou: null, ah: null, htOu: null };
        for (const bet of b.bets || []) {
          if (bet.id === 1 && Array.isArray(bet.values)) {
            const h = safeFloat(bet.values.find((v) => v.value === 'Home')?.odd);
            const d = safeFloat(bet.values.find((v) => v.value === 'Draw')?.odd);
            const a = safeFloat(bet.values.find((v) => v.value === 'Away')?.odd);
            if (h && d && a) entry.eu = { open: [h, d, a], live: [h, d, a], returnRate: null, kelly: null };
          } else if (bet.id === 5 && Array.isArray(bet.values)) {
            const ov = bet.values.find((v) => String(v.value) === 'Over 2.5');
            const un = bet.values.find((v) => String(v.value) === 'Under 2.5');
            if (ov && un) {
              const oW = safeFloat(Number(ov.odd) - 1);
              const uW = safeFloat(Number(un.odd) - 1);
              entry.ou = {
                openOver: oW,
                openLine: 2.5,
                openUnder: uW,
                liveOver: oW,
                liveLine: 2.5,
                liveUnder: uW,
                openLineHk: formatOuHk(2.5),
                liveLineHk: formatOuHk(2.5),
                overTrend: 'flat',
              };
            }
          }
        }
        mappedByKey.set(key, entry);
      }

      const bookmakers13 = MAINSTREAM_13_BOOKMAKERS.map((bk) => {
        const hit = mappedByKey.get(bk.key) || {};
        return {
          key: bk.key,
          rank: bk.rank,
          nameHk: bk.nameHk,
          nameEn: bk.nameEn,
          badge: bk.badge,
          tier: bk.tier,
          roleDesc: bk.roleDesc,
          weight: bk.weight,
          hasData: Boolean(hit.ah || hit.ou || hit.eu || hit.htOu),
          ah: hit.ah || null,
          ou: hit.ou || null,
          eu: hit.eu || null,
          htOu: hit.htOu || null,
        };
      });

      const refEu = bookmakers13.find((b) => b.eu)?.eu || null;
      const refOu = bookmakers13.find((b) => b.ou)?.ou || null;

      const matchObj = {
        id: fid,
        leagueColor: '#0A84FF',
        leagueHk: f.league?.name || '官方聯賽',
        leagueEn: f.league?.name || '',
        homeHk: f.teams?.home?.name || '主隊',
        homeEn: f.teams?.home?.name || '',
        awayHk: f.teams?.away?.name || '客隊',
        awayEn: f.teams?.away?.name || '',
        dateMd,
        year: String(hk.getUTCFullYear()),
        kickoff,
        status: {
          ...st,
          kickoffHm: kickoff,
          kickoffIso: f.fixture?.date || '',
          kickoffEpoch: Math.floor(dt.getTime() / 1000),
        },
        homeScore: st.group === 'upcoming' ? null : safeInt(f.goals?.home, 0),
        awayScore: st.group === 'upcoming' ? null : safeInt(f.goals?.away, 0),
        htScore:
          f.score?.halftime?.home !== null && f.score?.halftime?.away !== null
            ? `${f.score.halftime.home}-${f.score.halftime.away}`
            : '',
        homeRed: 0,
        awayRed: 0,
        homeYellow: 0,
        awayYellow: 0,
        homeRank: '',
        awayRank: '',
        homeCorner: null,
        awayCorner: null,
        isHkjc: false,
        hkjcCode: '',
        isFocusLeague: true,
        activeBookmakerCount: bookmakers13.filter((b) => b.hasData).length,
        hkjcOdds: null,
        odds: {
          ah: {
            openHome: 0.9,
            openLine: 0,
            openAway: 0.9,
            liveHome: 0.9,
            liveLine: 0,
            liveAway: 0.9,
            runHome: null,
            runLine: null,
            runAway: null,
            openLineHk: formatHandicapHk(0),
            liveLineHk: formatHandicapHk(0),
            runLineHk: '未開滾球',
          },
          ou: refOu || {
            openOver: 0.9,
            openLine: 2.5,
            openUnder: 0.9,
            liveOver: 0.9,
            liveLine: 2.5,
            liveUnder: 0.9,
            runOver: null,
            runLine: null,
            runUnder: null,
            openLineHk: formatOuHk(2.5),
            liveLineHk: formatOuHk(2.5),
            runLineHk: '未開滾球',
          },
          eu: refEu || { open: null, live: null, run: null },
          htOu: null,
          corners: null,
        },
        bookmakers13,
        settlement: null,
      };
      matchObj.agentReport = analyzeMatch(matchObj, null);
      matches.push(matchObj);
    }

    return matches;
  }
}

module.exports = {
  ApiFootballProvider,
};
