'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  MAINSTREAM_13_BOOKMAKERS,
  formatHandicapHk,
  formatOuHk,
  settleAsianHandicap,
  settleOverUnder,
} = require('../src/bookmakers');
const { analyzeMatch, buildDailyParlays } = require('../src/agent');

test('Mainstream 13 bookmakers registry contains exact 13 unique canonical bookmakers', () => {
  assert.equal(MAINSTREAM_13_BOOKMAKERS.length, 13);
  const keys = new Set(MAINSTREAM_13_BOOKMAKERS.map((b) => b.key));
  assert.equal(keys.size, 13);
  for (const required of ['hkjc', 'crown', 'macauslot', 'bet365', 'pinnacle', 'sbobet', 'williamhill', 'ladbrokes']) {
    assert.ok(keys.has(required), `Missing required bookmaker ${required}`);
  }
});

test('Asian Handicap and Over/Under settlement handles full win, half win, push, and loss accurately', () => {
  assert.equal(formatHandicapHk(0.5), '主讓半球 (-0.5)');
  assert.equal(formatHandicapHk(-0.25), '受讓平/半 (+0.25)');
  assert.equal(formatOuHk(2.75), '2.5/3 球');
  assert.equal(settleAsianHandicap(2, 1, 0.5).code, 'HOME_WIN');
  assert.equal(settleAsianHandicap(1, 1, -0.25).code, 'HOME_HALF');
  assert.equal(settleAsianHandicap(1, 0, 1.0).code, 'PUSH');
  assert.equal(settleOverUnder(2, 1, 2.5).code, 'OVER');
  assert.equal(settleOverUnder(1, 1, 2.25).code, 'UNDER_HALF');
});

test('Trader Surveillance detects reverse-manipulation trap (retail fakes Under while sharp backs Over) and upgrades HT-Over & 6-dim cross-checks', () => {
  const sampleMatch = {
    id: '999001',
    leagueHk: '英超',
    homeHk: '阿仙奴',
    awayHk: '車路士',
    homeRank: '2',
    awayRank: '6',
    isHkjc: true,
    hkjcCode: 'FB1001',
    activeBookmakerCount: 13,
    status: { group: 'upcoming', label: '未開賽', minute: '' },
    odds: {
      ah: { openHome: 0.96, openLine: 0.5, openAway: 0.88, liveHome: 0.82, liveLine: 0.75, liveAway: 1.04 },
      ou: { openOver: 0.92, openLine: 2.5, openUnder: 0.90, liveOver: 0.96, liveLine: 2.5, liveUnder: 0.86 },
      eu: { open: [1.95, 3.60, 3.70], live: [1.72, 3.80, 4.50] },
      htOu: { openOver: 0.90, openLine: 1.0, openUnder: 0.90, liveOver: 0.80, liveLine: 1.0, liveUnder: 1.00 },
    },
    bookmakers13: MAINSTREAM_13_BOOKMAKERS.map((b) => {
      const isRetail = ['bet365', 'ladbrokes', 'williamhill', 'vcbet'].includes(b.key);
      return {
        key: b.key,
        rank: b.rank,
        nameHk: b.nameHk,
        badge: b.badge,
        weight: b.weight,
        hasData: true,
        ah: { openHome: 0.96, openLine: 0.5, openAway: 0.88, liveHome: 0.82, liveLine: 0.75, liveAway: 1.04 },
        // Retail pumps Over water up (0.90 -> 0.99) to fake Under; Sharp/Asian suppress Over (0.90 -> 0.83)
        ou: isRetail
          ? { openOver: 0.90, openLine: 2.5, openUnder: 0.90, liveOver: 0.99, liveLine: 2.5, liveUnder: 0.81 }
          : { openOver: 0.90, openLine: 2.5, openUnder: 0.90, liveOver: 0.83, liveLine: 2.5, liveUnder: 0.97 },
        htOu: { openOver: 0.90, openLine: 1.0, openUnder: 0.90, liveOver: 0.80, liveLine: 1.0, liveUnder: 1.00 },
        eu: { open: [1.95, 3.60, 3.70], live: [1.72, 3.80, 4.50] },
      };
    }),
  };

  const report = analyzeMatch(sampleMatch, null);
  assert.equal(report.traderSurveillance.ouTrapDetected, true, 'Must detect O/U reverse trap');
  assert.equal(report.traderSurveillance.ouTrapType, 'FAKE_UNDER_TRUE_OVER');
  assert.equal(report.traderSurveillance.campReadings.length, 3);
  assert.equal(report.instantPrediction.crossChecks.length, 6);
  assert.ok(['S', 'A'].includes(report.instantPrediction.tier), 'High-consensus match should be S or A tier');
  assert.equal(report.halfTimeAnalysis.pickSide, 'over', 'Low HT Over water should recommend 半大');
  assert.ok(report.halfTimeAnalysis.pOver05 > 50);
});

test('buildDailyParlays produces 3 distinct daily parlay tickets', () => {
  const mk = (id, home, away, conf, htConf, trap) => ({
    id,
    leagueHk: '英超',
    homeHk: home,
    awayHk: away,
    dateMd: '12-30',
    kickoff: '22:00',
    isHkjc: true,
    hkjcCode: `FB${id}`,
    activeBookmakerCount: 12,
    status: { group: 'upcoming', label: '未開賽', minute: '' },
    odds: { ou: { liveOver: 0.88, liveUnder: 0.92 } },
    agentReport: {
      traderSurveillance: { hasReverseTrap: trap, ouTrapDetected: trap, trapHeadline: '反向誘細' },
      halfTimeAnalysis: { verdict: '半大 1 球', pickSide: 'over', htLiveWaters: [0.84, 0.96], confidence: htConf, htXg: 1.32, pOver05: 73.2 },
      instantPrediction: {
        tier: 'A',
        tierLabel: 'A級 · 高勝率精選',
        agreeCount: 5,
        confidence: conf,
        ouConfidence: conf - 2,
        alignmentTone: 'boost',
        traderSignalTag: '升盤降水',
        pickSide: 'home',
        ahPick: `${home} 讓半球 (-0.5) @0.86`,
        ouPick: '即時大球 2.5 球 @0.88',
        ouPickSide: 'over',
        liveWaters: [0.86, 0.94],
        expectedGoals: [1.8, 1.1],
      },
    },
  });
  const parlays = buildDailyParlays([
    mk('101', '阿仙奴', '狼隊', 86, 72, false),
    mk('102', '利物浦', '富咸', 84, 75, false),
    mk('103', '曼城', '白禮頓', 81, 84, true),
    mk('104', '熱刺', '水晶宮', 79, 80, true),
  ]);
  assert.equal(parlays.length, 3);
  assert.equal(parlays[0].legs.length, 2);
  assert.equal(parlays[1].legs.length, 3);
  assert.equal(parlays[2].legs.length, 2);
  assert.ok(parlays[0].totalOdds > 2.5);
});

test('Exported live_snapshot.js contains v2 dailyParlays, halfTimeAnalysis, and traderSurveillance', () => {
  const snapPath = path.join(__dirname, '..', 'live_snapshot.js');
  assert.ok(fs.existsSync(snapPath), 'live_snapshot.js should exist');
  const raw = fs.readFileSync(snapPath, 'utf8');
  const jsonTxt = raw.slice(raw.indexOf('=') + 1).trim().replace(/;\s*$/, '');
  const payload = JSON.parse(jsonTxt);

  assert.ok(payload.overview.counts.openMarketTotal >= 1);
  assert.ok(Array.isArray(payload.overview.dailyParlays), 'Snapshot must carry dailyParlays array');
  const sample = payload.overview.matches[0];
  assert.ok(sample.agentReport.traderSurveillance, 'Must include traderSurveillance');
  assert.ok(sample.agentReport.halfTimeAnalysis, 'Must include halfTimeAnalysis');
  assert.ok(Array.isArray(sample.agentReport.instantPrediction.crossChecks), 'Must include 6-dim crossChecks');
});

test('ResilienceGuard enforces circuit-breaker exponential backoff, tiered TTLs, and immutable settled cache', () => {
  const os = require('node:os');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'football-resilience-'));
  const { ResilienceGuard } = require('../src/resilience');
  const { ApiFootballProvider } = require('../src/providers/api_football');

  const guard = new ResilienceGuard({ dataDir: tmpDir, baseBackoffMs: 1000, maxBackoffMs: 8000 });
  assert.equal(guard.isCircuitOpen(), false);

  // Trigger HTTP 429 rate-limit -> circuit opens immediately
  guard.recordFailure(429, 'HTTP 429');
  assert.equal(guard.isCircuitOpen(), true);
  assert.ok(guard.remainingBackoffSec() >= 1);
  assert.equal(guard.getHealthStatus().mode, 'DEGRADED_BACKOFF');

  // Recovery resets breaker
  guard.recordSuccess();
  assert.equal(guard.isCircuitOpen(), false);
  assert.equal(guard.getHealthStatus().mode, 'NORMAL');

  // Tiered TTL checks
  assert.equal(guard.getTieredTtlMs({ status: { group: 'finished' } }), Number.POSITIVE_INFINITY);
  assert.equal(guard.getTieredTtlMs({ status: { group: 'live' } }), 25000);
  assert.equal(guard.getTieredTtlMs({ status: { group: 'upcoming', kickoffEpoch: Math.floor(Date.now() / 1000) + 1200 } }), 60000);
  assert.equal(guard.getTieredTtlMs({ status: { group: 'upcoming', kickoffEpoch: Math.floor(Date.now() / 1000) + 7200 } }), 180000);

  // Immutable settled cache persistence across restarts
  guard.freezeSettledMatch({ id: '777', status: { group: 'finished' }, homeScore: 2, awayScore: 1 });
  guard.saveSettledStore();
  const guard2 = new ResilienceGuard({ dataDir: tmpDir });
  assert.equal(guard2.isSettledCached('777'), true);
  assert.equal(guard2.getSettled('777').homeScore, 2);

  // Official API provider slot check
  const prov = new ApiFootballProvider({ apiKey: '' });
  assert.equal(prov.isConfigured(), false);
  const provWithKey = new ApiFootballProvider({ apiKey: 'demo-key-123' });
  assert.equal(provWithKey.isConfigured(), true);
});

test('Dual translation engine maps English names to exact HKJC Cantonese and Outer-Market Chinese names', () => {
  const { lookupDualLeague, lookupDualTeam } = require('../src/translations');

  const lg1 = lookupDualLeague('Championship', 40);
  assert.equal(lg1.hkjc, '英冠');
  assert.equal(lg1.outer, '英冠');

  const lg2 = lookupDualLeague('UEFA Champions League', 2);
  assert.equal(lg2.hkjc, '歐聯');
  assert.equal(lg2.outer, '歐冠');

  const t1 = lookupDualTeam('Southampton');
  assert.equal(t1.hkjc, '修咸頓');
  assert.equal(t1.outer, '南安普頓');

  const t2 = lookupDualTeam('West Ham');
  assert.equal(t2.hkjc, '韋斯咸');
  assert.equal(t2.outer, '西漢姆聯');

  const t3 = lookupDualTeam('Ballymena United');
  assert.equal(t3.hkjc, '巴利米納聯');
});

test('DragonLearner v3 auto-diagnoses misses, exempts red-card anomalies, deduplicates, persists weights, and feeds analyzeMatch', () => {
  const os = require('node:os');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'football-learner-'));
  const { DragonLearner } = require('../src/learner');

  const learner = new DragonLearner({ dataDir: tmpDir });
  assert.equal(learner.getModelProfile().generation, 1);

  const missedMatch = {
    id: '88001',
    leagueHk: '英超',
    leagueHkjc: '英超',
    homeHk: '阿仙奴',
    awayHk: '熱刺',
    homeScore: 0,
    awayScore: 2,
    htScore: '0-1',
    homeRed: 0,
    awayRed: 0,
    status: { group: 'finished', label: '完場' },
    odds: {
      ah: { openLine: 0.5, liveLine: 0.5, liveHome: 0.85, liveAway: 0.99 },
      ou: { openLine: 2.5, liveLine: 2.5, liveOver: 0.90, liveUnder: 0.90 },
    },
    agentReport: {
      traderSurveillance: { ahTrapDetected: true },
      halfTimeAnalysis: { verdict: '半大 0.75/1 球', pickSide: 'over', htLiveLine: 0.75 },
      initialPrediction: { pickSide: 'home' },
      instantPrediction: {
        tier: 'A',
        pickSide: 'home',
        ahPick: '阿仙奴 讓半球 (-0.5)',
        ouPick: '即時大球 2.5 球',
        ouPickSide: 'over',
        factorVector: {
          sharp: 0.12,
          crossMarket: 0.05,
          drift: 0.08,
          reverseTrap: 0.25,
          fundamentals: -0.09,
          initAnchor: 0.04,
        },
      },
    },
  };

  const res1 = learner.reviewBatch([missedMatch]);
  assert.equal(res1.newlyReviewed, 1);
  assert.equal(missedMatch.postMortem.ahStatus, '未中');
  assert.equal(missedMatch.postMortem.rootCauseTag, '反誘盤過度修正');
  assert.equal(res1.profile.generation, 2);
  assert.ok(res1.profile.weights.reverseTrap < 1.0, 'Misleading reverseTrap weight must be reduced');
  assert.ok(res1.profile.weights.fundamentals > 1.0, 'Correct fundamentals weight must be boosted');

  // Duplicate match must NOT be double-counted
  const resDup = learner.reviewBatch([missedMatch]);
  assert.equal(resDup.newlyReviewed, 0);
  assert.equal(resDup.profile.winRates.reviewedMatches, 1);

  // Red-card match must be exempted from weight penalty
  const weightsBeforeRed = { ...learner.getModelProfile().weights };
  const redCardMiss = {
    ...missedMatch,
    id: '88002',
    homeRed: 1,
    agentReport: { ...missedMatch.agentReport },
  };
  learner.reviewBatch([redCardMiss]);
  assert.equal(redCardMiss.postMortem.rootCauseTag, '紅牌突發事件（豁免懲罰）');
  assert.deepEqual(learner.getModelProfile().weights, weightsBeforeRed);

  // Reload from disk and verify persistence
  const reloaded = new DragonLearner({ dataDir: tmpDir });
  assert.equal(reloaded.getModelProfile().winRates.reviewedMatches, 2);
  assert.equal(reloaded.getPostMortemForMatch('88001').rootCauseTag, '反誘盤過度修正');

  // Verify analyzeMatch consumes learnedProfile and emits factorVector & learningGeneration
  const learnedProfile = reloaded.getModelProfile();
  const sampleUpcoming = {
    id: '88003',
    leagueHk: '英超',
    homeHk: '曼城',
    awayHk: '車路士',
    activeBookmakerCount: 13,
    status: { group: 'upcoming', label: '未開賽' },
    odds: {
      ah: { openHome: 0.94, openLine: 0.5, openAway: 0.90, liveHome: 0.84, liveLine: 0.5, liveAway: 1.00 },
      ou: { openOver: 0.90, openLine: 2.5, openUnder: 0.90, liveOver: 0.88, liveLine: 2.5, liveUnder: 0.92 },
      eu: { open: [1.90, 3.6, 3.9], live: [1.78, 3.7, 4.3] },
    },
    bookmakers13: [],
  };
  const report = analyzeMatch(sampleUpcoming, null, learnedProfile);
  assert.equal(report.instantPrediction.learningGeneration, learnedProfile.generation);
  assert.ok(report.instantPrediction.factorVector && typeof report.instantPrediction.factorVector.sharp === 'number');
  assert.ok(report.instantPrediction.ouFactorVector && typeof report.instantPrediction.ouFactorVector.waterEdge === 'number');
  assert.ok(report.halfTimeAnalysis.htFactorVector && typeof report.halfTimeAnalysis.htFactorVector.xgGap === 'number');
});

test('DragonLearner v3.1 soft-rebalances legacy runaway weights and independently learns O/U & HT-O/U biases', () => {
  const os = require('node:os');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'football-v31-'));
  // Seed a legacy v3 store with runaway initAnchor=1.65 and fundamentals=0.551
  fs.writeFileSync(
    path.join(tmpDir, 'dragon_learning.json'),
    JSON.stringify({
      version: 3,
      generation: 85,
      weights: { sharp: 1.142, crossMarket: 0.693, drift: 1.369, reverseTrap: 0.684, fundamentals: 0.551, initAnchor: 1.65 },
      totals: { reviewedMatches: 240, ahHits: 131, ahMisses: 84, ahPushes: 25, saHits: 50, saMisses: 27, ouHits: 118, ouMisses: 103, htHits: 116, htMisses: 100 },
    }),
    'utf8'
  );

  const { DragonLearner } = require('../src/learner');
  const learner = new DragonLearner({ dataDir: tmpDir });
  const prof = learner.getModelProfile();
  assert.equal(prof.version, 3.3);
  assert.ok(prof.weights.initAnchor <= 1.40, 'Legacy runaway initAnchor must be soft-rebalanced <= 1.40');
  assert.ok(prof.weights.fundamentals >= 0.65, 'Legacy collapsed fundamentals must be lifted >= 0.65');

  // Verify O/U and HT-O/U miss updates ouWeights.bias and htWeights.bias
  const ouMissMatch = {
    id: '99101',
    leagueHk: '英超',
    homeHk: '利物浦',
    awayHk: '曼城',
    homeScore: 0,
    awayScore: 0,
    htScore: '0-0',
    homeRed: 0,
    awayRed: 0,
    status: { group: 'finished', label: '完場' },
    odds: { ah: { liveLine: 0 }, ou: { liveLine: 2.5 } },
    agentReport: {
      halfTimeAnalysis: { pickSide: 'over', htLiveLine: 1.0, htFactorVector: { waterEdge: 0.2, lineShift: 0.1, xgGap: 0.2, histRate: 0.1, reverseTrap: 0 } },
      instantPrediction: {
        tier: 'A',
        pickSide: 'home',
        ouPickSide: 'over',
        factorVector: { sharp: 0, crossMarket: 0, drift: 0, reverseTrap: 0, fundamentals: 0, initAnchor: 0 },
        ouFactorVector: { waterEdge: 0.2, lineShift: 0.1, dropConsensus: 0.1, fundamentals: 0.1, reverseTrap: 0 },
      },
    },
  };
  learner.reviewBatch([ouMissMatch]);
  const after = learner.getModelProfile();
  assert.ok(after.ouWeights.bias < 0, 'O/U Over miss must shift ouWeights.bias negative');
  assert.ok(after.htWeights.bias < 0, 'HT Over miss must shift htWeights.bias negative');
});

test('DragonLearner tracks daily parlays, computes ticket/leg win rates, and diagnoses broken legs automatically', () => {
  const os = require('node:os');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'football-parlay-rev-'));
  const { DragonLearner } = require('../src/learner');
  const learner = new DragonLearner({ dataDir: tmpDir });

  const parlays = [
    {
      id: 'safe_double',
      badge: '穩膽 2 串 1',
      title: 'S/A級高勝率穩膽雙串',
      tone: 'safe',
      totalOdds: 3.42,
      legs: [
        { matchId: '501', league: '英超', matchLabel: '阿仙奴 vs 狼隊', marketType: 'ah', marketTag: '讓球重心', pickSide: 'home', line: 0.5, pick: '阿仙奴 -0.5', odds: 1.85, confidence: 86 },
        { matchId: '502', league: '英超', matchLabel: '利物浦 vs 富咸', marketType: 'ah', marketTag: '讓球重心', pickSide: 'home', line: 0.5, pick: '利物浦 -0.5', odds: 1.85, confidence: 84 },
      ],
    },
    {
      id: 'sniper_double',
      badge: '狙擊 2 串 1',
      title: '反向誘盤狙擊雙串',
      tone: 'sniper',
      totalOdds: 3.61,
      legs: [
        { matchId: '503', league: '西甲', matchLabel: '皇馬 vs 貝迪斯', marketType: 'ou', marketTag: '入球大細', pickSide: 'over', line: 2.5, pick: '大球 2.5 球', odds: 1.9, confidence: 79 },
        { matchId: '504', league: '德甲', matchLabel: '拜仁 vs 雲達不萊梅', marketType: 'ht', marketTag: '半大精選', pickSide: 'over', line: 1.0, pick: '半大 1 球', odds: 1.9, confidence: 80 },
      ],
    },
  ];

  // Lock tickets before matches finish
  const lockRes = learner.trackAndReviewParlays(parlays, []);
  assert.equal(lockRes.parlayStats.pendingCount, 2);

  // Settle matches: ticket 1 wins both legs (過關命中); ticket 2 misses leg 2 (斷關未中)
  const finishedMatches = [
    { id: '501', status: { group: 'finished' }, homeScore: 2, awayScore: 0, htScore: '1-0' },
    { id: '502', status: { group: 'finished' }, homeScore: 3, awayScore: 1, htScore: '2-0' },
    { id: '503', status: { group: 'finished' }, homeScore: 2, awayScore: 1, htScore: '1-1' },
    { id: '504', status: { group: 'finished' }, homeScore: 2, awayScore: 0, htScore: '0-0' },
  ];

  const settleRes = learner.trackAndReviewParlays([], finishedMatches);
  assert.equal(settleRes.newlySettledTickets, 2);
  assert.equal(settleRes.parlayStats.pendingCount, 0);
  assert.equal(settleRes.parlayStats.ticketHitRate, 50); // 1 hit, 1 miss
  assert.equal(settleRes.parlayStats.legHitRate, 75);    // 3 hit, 1 miss
  assert.equal(settleRes.parlayStats.byTone.safe.hit, 1);
  assert.equal(settleRes.parlayStats.byTone.sniper.miss, 1);
  assert.ok(settleRes.parlayStats.recentParlayReviews.some((r) => r.status === '斷關未中' && r.postMortemNote.includes('第2關')));
});

test('Same-line O/U filtering prevents 2.5-line Euro books from corrupting 3.0-line water and stops unpriced HT-Over bias', () => {
  const { summarizeBookmakers13 } = require('../src/agent');
  const mixedMatch = {
    id: '99201',
    leagueHk: '澳女職',
    homeHk: '悉尼女足',
    awayHk: '獅吼女足',
    status: { group: 'upcoming', label: '未開賽' },
    odds: {
      ah: { openHome: 0.90, openLine: 0.25, openAway: 0.90, liveHome: 0.90, liveLine: 0.25, liveAway: 0.90 },
      ou: { openOver: 0.95, openLine: 3.0, openUnder: 0.85, liveOver: 0.98, liveLine: 3.0, liveUnder: 0.82 },
    },
    bookmakers13: [
      { key: 'hkjc', nameHk: '香港馬會', ou: { openLine: 2.5, liveLine: 2.5, openOver: 0.55, openUnder: 1.25, liveOver: 0.55, liveUnder: 1.25 } },
      { key: 'ladbrokes', nameHk: '立博', ou: { openLine: 2.5, liveLine: 2.5, openOver: 0.53, openUnder: 1.37, liveOver: 0.53, liveUnder: 1.37 } },
      { key: 'williamhill', nameHk: '威廉希爾', ou: { openLine: 2.5, liveLine: 2.5, openOver: 0.53, openUnder: 1.38, liveOver: 0.53, liveUnder: 1.38 } },
      { key: 'crown', nameHk: '皇冠', ou: { openLine: 3.0, liveLine: 3.0, openOver: 0.95, openUnder: 0.85, liveOver: 0.98, liveUnder: 0.82 } },
      { key: 'pinnacle', nameHk: '平博', ou: { openLine: 3.0, liveLine: 3.0, openOver: 0.94, openUnder: 0.86, liveOver: 0.96, liveUnder: 0.84 } },
      { key: 'sbobet', nameHk: '利記', ou: { openLine: 3.0, liveLine: 3.0, openOver: 0.95, openUnder: 0.85, liveOver: 0.97, liveUnder: 0.83 } },
      { key: 'bet365', nameHk: 'Bet365', ou: { openLine: 3.0, liveLine: 3.0, openOver: 0.95, openUnder: 0.85, liveOver: 0.97, liveUnder: 0.83 } },
    ],
  };

  const bk = summarizeBookmakers13(mixedMatch.bookmakers13, mixedMatch.odds);
  assert.equal(bk.liveOuLine, 3.0);
  assert.ok(bk.liveOverWater >= 0.96, `3.0-line Over water must NOT be dragged down by 2.5-line books (got ${bk.liveOverWater})`);
  assert.ok(bk.liveUnderWater <= 0.85, `3.0-line Under water must NOT be inflated by 2.5-line books (got ${bk.liveUnderWater})`);
  assert.equal(bk.hasRealHtOu, false);
  assert.equal(bk.liveHtOverWater, 0.90);
  assert.equal(bk.liveHtUnderWater, 0.90);

  const report = analyzeMatch(mixedMatch, null);
  assert.equal(report.instantPrediction.ouPickSide, 'under', 'High 0.97 Over / low 0.83 Under at 3.0 must pick Under');
  assert.equal(report.halfTimeAnalysis.isStrongHtOver, false, 'Unpriced HT market must NEVER be flagged as strong 半大精選');
});

test('v3.3 initialPrediction fixes Macauslot shallower-line misread, learns initWeights on openLine, and buildDailyParlays excludes flipped matches', () => {
  const os = require('node:os');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'football-init-v33-'));
  const { DragonLearner } = require('../src/learner');
  const learner = new DragonLearner({ dataDir: tmpDir });

  // Burnley vs Sheffield Utd pattern: market consensus is -0.25 (Away giving 0.25), Macauslot opens shallower 0 (protecting Home!)
  const burnleyMatch = {
    id: '99301',
    leagueHk: '英冠',
    homeHk: '般尼',
    awayHk: '錫菲聯',
    status: { group: 'upcoming', label: '未開賽' },
    odds: {
      ah: { openHome: 0.94, openLine: -0.25, openAway: 0.90, liveHome: 0.94, liveLine: -0.25, liveAway: 0.90 },
      ou: { openOver: 0.90, openLine: 2.5, openUnder: 0.90, liveOver: 0.90, liveLine: 2.5, liveUnder: 0.90 },
      eu: { open: [2.75, 3.20, 2.55], live: [2.75, 3.20, 2.55] },
    },
    bookmakers13: [
      { key: 'macauslot', nameHk: '澳門彩票', ah: { openLine: 0, openHome: 1.02, openAway: 0.78, liveLine: 0, liveHome: 1.02, liveAway: 0.78 } },
      { key: 'crown', nameHk: '皇冠', ah: { openLine: -0.25, openHome: 0.94, openAway: 0.90, liveLine: -0.25, liveHome: 0.94, liveAway: 0.90 } },
      { key: 'bet365', nameHk: 'Bet365', ah: { openLine: -0.25, openHome: 0.95, openAway: 0.90, liveLine: -0.25, liveHome: 0.95, liveAway: 0.90 } },
    ],
  };
  const rep = analyzeMatch(burnleyMatch, null, learner.getModelProfile());
  assert.ok(rep.initialPrediction.initFactorVector.macauOpen > 0, 'Macauslot shallower 0 line vs -0.25 market must yield positive Home edge');

  // Verify Track 4 learns initWeights when settled on openLine
  const finInitMiss = {
    ...burnleyMatch,
    status: { group: 'finished', label: '完場' },
    homeScore: 0,
    awayScore: 2,
    htScore: '0-1',
    homeRed: 0,
    awayRed: 0,
    agentReport: {
      ...rep,
      initialPrediction: {
        ...rep.initialPrediction,
        pickSide: 'home',
        confidence: 76,
        initFactorVector: { hkjcOpen: 0.30, macauOpen: 0.05, pinnacleOpen: -0.15, euAhGap: 0.02, openWaterFund: 0.01 },
      },
    },
  };
  learner.reviewBatch([finInitMiss]);
  const profAfter = learner.getModelProfile();
  assert.equal(profAfter.winRates.initHitRate, 0);
  assert.ok(profAfter.initWeights.hkjcOpen < 1.0, 'Misleading hkjcOpen factor must be penalized in Track 4');
  assert.ok(profAfter.initWeights.pinnacleOpen > 1.0, 'Correct pinnacleOpen factor must be rewarded in Track 4');

  // Verify buildDailyParlays Safe Double excludes flipped matches when aligned matches exist
  const mkParlayMatch = (id, initSide, instSide, initConf, instConf) => ({
    id,
    leagueHk: '英超',
    homeHk: `主隊${id}`,
    awayHk: `客隊${id}`,
    dateMd: '01-02',
    kickoff: '22:00',
    isHkjc: true,
    activeBookmakerCount: 12,
    status: { group: 'upcoming', label: '未開賽' },
    odds: { ou: { liveLine: 2.5, liveOver: 0.9, liveUnder: 0.9 } },
    agentReport: {
      traderSurveillance: { hasReverseTrap: false, ouTrapDetected: false },
      halfTimeAnalysis: { verdict: '半大 1 球', pickSide: 'over', hasRealHtOu: true, htLiveLine: 1.0, htLiveWaters: [0.85, 0.95], confidence: 76, htXg: 1.25, pOver05: 71 },
      initialPrediction: { pickSide: initSide, ahPick: `初-${id}`, confidence: initConf, initAgreeCount: 3, isParlayGradeEarly: true },
      instantPrediction: {
        tier: 'A',
        tierLabel: 'A級',
        agreeCount: 5,
        confidence: instConf,
        ouConfidence: 76,
        hasRealOuWaters: true,
        alignmentTone: initSide === instSide ? 'boost' : 'flip',
        traderSignalTag: '正路',
        pickSide: instSide,
        ahPick: `即-${id}`,
        ouPick: '即時細球 2.5 球',
        ouPickSide: 'under',
        liveWaters: [0.86, 0.94],
        expectedGoals: [1.4, 1.0],
      },
    },
  });

  const parlays = buildDailyParlays([
    mkParlayMatch('F1', 'home', 'away', 65, 92), // Flipped! High instant conf but contradictory early pick!
    mkParlayMatch('A1', 'home', 'home', 80, 81), // Early-aligned!
    mkParlayMatch('A2', 'away', 'away', 78, 79), // Early-aligned!
    mkParlayMatch('A3', 'home', 'home', 74, 75), // Early-aligned!
  ]);
  const p1Ids = parlays[0].legs.map((l) => l.matchId);
  assert.ok(!p1Ids.includes('F1'), 'Safe Double Parlay must exclude flipped match F1 in favor of early-aligned matches');
  assert.deepEqual(p1Ids, ['A1', 'A2']);
});







