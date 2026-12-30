#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { FootballCollector } = require('../src/collector');

async function main() {
  const maxDetails = Number(process.env.MAX_DETAIL_MATCHES) || 48;
  const collector = new FootballCollector();

  console.log('[football] Syncing all global open-market matches, HKJC zone, and 13-bookmaker feeds...');
  const overview = await collector.syncAllMatches({ forceDeepRefresh: true });
  const matches = overview.matches || [];

  // Prioritize: 1) HKJC matches, 2) Live In-Play Rolling matches, 3) Focus Upcoming, 4) Settled Results
  const ordered = [...matches].sort((a, b) => {
    if (a.isHkjc !== b.isHkjc) return a.isHkjc ? -1 : 1;
    const rankG = (g) => (g === 'live' ? 0 : g === 'upcoming' ? 1 : 2);
    if (rankG(a.status.group) !== rankG(b.status.group)) {
      return rankG(a.status.group) - rankG(b.status.group);
    }
    return (b.activeBookmakerCount || 0) - (a.activeBookmakerCount || 0);
  });

  const targetIds = ordered.slice(0, maxDetails).map((m) => m.id);
  console.log(
    `[football] Open-market matches: ${overview.counts.openMarketTotal} ` +
      `(HKJC: ${overview.counts.hkjcTotal}, Live Rolling: ${overview.counts.liveTotal}, ` +
      `Upcoming: ${overview.counts.upcomingTotal}, Settled Results: ${overview.counts.finishedTotal}). ` +
      `Fetching deep prediction intel for top ${targetIds.length} matches...`
  );

  const details = {};
  const batchSize = 8;
  for (let i = 0; i < targetIds.length; i += batchSize) {
    const slice = targetIds.slice(i, i + batchSize);
    await Promise.all(
      slice.map(async (mid) => {
        try {
          const det = await collector.getMatchDeepDetail(mid);
          const { match: _m, ...cleanDet } = det;
          details[mid] = cleanDet;
        } catch (_err) {
          // skip failed individual detail
        }
      })
    );
  }

  const finalOverview = collector.getOverviewPayload();
  const snapshotPayload = {
    exportedAt: finalOverview.updatedAt,
    overview: finalOverview,
    details,
  };

  const outPath = path.join(__dirname, '..', 'live_snapshot.js');
  const jsContent = `window.__FOOTBALL_SNAPSHOT__ = ${JSON.stringify(snapshotPayload)};\n`;
  fs.writeFileSync(outPath, jsContent, 'utf8');
  const kb = Math.round(fs.statSync(outPath).size / 1024);
  console.log(`[football] Exported live_snapshot.js (${kb} KB) with ${Object.keys(details).length} deep match dossiers.`);
}

main().catch((err) => {
  console.error('[football] Snapshot export failed:', err);
  process.exit(1);
});
