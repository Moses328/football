'use strict';

const {
  MAINSTREAM_13_BOOKMAKERS,
  formatHandicapHk,
  formatOuHk,
  settleAsianHandicap,
  settleOverUnder,
  safeFloat,
  safeInt,
} = require('../bookmakers');
const { analyzeMatch } = require('../agent');
const { lookupDualLeague, lookupDualTeam, autoTranslateMatches } = require('../translations');

const HKJC_LEAGUE_IDS = new Set([
  39, 40, 41, 42, 45, 48,      // England (EPL, Championship, L1, L2, FA Cup, EFL Cup)
  140, 141, 143,               // Spain (La Liga, Segunda, Copa del Rey)
  135, 136, 137,               // Italy (Serie A, Serie B, Coppa Italia)
  78, 79, 81,                  // Germany (Bundesliga, 2. Bundesliga, DFB Pokal)
  61, 62, 66,                  // France (Ligue 1, Ligue 2, Coupe de France)
  2, 3, 848,                   // UEFA (UCL, UEL, UECL)
  88, 94, 144, 179, 203,       // Eredivisie, Primeira Liga, Belgian Pro, Scottish Prem, Super Lig
  98, 99, 292, 188, 307, 17,   // J1, J2, K1, A-League, Saudi Pro, AFC CL
  253, 71, 128, 262,           // MLS, Serie A Brazil, Liga Arg, Liga MX
  408,                         // Northern Ireland Premiership
]);

function pickBalancedPair(values, matcher) {
  const candidates = [];
  for (const v of values || []) {
    const parsed = matcher(String(v.value || ''));
    if (!parsed) continue;
    const dec = safeFloat(v.odd);
    // Real main Asian Handicap / Over-Under lines always sit around 1.50..2.65 decimal (0.50..1.65 HK water)
    if (!dec || dec < 1.50 || dec > 2.65) continue;
    candidates.push({ ...parsed, dec, hkWater: Math.round((dec - 1) * 1000) / 1000 });
  }
  const byLine = new Map();
  for (const c of candidates) {
    const key = String(c.line);
    if (!byLine.has(key)) byLine.set(key, {});
    byLine.get(key)[c.side] = c;
  }
  let best = null;
  let bestScore = Infinity;
  for (const pair of byLine.values()) {
    if (!pair.a || !pair.b) continue;
    // Prefer balanced pairs closest to 1.90 / 1.90 (0.90 / 0.90 HK water)
    const balance = Math.abs(pair.a.dec - pair.b.dec) + Math.abs((pair.a.dec + pair.b.dec) / 2 - 1.90) * 0.5;
    if (balance < bestScore) {
      bestScore = balance;
      best = pair;
    }
  }
  return best;
}

/**
 * Official API-Football v3 Provider (api-sports.io)
 * Zero anti-bot / blocking risk. Automatically activates when `API_FOOTBALL_KEY` is configured.
 * Paginates multi-page pre-match odds + live in-play odds across AH, 1X2, FT O/U, and HT O/U.
 */
class ApiFootballProvider {
  constructor({
    apiKey = process.env.API_FOOTBALL_KEY || '',
    host = process.env.API_FOOTBALL_HOST || 'v3.football.api-sports.io',
    maxOddsPages = Number(process.env.API_FOOTBALL_MAX_ODDS_PAGES) || 8,
  } = {}) {
    this.apiKey = String(apiKey || '').trim();
    this.host = String(host || 'v3.football.api-sports.io').trim();
    this.maxOddsPages = Math.max(1, Math.min(20, maxOddsPages));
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
    const json = await res.json();
    if (json && json.errors && Object.keys(json.errors).length > 0) {
      throw new Error(`API-Football API error: ${JSON.stringify(json.errors)}`);
    }
    return json;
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

  static mapBookmakerKey(rawName) {
    const n = String(rawName || '').toLowerCase();
    if (n.includes('bet365')) return 'bet365';
    if (n.includes('pinnacle')) return 'pinnacle';
    if (n.includes('sbobet')) return 'sbobet';
    if (n.includes('william hill')) return 'williamhill';
    if (n.includes('ladbrokes')) return 'ladbrokes';
    if (n.includes('188bet') || n.includes('crown') || n.includes('dafabet')) return 'crown';
    if (n.includes('macauslot') || n.includes('marathon')) return 'macauslot';
    if (n.includes('10bet') || n.includes('bwin') || n.includes('1xbet')) return 'wewbet';
    if (n.includes('12bet')) return '12bet';
    if (n.includes('betvictor') || n.includes('vcbet') || n.includes('unibet')) return 'vcbet';
    if (n.includes('betway') || n.includes('nordic')) return 'easybets';
    if (n.includes('matchbook') || n.includes('betfair')) return 'm88';
    return null;
  }

  async fetchTodayOpenMatches(learnedProfile = null) {
    const hkNow = new Date(Date.now() + 8 * 3600 * 1000);
    const ymd = `${hkNow.getUTCFullYear()}-${String(hkNow.getUTCMonth() + 1).padStart(2, '0')}-${String(hkNow.getUTCDate()).padStart(2, '0')}`;

    // Fetch all fixtures of today + page 1 of pre-match odds + live in-play odds concurrently
    const [fixJson, page1Odds, liveOddsRes] = await Promise.all([
      this._get(`/fixtures?date=${ymd}&timezone=Asia/Hong_Kong`),
      this._get(`/odds?date=${ymd}&timezone=Asia/Hong_Kong&page=1`),
      this._get('/odds/live').catch(() => ({ response: [] })),
    ]);

    const oddsByFixId = new Map();
    const ingestOddsRows = (rows) => {
      for (const row of rows || []) {
        const fid = String(row.fixture?.id || '');
        if (fid && Array.isArray(row.bookmakers) && row.bookmakers.length) {
          oddsByFixId.set(fid, row.bookmakers);
        }
      }
    };
    ingestOddsRows(page1Odds.response);

    // Fetch remaining pre-match odds pages (up to maxOddsPages) so upcoming & evening HKJC matches are included!
    const totalPages = Math.min(this.maxOddsPages, Number(page1Odds.paging?.total) || 1);
    if (totalPages > 1) {
      const pageNums = [];
      for (let p = 2; p <= totalPages; p++) pageNums.push(p);
      const extraPages = await Promise.allSettled(
        pageNums.map((p) => this._get(`/odds?date=${ymd}&timezone=Asia/Hong_Kong&page=${p}`))
      );
      for (const res of extraPages) {
        if (res.status === 'fulfilled') ingestOddsRows(res.value.response);
      }
    }

    // Index live in-play odds by fixture id
    const liveOddsByFixId = new Map();
    for (const row of liveOddsRes.response || []) {
      const fid = String(row.fixture?.id || '');
      if (fid && Array.isArray(row.odds)) {
        liveOddsByFixId.set(fid, row.odds);
      }
    }

    const matches = [];
    for (const f of fixJson.response || []) {
      const fid = String(f.fixture?.id || '');
      const rawBooks = oddsByFixId.get(fid) || [];
      const liveBets = liveOddsByFixId.get(fid) || [];
      if (!fid || (!rawBooks.length && !liveBets.length)) continue;

      const shortStatus = f.fixture?.status?.short || 'NS';
      if (['PST', 'CANC', 'ABD', 'TBD'].includes(shortStatus)) continue;

      const st = ApiFootballProvider.mapStatus(shortStatus, f.fixture?.status?.elapsed);
      const dt = new Date(f.fixture?.date || Date.now());
      const hk = new Date(dt.getTime() + 8 * 3600 * 1000);
      const dateMd = `${String(hk.getUTCMonth() + 1).padStart(2, '0')}-${String(hk.getUTCDate()).padStart(2, '0')}`;
      const kickoff = `${String(hk.getUTCHours()).padStart(2, '0')}:${String(hk.getUTCMinutes()).padStart(2, '0')}`;

      const mappedByKey = new Map();
      for (const b of rawBooks) {
        const key = ApiFootballProvider.mapBookmakerKey(b.name);
        if (!key || mappedByKey.has(key)) continue;

        const entry = { eu: null, ah: null, ou: null, htOu: null };
        for (const bet of b.bets || []) {
          if (bet.id === 1 && Array.isArray(bet.values)) {
            const h = safeFloat(bet.values.find((v) => v.value === 'Home')?.odd);
            const d = safeFloat(bet.values.find((v) => v.value === 'Draw')?.odd);
            const a = safeFloat(bet.values.find((v) => v.value === 'Away')?.odd);
            if (h && d && a) entry.eu = { open: [h, d, a], live: [h, d, a], returnRate: null, kelly: null };
          } else if (bet.id === 4 && Array.isArray(bet.values)) {
            const pair = pickBalancedPair(bet.values, (txt) => {
              const m = txt.match(/^(Home|Away)\s+([+-]?\d+(?:\.\d+)?)$/);
              if (!m) return null;
              const rawVal = Number(m[2]);
              // Convert API-Football Home -0.5 => canonical line +0.5 (Home gives 0.5)
              const line = m[1] === 'Home' ? -rawVal : rawVal;
              return { side: m[1] === 'Home' ? 'a' : 'b', line };
            });
            if (pair) {
              entry.ah = {
                openHome: pair.a.hkWater,
                openLine: pair.a.line,
                openAway: pair.b.hkWater,
                liveHome: pair.a.hkWater,
                liveLine: pair.a.line,
                liveAway: pair.b.hkWater,
                openLineHk: formatHandicapHk(pair.a.line),
                liveLineHk: formatHandicapHk(pair.a.line),
                homeTrend: 'flat',
                awayTrend: 'flat',
                lineTrend: 'flat',
              };
            }
          } else if (bet.id === 5 && Array.isArray(bet.values)) {
            const pair = pickBalancedPair(bet.values, (txt) => {
              const m = txt.match(/^(Over|Under)\s+(\d+(?:\.\d+)?)$/);
              if (!m) return null;
              return { side: m[1] === 'Over' ? 'a' : 'b', line: Number(m[2]) };
            });
            if (pair) {
              entry.ou = {
                openOver: pair.a.hkWater,
                openLine: pair.a.line,
                openUnder: pair.b.hkWater,
                liveOver: pair.a.hkWater,
                liveLine: pair.a.line,
                liveUnder: pair.b.hkWater,
                openLineHk: formatOuHk(pair.a.line),
                liveLineHk: formatOuHk(pair.a.line),
                overTrend: 'flat',
              };
            }
          } else if (bet.id === 6 && Array.isArray(bet.values)) {
            const pair = pickBalancedPair(bet.values, (txt) => {
              const m = txt.match(/^(Over|Under)\s+(\d+(?:\.\d+)?)$/);
              if (!m) return null;
              return { side: m[1] === 'Over' ? 'a' : 'b', line: Number(m[2]) };
            });
            if (pair) {
              entry.htOu = {
                openOver: pair.a.hkWater,
                openLine: pair.a.line,
                openUnder: pair.b.hkWater,
                liveOver: pair.a.hkWater,
                liveLine: pair.a.line,
                liveUnder: pair.b.hkWater,
                openLineHk: formatOuHk(pair.a.line),
                liveLineHk: formatOuHk(pair.a.line),
                overTrend: 'flat',
              };
            }
          }
        }
        mappedByKey.set(key, entry);
      }

      // Extract live rolling AH / OU from /odds/live if match is in-play
      let runAh = { runHome: null, runLine: null, runAway: null };
      let runOu = { runOver: null, runLine: null, runUnder: null };
      for (const lb of liveBets) {
        if (lb.id === 33 && Array.isArray(lb.values)) {
          const pair = pickBalancedPair(lb.values, (txt) => {
            const m = txt.match(/^(Home|Away)\s+([+-]?\d+(?:\.\d+)?)$/);
            if (!m) return null;
            const rawVal = Number(m[2]);
            return { side: m[1] === 'Home' ? 'a' : 'b', line: m[1] === 'Home' ? -rawVal : rawVal };
          });
          if (pair) runAh = { runHome: pair.a.hkWater, runLine: pair.a.line, runAway: pair.b.hkWater };
        } else if (lb.id === 36 && Array.isArray(lb.values)) {
          const pair = pickBalancedPair(lb.values, (txt) => {
            const m = txt.match(/^(Over|Under)\s+(\d+(?:\.\d+)?)$/);
            if (!m) return null;
            return { side: m[1] === 'Over' ? 'a' : 'b', line: Number(m[2]) };
          });
          if (pair) runOu = { runOver: pair.a.hkWater, runLine: pair.a.line, runUnder: pair.b.hkWater };
        }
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

      const refAh = bookmakers13.find((b) => b.ah)?.ah || null;
      const refEu = bookmakers13.find((b) => b.eu)?.eu || null;
      const refOu = bookmakers13.find((b) => b.ou)?.ou || null;
      const refHtOu = bookmakers13.find((b) => b.htOu)?.htOu || null;

      const leagueId = Number(f.league?.id) || 0;
      const isHkjc = HKJC_LEAGUE_IDS.has(leagueId);
      const homeScore = st.group === 'upcoming' ? null : safeInt(f.goals?.home, 0);
      const awayScore = st.group === 'upcoming' ? null : safeInt(f.goals?.away, 0);

      const leagueCountry = f.league?.country || '';
      const lgDual = lookupDualLeague(f.league?.name || '', leagueId, leagueCountry);
      const hDual = lookupDualTeam(f.teams?.home?.name || '');
      const aDual = lookupDualTeam(f.teams?.away?.name || '');

      const matchObj = {
        id: fid,
        leagueId,
        leagueCountry,
        leagueColor: isHkjc ? '#30D158' : '#0A84FF',
        leagueHk: isHkjc ? lgDual.hkjc : lgDual.outer,
        leagueHkjc: lgDual.hkjc,
        leagueOuter: lgDual.outer,
        leagueEn: f.league?.name || '',
        homeHk: isHkjc ? hDual.hkjc : hDual.outer,
        homeHkjc: hDual.hkjc,
        homeOuter: hDual.outer,
        homeEn: f.teams?.home?.name || '',
        awayHk: isHkjc ? aDual.hkjc : aDual.outer,
        awayHkjc: aDual.hkjc,
        awayOuter: aDual.outer,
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
        homeScore,
        awayScore,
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
        isHkjc,
        hkjcCode: '',
        isFocusLeague: isHkjc,
        activeBookmakerCount: Math.max(bookmakers13.filter((b) => b.hasData).length, liveBets.length ? 1 : 0),
        hkjcOdds: isHkjc && refEu ? { ah: refAh, ou: refOu, eu: refEu } : null,
        odds: {
          ah: {
            openHome: refAh?.openHome ?? 0.9,
            openLine: refAh?.openLine ?? 0,
            openAway: refAh?.openAway ?? 0.9,
            liveHome: refAh?.liveHome ?? 0.9,
            liveLine: refAh?.liveLine ?? 0,
            liveAway: refAh?.liveAway ?? 0.9,
            ...runAh,
            openLineHk: formatHandicapHk(refAh?.openLine ?? 0),
            liveLineHk: formatHandicapHk(refAh?.liveLine ?? 0),
            runLineHk: runAh.runLine !== null ? formatHandicapHk(runAh.runLine) : '未開滾球',
          },
          ou: {
            openOver: refOu?.openOver ?? 0.9,
            openLine: refOu?.openLine ?? 2.5,
            openUnder: refOu?.openUnder ?? 0.9,
            liveOver: refOu?.liveOver ?? 0.9,
            liveLine: refOu?.liveLine ?? 2.5,
            liveUnder: refOu?.liveUnder ?? 0.9,
            ...runOu,
            openLineHk: formatOuHk(refOu?.openLine ?? 2.5),
            liveLineHk: formatOuHk(refOu?.liveLine ?? 2.5),
            runLineHk: runOu.runLine !== null ? formatOuHk(runOu.runLine) : '未開滾球',
          },
          eu: refEu || { open: null, live: null, run: null },
          htOu: refHtOu,
          corners: null,
        },
        bookmakers13,
        settlement: null,
      };

      matches.push(matchObj);
    }

    // Auto-translate any unseen foreign team/league names before generating Dragon General reports
    await autoTranslateMatches(matches);

    for (const matchObj of matches) {
      matchObj.agentReport = analyzeMatch(matchObj, null, learnedProfile);

      if (matchObj.status.group === 'finished' && matchObj.homeScore !== null && matchObj.awayScore !== null) {
        const settleLine = matchObj.odds.ah.liveLine ?? 0;
        const settleOu = matchObj.odds.ou.liveLine ?? 2.5;
        const ahSettle = settleAsianHandicap(matchObj.homeScore, matchObj.awayScore, settleLine);
        const ouSettle = settleOverUnder(matchObj.homeScore, matchObj.awayScore, settleOu);
        const initSide = matchObj.agentReport.initialPrediction.pickSide;
        const instSide = matchObj.agentReport.instantPrediction.pickSide;
        matchObj.settlement = {
          hadResult:
            matchObj.homeScore > matchObj.awayScore
              ? '主勝 (H)'
              : matchObj.homeScore < matchObj.awayScore
              ? '客勝 (A)'
              : '和局 (D)',
          ahLineHk: formatHandicapHk(settleLine),
          ahOutcome: ahSettle,
          ouLineHk: formatOuHk(settleOu),
          ouOutcome: ouSettle,
          initialAgentHit: ahSettle ? (ahSettle.side === 'push' ? '走水' : ahSettle.side === initSide ? '命中' : '未中') : null,
          instantAgentHit: ahSettle ? (ahSettle.side === 'push' ? '走水' : ahSettle.side === instSide ? '命中' : '未中') : null,
        };
      }
    }

    // Sort: Live first -> Upcoming chronologically -> Finished most recent first
    matches.sort((a, b) => {
      const grpRank = (g) => (g === 'live' ? 0 : g === 'upcoming' ? 1 : 2);
      const ga = grpRank(a.status.group);
      const gb = grpRank(b.status.group);
      if (ga !== gb) return ga - gb;
      if (ga === 2) return (b.status.kickoffEpoch || 0) - (a.status.kickoffEpoch || 0);
      return (a.status.kickoffEpoch || 0) - (b.status.kickoffEpoch || 0);
    });

    let hkIdx = 1;
    for (const m of matches) {
      if (m.isHkjc) m.hkjcCode = `FB${String(1000 + hkIdx++)}`;
    }

    return matches;
  }
}

module.exports = {
  ApiFootballProvider,
};
