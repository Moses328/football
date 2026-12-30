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
const { analyzeMatch, askTraderAgent } = require('../src/agent');

test('Mainstream 13 bookmakers registry contains exact 13 unique canonical bookmakers including HKJC, Crown, Macauslot, Bet365, Pinnacle', () => {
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

test('Dual-Stage Trader Agent produces distinct initialPrediction and instantPrediction and detects sharp drift', () => {
  const sampleMatch = {
    id: '999001',
    leagueHk: '英超',
    homeHk: '阿仙奴',
    awayHk: '車路士',
    homeRank: '2',
    awayRank: '5',
    status: { group: 'upcoming', label: '未開賽', minute: '' },
    odds: {
      ah: { openHome: 0.96, openLine: 0.5, openAway: 0.88, liveHome: 0.82, liveLine: 0.75, liveAway: 1.04 },
      ou: { openOver: 0.92, openLine: 2.5, openUnder: 0.90, liveOver: 0.84, liveLine: 2.75, liveUnder: 0.98 },
      eu: { open: [1.95, 3.60, 3.70], live: [1.72, 3.80, 4.50] },
    },
    bookmakers13: MAINSTREAM_13_BOOKMAKERS.map((b) => ({
      key: b.key,
      rank: b.rank,
      nameHk: b.nameHk,
      badge: b.badge,
      weight: b.weight,
      hasData: true,
      ah: { openHome: 0.96, openLine: 0.5, openAway: 0.88, liveHome: 0.82, liveLine: 0.75, liveAway: 1.04 },
      ou: { openOver: 0.92, openLine: 2.5, openUnder: 0.90, liveOver: 0.84, liveLine: 2.75, liveUnder: 0.98 },
      eu: { open: [1.95, 3.60, 3.70], live: [1.72, 3.80, 4.50] },
    })),
  };

  const report = analyzeMatch(sampleMatch, null);
  assert.ok(report.initialPrediction, 'initialPrediction must exist');
  assert.ok(report.instantPrediction, 'instantPrediction must exist');
  assert.equal(report.initialPrediction.openLine, 0.5);
  assert.equal(report.instantPrediction.liveLine, 0.75);
  assert.equal(report.instantPrediction.pickSide, 'home');
  assert.ok(report.instantPrediction.confidence >= 65);

  const qa = askTraderAgent(sampleMatch, null, '13家外圍與馬會水位背離');
  assert.ok(qa.includes('香港馬會'));
  assert.ok(qa.includes('皇冠'));
});

test('Exported live_snapshot.js contains real open-market matches, HKJC matches, live/results, and 13-bookmaker arrays', () => {
  const snapPath = path.join(__dirname, '..', 'live_snapshot.js');
  assert.ok(fs.existsSync(snapPath), 'live_snapshot.js should exist');
  const raw = fs.readFileSync(snapPath, 'utf8');
  const jsonTxt = raw.slice(raw.indexOf('=') + 1).trim().replace(/;\s*$/, '');
  const payload = JSON.parse(jsonTxt);

  assert.ok(payload.overview.counts.openMarketTotal > 20, 'Should have >20 real open-market matches');
  assert.ok(payload.overview.counts.hkjcTotal > 0, 'Should have real HKJC open-market matches');
  const sample = payload.overview.matches[0];
  assert.equal(sample.bookmakers13.length, 13, 'Every match must carry 13-bookmaker matrix');
  assert.ok(sample.agentReport.initialPrediction && sample.agentReport.instantPrediction);
});
