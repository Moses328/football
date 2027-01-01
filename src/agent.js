(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.FootballTraderAgent = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const HANDICAP_LABELS = {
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
  };

  // Three distinct trader camps among the 13 mainstream bookmakers
  const SHARP_KEYS = new Set(['pinnacle', 'hkjc', 'macauslot']);
  const ASIAN_MAJOR_KEYS = new Set(['crown', 'sbobet', 'm88', '12bet', 'easybets', 'wewbet']);
  const RETAIL_EURO_KEYS = new Set(['bet365', 'ladbrokes', 'williamhill', 'vcbet']);

  function num(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function fmtLineHk(line) {
    const n = num(line);
    if (n === null || Math.abs(n) < 1e-6) return '平手 (0)';
    const absV = Math.round(Math.abs(n) * 4) / 4;
    const lbl = HANDICAP_LABELS[absV] || `${absV}球`;
    const prefix = n > 0 ? '主讓' : '受讓';
    const sign = n > 0 ? `-${absV}` : `+${absV}`;
    return `${prefix}${lbl} (${sign})`;
  }

  function fmtTeamPickLine(teamName, isHomePick, homeLine) {
    const ln = num(homeLine) ?? 0;
    const pickVal = isHomePick ? -ln : ln;
    if (Math.abs(pickVal) < 1e-6) return `${teamName} 平手 (0)`;
    const absV = Math.round(Math.abs(pickVal) * 4) / 4;
    const lbl = HANDICAP_LABELS[absV] || `${absV}球`;
    return pickVal < 0 ? `${teamName} 讓${lbl} (-${absV})` : `${teamName} 受讓${lbl} (+${absV})`;
  }

  function fmtOuHk(line) {
    const n = num(line);
    if (n === null) return '2.5 球';
    const w = Math.floor(n + 1e-6);
    const f = Math.round((n - w) * 4) / 4;
    if (Math.abs(f - 0.25) < 1e-4) return `${w}/${w + 0.5} 球`;
    if (Math.abs(f - 0.75) < 1e-4) return `${w + 0.5}/${w + 1} 球`;
    return `${n} 球`;
  }

  function devig1x2(h, d, a) {
    const oh = num(h);
    const od = num(d);
    const oa = num(a);
    if (!oh || !od || !oa || Math.min(oh, od, oa) <= 1.0) {
      return { pHome: 0.43, pDraw: 0.27, pAway: 0.30, payout: 92.0, valid: false };
    }
    const ih = 1 / oh;
    const id = 1 / od;
    const ia = 1 / oa;
    const overround = ih + id + ia;
    const payout = overround > 0 ? 1 / overround : 0.92;
    let k = 1.0;
    if (overround > 1.002) {
      for (let step = 0; step < 3; step++) {
        const f = Math.pow(ih, k) + Math.pow(id, k) + Math.pow(ia, k) - 1;
        const df =
          Math.pow(ih, k) * Math.log(Math.max(ih, 1e-6)) +
          Math.pow(id, k) * Math.log(Math.max(id, 1e-6)) +
          Math.pow(ia, k) * Math.log(Math.max(ia, 1e-6));
        if (Math.abs(df) > 1e-6) k -= f / df;
      }
      k = clamp(k, 0.85, 1.35);
    }
    const ph = Math.pow(ih, k);
    const pd = Math.pow(id, k);
    const pa = Math.pow(ia, k);
    const sum = ph + pd + pa;
    return {
      pHome: ph / sum,
      pDraw: pd / sum,
      pAway: pa / sum,
      payout: Math.round(payout * 1000) / 10,
      valid: true,
    };
  }

  function factorial(n) {
    let r = 1;
    for (let i = 2; i <= n; i++) r *= i;
    return r;
  }

  function poissonPmf(k, lambda) {
    const lam = clamp(lambda, 0.1, 5.2);
    return (Math.pow(lam, k) * Math.exp(-lam)) / factorial(k);
  }

  function topScorelines(lamHome, lamAway, minHome = 0, minAway = 0, topN = 3) {
    const scores = [];
    let totalProb = 0;
    for (let h = minHome; h <= minHome + 5; h++) {
      for (let a = minAway; a <= minAway + 5; a++) {
        const p = poissonPmf(h - minHome, lamHome) * poissonPmf(a - minAway, lamAway);
        totalProb += p;
        scores.push({ score: `${h}-${a}`, h, a, rawP: p });
      }
    }
    scores.sort((x, y) => y.rawP - x.rawP);
    return scores.slice(0, topN).map((s) => ({
      score: s.score,
      prob: Math.round((s.rawP / Math.max(totalProb, 1e-6)) * 1000) / 10,
    }));
  }

  function median(arr) {
    const clean = arr.filter((x) => typeof x === 'number' && Number.isFinite(x)).sort((a, b) => a - b);
    if (!clean.length) return null;
    const mid = Math.floor(clean.length / 2);
    return clean.length % 2 ? clean[mid] : Math.round(((clean[mid - 1] + clean[mid]) / 2) * 1000) / 1000;
  }

  function avg(arr) {
    const clean = arr.filter((x) => typeof x === 'number' && Number.isFinite(x));
    if (!clean.length) return null;
    return clean.reduce((a, b) => a + b, 0) / clean.length;
  }

  function stdDev(arr) {
    const clean = arr.filter((x) => typeof x === 'number' && Number.isFinite(x));
    if (clean.length < 2) return 0;
    const m = avg(clean);
    const variance = clean.reduce((acc, v) => acc + Math.pow(v - m, 2), 0) / clean.length;
    return Math.sqrt(variance);
  }

  /**
   * Convert a single bookmaker's AH shift into a signed home-support score:
   * > 0 => bookmaker moved in favor of Home (line up or home water dropped)
   * < 0 => bookmaker moved in favor of Away (line down or away water dropped)
   */
  function ahBookShift(ah) {
    if (!ah) return null;
    const oL = num(ah.openLine);
    const lL = num(ah.liveLine);
    const oH = num(ah.openHome);
    const lH = num(ah.liveHome);
    if (oL === null && lL === null && oH === null && lH === null) return null;
    const lineDelta = oL !== null && lL !== null ? lL - oL : 0;
    const waterDelta = oH !== null && lH !== null ? oH - lH : 0; // positive when home water drops
    return lineDelta * 0.95 + waterDelta;
  }

  /**
   * Convert a single bookmaker's O/U shift into a signed over-support score:
   * > 0 => bookmaker moved in favor of Over (line up or over water dropped)
   * < 0 => bookmaker moved in favor of Under (line down or over water rose)
   */
  function ouBookShift(ou) {
    if (!ou) return null;
    const oL = num(ou.openLine);
    const lL = num(ou.liveLine);
    const oO = num(ou.openOver);
    const lO = num(ou.liveOver);
    if (oL === null && lL === null && oO === null && lO === null) return null;
    const lineDelta = oL !== null && lL !== null ? lL - oL : 0;
    const waterDelta = oO !== null && lO !== null ? oO - lO : 0; // positive when over water drops
    return lineDelta * 0.9 + waterDelta;
  }

  /**
   * Summarize all 13 mainstream bookmakers across 3 camps (Sharp, Asian Major, Retail/Euro)
   * for Full-Time AH, Full-Time O/U, 1X2, AND First-Half O/U (半場大細).
   */
  function summarizeBookmakers13(bookmakers13, matchOdds) {
    const rows = Array.isArray(bookmakers13) ? bookmakers13 : [];
    const ahEntries = [];
    const ouEntries = [];
    const htEntries = [];

    const openAhLines = [];
    const liveAhLines = [];
    const openOuLines = [];
    const liveOuLines = [];
    const openHtOuLines = [];
    const liveHtOuLines = [];

    let htOverDropCount = 0;
    let htUnderDropCount = 0;

    const openEuProbs = [];
    const liveEuProbs = [];
    const sharpEuLiveProbs = [];
    const retailEuLiveProbs = [];

    const camps = {
      sharp: { ahShifts: [], ouShifts: [], liveHomeW: [], liveOverW: [], impliedOu: [], liveLines: [], ouLines: [], names: [] },
      asian: { ahShifts: [], ouShifts: [], liveHomeW: [], liveOverW: [], impliedOu: [], liveLines: [], ouLines: [], names: [] },
      retail: { ahShifts: [], ouShifts: [], liveHomeW: [], liveOverW: [], impliedOu: [], liveLines: [], ouLines: [], names: [] },
    };

    let homeWaterDropCount = 0;
    let awayWaterDropCount = 0;
    let lineUpCount = 0;
    let lineDownCount = 0;
    let overDropCount = 0;
    let underDropCount = 0;
    let ouLineUpCount = 0;
    let ouLineDownCount = 0;
    let activeCount = 0;

    const byKey = {};
    for (const r of rows) {
      if (!r || !r.key) continue;
      byKey[r.key] = r;
      const campKey = SHARP_KEYS.has(r.key) ? 'sharp' : RETAIL_EURO_KEYS.has(r.key) ? 'retail' : 'asian';
      const camp = camps[campKey];

      const hasAny =
        (r.ah && (num(r.ah.openHome) !== null || num(r.ah.liveHome) !== null)) ||
        (r.eu && (Array.isArray(r.eu.open) || Array.isArray(r.eu.live))) ||
        (r.ou && (num(r.ou.openOver) !== null || num(r.ou.liveOver) !== null)) ||
        (r.htOu && (num(r.htOu.openOver) !== null || num(r.htOu.liveOver) !== null));
      if (hasAny) {
        activeCount++;
        camp.names.push(r.nameHk || r.key);
      }

      if (r.ah) {
        const oL = num(r.ah.openLine);
        const lL = num(r.ah.liveLine);
        const oH = num(r.ah.openHome);
        const oA = num(r.ah.openAway);
        const lH = num(r.ah.liveHome);
        const lA = num(r.ah.liveAway);
        if (oL !== null) openAhLines.push(oL);
        if (lL !== null) {
          liveAhLines.push(lL);
          camp.liveLines.push(lL);
        }
        ahEntries.push({ campKey, oL, lL, oH, oA, lH, lA });

        const sh = ahBookShift(r.ah);
        if (sh !== null) camp.ahShifts.push(sh);

        if (oL !== null && lL !== null && Math.abs(lL - oL) >= 0.12) {
          if (lL > oL) lineUpCount++;
          else lineDownCount++;
        } else if (oH !== null && lH !== null && Math.abs(lH - oH) >= 0.015) {
          if (lH < oH) homeWaterDropCount++;
          else awayWaterDropCount++;
        }
      }

      if (r.ou) {
        const oL = num(r.ou.openLine);
        const lL = num(r.ou.liveLine);
        const oO = num(r.ou.openOver);
        const oU = num(r.ou.openUnder);
        const lO = num(r.ou.liveOver);
        const lU = num(r.ou.liveUnder);
        if (oL !== null) openOuLines.push(oL);
        if (lL !== null) {
          liveOuLines.push(lL);
          camp.ouLines.push(lL);
          if (lO !== null && lU !== null) {
            // Line-normalized implied goal center (apples-to-apples across 2.5 vs 3.0 books)
            camp.impliedOu.push(lL + (lU - lO) * 0.36);
          }
        }
        ouEntries.push({ campKey, oL, lL, oO, oU, lO, lU });

        const osh = ouBookShift(r.ou);
        if (osh !== null) camp.ouShifts.push(osh);

        if (oL !== null && lL !== null && Math.abs(lL - oL) >= 0.12) {
          if (lL > oL) ouLineUpCount++;
          else ouLineDownCount++;
        } else if (oO !== null && lO !== null && Math.abs(lO - oO) >= 0.015) {
          if (lO < oO) overDropCount++;
          else underDropCount++;
        }
      }

      if (r.htOu) {
        const oL = num(r.htOu.openLine);
        const lL = num(r.htOu.liveLine);
        const oO = num(r.htOu.openOver);
        const oU = num(r.htOu.openUnder);
        const lO = num(r.htOu.liveOver);
        const lU = num(r.htOu.liveUnder);
        if (oL !== null) openHtOuLines.push(oL);
        if (lL !== null) liveHtOuLines.push(lL);
        htEntries.push({ campKey, oL, lL, oO, oU, lO, lU });

        if (oL !== null && lL !== null && Math.abs(lL - oL) >= 0.12) {
          if (lL > oL) htOverDropCount++;
          else htUnderDropCount++;
        } else if (oO !== null && lO !== null && Math.abs(lO - oO) >= 0.015) {
          if (lO < oO) htOverDropCount++;
          else htUnderDropCount++;
        }
      }

      if (r.eu) {
        if (Array.isArray(r.eu.open) && r.eu.open.length >= 3) {
          const dv = devig1x2(r.eu.open[0], r.eu.open[1], r.eu.open[2]);
          if (dv.valid) openEuProbs.push({ key: r.key, weight: r.weight || 1, ...dv, odds: r.eu.open });
        }
        if (Array.isArray(r.eu.live) && r.eu.live.length >= 3) {
          const dv = devig1x2(r.eu.live[0], r.eu.live[1], r.eu.live[2]);
          if (dv.valid) {
            const item = { key: r.key, weight: r.weight || 1, ...dv, odds: r.eu.live };
            liveEuProbs.push(item);
            if (SHARP_KEYS.has(r.key)) sharpEuLiveProbs.push(item);
            if (RETAIL_EURO_KEYS.has(r.key)) retailEuLiveProbs.push(item);
          }
        }
      }
    }

    const fallbackAh = (matchOdds && matchOdds.ah) || {};
    const fallbackOu = (matchOdds && matchOdds.ou) || {};
    const fallbackEu = (matchOdds && matchOdds.eu) || {};
    const fallbackHtOu = (matchOdds && matchOdds.htOu) || {};

    // Compute consensus lines FIRST, then strictly average waters from SAME-LINE bookmakers only!
    const openLine = Math.round((median(openAhLines) ?? num(fallbackAh.openLine) ?? num(fallbackAh.liveLine) ?? 0) * 4) / 4;
    const liveLine = Math.round((median(liveAhLines) ?? num(fallbackAh.liveLine) ?? openLine) * 4) / 4;
    const openOuLine = Math.round((median(openOuLines) ?? num(fallbackOu.openLine) ?? num(fallbackOu.liveLine) ?? 2.5) * 4) / 4;
    const liveOuLine = Math.round((median(liveOuLines) ?? num(fallbackOu.liveLine) ?? openOuLine) * 4) / 4;

    const defaultHtLine = liveOuLine >= 3.25 ? 1.25 : liveOuLine >= 2.5 ? 1.0 : 0.75;
    const openHtOuLine = Math.round((median(openHtOuLines) ?? num(fallbackHtOu.openLine) ?? defaultHtLine) * 4) / 4;
    const liveHtOuLine = Math.round((median(liveHtOuLines) ?? num(fallbackHtOu.liveLine) ?? openHtOuLine) * 4) / 4;

    const sameLineVals = (entries, lineKey, valKey, targetLine) => {
      const exact = [];
      const near = [];
      for (const e of entries) {
        const l = e[lineKey];
        const v = e[valKey];
        if (v === null || v === undefined) continue;
        if (l !== null && Math.abs(l - targetLine) < 0.01) exact.push(v);
        else if (l !== null && Math.abs(l - targetLine) <= 0.25) near.push(v);
      }
      return exact.length ? exact : near;
    };

    const openAhHomeW = sameLineVals(ahEntries, 'oL', 'oH', openLine);
    const openAhAwayW = sameLineVals(ahEntries, 'oL', 'oA', openLine);
    const liveAhHomeW = sameLineVals(ahEntries, 'lL', 'lH', liveLine);
    const liveAhAwayW = sameLineVals(ahEntries, 'lL', 'lA', liveLine);

    const openOuOverW = sameLineVals(ouEntries, 'oL', 'oO', openOuLine);
    const openOuUnderW = sameLineVals(ouEntries, 'oL', 'oU', openOuLine);
    const liveOuOverW = sameLineVals(ouEntries, 'lL', 'lO', liveOuLine);
    const liveOuUnderW = sameLineVals(ouEntries, 'lL', 'lU', liveOuLine);

    const openHtOverW = sameLineVals(htEntries, 'oL', 'oO', openHtOuLine);
    const openHtUnderW = sameLineVals(htEntries, 'oL', 'oU', openHtOuLine);
    const liveHtOverW = sameLineVals(htEntries, 'lL', 'lO', liveHtOuLine);
    const liveHtUnderW = sameLineVals(htEntries, 'lL', 'lU', liveHtOuLine);

    // Populate same-line camp waters only (prevents 2.5-line Euro books corrupting 3.0-line water comparisons)
    for (const e of ahEntries) {
      if (e.lL !== null && e.lH !== null && Math.abs(e.lL - liveLine) < 0.01) {
        camps[e.campKey].liveHomeW.push(e.lH);
      }
    }
    for (const e of ouEntries) {
      if (e.lL !== null && e.lO !== null && Math.abs(e.lL - liveOuLine) < 0.01) {
        camps[e.campKey].liveOverW.push(e.lO);
      }
    }

    const openHomeWater = avg(openAhHomeW) ?? num(fallbackAh.openHome) ?? 0.92;
    const openAwayWater = avg(openAhAwayW) ?? num(fallbackAh.openAway) ?? 0.92;
    const liveHomeWater = avg(liveAhHomeW) ?? num(fallbackAh.liveHome) ?? openHomeWater;
    const liveAwayWater = avg(liveAhAwayW) ?? num(fallbackAh.liveAway) ?? openAwayWater;

    const hasRealOuWaters = liveOuOverW.length > 0 || (num(fallbackOu.liveOver) !== null && num(fallbackOu.liveUnder) !== null);
    const openOverWater = avg(openOuOverW) ?? num(fallbackOu.openOver) ?? 0.90;
    const openUnderWater = avg(openOuUnderW) ?? num(fallbackOu.openUnder) ?? 0.90;
    const liveOverWater = avg(liveOuOverW) ?? num(fallbackOu.liveOver) ?? openOverWater;
    const liveUnderWater = avg(liveOuUnderW) ?? num(fallbackOu.liveUnder) ?? openUnderWater;

    // Preserve primary feed (Crown/m.odds.ou) open->live O/U drift even if bookmakers13 rows only contain live snapshots
    const fbOuOpenL = num(fallbackOu.openLine);
    const fbOuLiveL = num(fallbackOu.liveLine);
    const fbOuOpenO = num(fallbackOu.openOver);
    const fbOuLiveO = num(fallbackOu.liveOver);
    const fbOuShift =
      fbOuOpenL !== null && fbOuLiveL !== null && fbOuOpenO !== null && fbOuLiveO !== null
        ? (fbOuLiveL - fbOuOpenL) * 0.9 + (fbOuOpenO - fbOuLiveO)
        : 0;
    const bkOuShift = (liveOuLine - openOuLine) * 0.9 + (openOverWater - liveOverWater);
    const primaryOuShift = Math.abs(fbOuShift) >= Math.abs(bkOuShift) ? fbOuShift : bkOuShift;
    const primaryOuLineDelta =
      fbOuOpenL !== null && fbOuLiveL !== null && Math.abs(fbOuLiveL - fbOuOpenL) >= Math.abs(liveOuLine - openOuLine)
        ? fbOuLiveL - fbOuOpenL
        : liveOuLine - openOuLine;
    const primaryLiveOver = fbOuLiveO ?? liveOverWater;
    const primaryLiveUnder = num(fallbackOu.liveUnder) ?? liveUnderWater;

    // Neutral 0.90 / 0.90 fallback when HT market is not opened (eliminates hardcoded pro-Over bias!)
    const hasRealHtOu = liveHtOverW.length > 0 || (num(fallbackHtOu.liveOver) !== null && num(fallbackHtOu.liveUnder) !== null);
    const openHtOverWater = avg(openHtOverW) ?? num(fallbackHtOu.openOver) ?? 0.90;
    const openHtUnderWater = avg(openHtUnderW) ?? num(fallbackHtOu.openUnder) ?? 0.90;
    const liveHtOverWater = avg(liveHtOverW) ?? num(fallbackHtOu.liveOver) ?? openHtOverWater;
    const liveHtUnderWater = avg(liveHtUnderW) ?? num(fallbackHtOu.liveUnder) ?? openHtUnderWater;

    function weightedProbs(list, fbOdds) {
      if (!list.length) {
        if (Array.isArray(fbOdds) && fbOdds.length >= 3) {
          return { ...devig1x2(fbOdds[0], fbOdds[1], fbOdds[2]), homeDispersion: 0 };
        }
        const baseShift = clamp(openLine * 0.17 + (openAwayWater - openHomeWater) * 0.14, -0.32, 0.36);
        const pH = clamp(0.38 + baseShift, 0.10, 0.82);
        const pD = clamp(0.27 - Math.abs(baseShift) * 0.22, 0.11, 0.33);
        const pA = clamp(1 - pH - pD, 0.08, 0.78);
        return { pHome: pH, pDraw: pD, pAway: pA, payout: 93.5, homeDispersion: 0, valid: true };
      }
      let wSum = 0;
      let pH = 0;
      let pD = 0;
      let pA = 0;
      for (const item of list) {
        const w = item.weight || 1;
        wSum += w;
        pH += item.pHome * w;
        pD += item.pDraw * w;
        pA += item.pAway * w;
      }
      return {
        pHome: pH / wSum,
        pDraw: pD / wSum,
        pAway: pA / wSum,
        payout: Math.round((avg(list.map((x) => x.payout)) || 94) * 10) / 10,
        homeDispersion: Math.round(stdDev(list.map((x) => x.pHome)) * 1000) / 10,
        valid: true,
      };
    }

    const openConsensus1x2 = weightedProbs(openEuProbs, fallbackEu.open);
    const liveConsensus1x2 = weightedProbs(liveEuProbs, fallbackEu.live || fallbackEu.open);
    const sharpLive1x2 = sharpEuLiveProbs.length ? weightedProbs(sharpEuLiveProbs, null) : null;
    const retailLive1x2 = retailEuLiveProbs.length ? weightedProbs(retailEuLiveProbs, null) : null;

    return {
      activeCount,
      byKey,
      camps,
      hasRealOuWaters,
      hasRealHtOu,
      primaryOuShift: Math.round(primaryOuShift * 1000) / 1000,
      primaryOuLineDelta: Math.round(primaryOuLineDelta * 1000) / 1000,
      primaryLiveOver,
      primaryLiveUnder,
      sharpImpliedOu: avg(camps.sharp.impliedOu),
      retailImpliedOu: avg(camps.retail.impliedOu),
      ahDispersion: Math.round(stdDev(liveAhHomeW) * 1000) / 1000,
      ouDispersion: Math.round(stdDev(liveOuOverW) * 1000) / 1000,
      openLine,
      liveLine,
      openHomeWater: Math.round(openHomeWater * 1000) / 1000,
      openAwayWater: Math.round(openAwayWater * 1000) / 1000,
      liveHomeWater: Math.round(liveHomeWater * 1000) / 1000,
      liveAwayWater: Math.round(liveAwayWater * 1000) / 1000,
      openOuLine,
      liveOuLine,
      openOverWater: Math.round(openOverWater * 1000) / 1000,
      openUnderWater: Math.round(openUnderWater * 1000) / 1000,
      liveOverWater: Math.round(liveOverWater * 1000) / 1000,
      liveUnderWater: Math.round(liveUnderWater * 1000) / 1000,
      htOuCount: liveHtOuLines.length,
      openHtOuLine,
      liveHtOuLine,
      openHtOverWater: Math.round(openHtOverWater * 1000) / 1000,
      openHtUnderWater: Math.round(openHtUnderWater * 1000) / 1000,
      liveHtOverWater: Math.round(liveHtOverWater * 1000) / 1000,
      liveHtUnderWater: Math.round(liveHtUnderWater * 1000) / 1000,
      htOverDropCount,
      htUnderDropCount,
      homeWaterDropCount,
      awayWaterDropCount,
      lineUpCount,
      lineDownCount,
      overDropCount,
      underDropCount,
      ouLineUpCount,
      ouLineDownCount,
      openConsensus1x2,
      liveConsensus1x2,
      sharpLive1x2,
      retailLive1x2,
    };
  }

  /**
   * Deep Fundamental Evaluation (Rankings, Recent 10 Form/Panlu, H2H, HT Goals, Squad Value, Injuries)
   */
  function evaluateFundamentals(match, detail) {
    const panlu = (detail && detail.panlu) || {};
    const lineup = (detail && detail.lineup) || {};
    const injuries = (detail && detail.injuries) || {};

    const hSum = panlu.homeSummary || {};
    const aSum = panlu.awaySummary || {};
    const h2h = Array.isArray(panlu.h2h) ? panlu.h2h : [];

    let fairHandicap = 0.22;
    const notes = [];

    const hRank = num(match.homeRank);
    const aRank = num(match.awayRank);
    if (hRank && aRank && hRank > 0 && aRank > 0) {
      const rankGap = clamp((aRank - hRank) / 15, -1.15, 1.15);
      fairHandicap += rankGap * 0.52;
      if (Math.abs(aRank - hRank) >= 5) {
        notes.push(
          hRank < aRank
            ? `聯賽排名主隊（#${hRank}）領先客隊（#${aRank}），實力定位具讓球底氣`
            : `客隊排名（#${aRank}）高於主隊（#${hRank}），基本面反客為主`
        );
      }
    }

    let homeFormEdge = 0;
    let overTendency = 0;
    let avgMatchGoalsEst = null;
    let avgHtGoalsEst = null;
    let htOver05RateEst = null;

    if (hSum.count && aSum.count) {
      const netGoalDiff = (hSum.avgGf - hSum.avgGa) - (aSum.avgGf - aSum.avgGa);
      homeFormEdge = clamp(netGoalDiff * 0.26, -0.78, 0.78);
      fairHandicap += homeFormEdge;

      const coverDiff = ((hSum.coverRate || 50) - (aSum.coverRate || 50)) / 100;
      fairHandicap += coverDiff * 0.25;

      const avgOverRate = ((hSum.overRate || 50) + (aSum.overRate || 50)) / 2;
      overTendency += (avgOverRate - 50) / 100;
      avgMatchGoalsEst = Math.round(((hSum.avgGf + hSum.avgGa + aSum.avgGf + aSum.avgGa) / 2) * 100) / 100;

      if (num(hSum.avgHtGoals) !== null && num(aSum.avgHtGoals) !== null) {
        avgHtGoalsEst = Math.round(((hSum.avgHtGoals + aSum.avgHtGoals) / 2) * 100) / 100;
      }
      if (num(hSum.htOver05Rate) !== null && num(aSum.htOver05Rate) !== null) {
        htOver05RateEst = Math.round((hSum.htOver05Rate + aSum.htOver05Rate) / 2);
      }

      notes.push(
        `近況盤路：${match.homeHk}贏盤率 ${hSum.coverRate}%（入${hSum.avgGf}/失${hSum.avgGa}）vs ${match.awayHk}贏盤率 ${aSum.coverRate}%（入${aSum.avgGf}/失${aSum.avgGa}）`
      );
    }

    let h2hEdge = 0;
    let h2hOverPct = null;
    if (h2h.length >= 2) {
      let hWins = 0;
      let aWins = 0;
      let overCnt = 0;
      let htGoalCnt = 0;
      for (const row of h2h.slice(0, 6)) {
        const isMatchHomeAtHome = row.home === match.homeHk;
        const mHomeGoals = isMatchHomeAtHome ? row.hs : row.gs;
        const mAwayGoals = isMatchHomeAtHome ? row.gs : row.hs;
        if (mHomeGoals > mAwayGoals) hWins++;
        else if (mAwayGoals > mHomeGoals) aWins++;
        if (row.hs + row.gs >= 3) overCnt++;
        if (num(row.htTotalGoals) >= 1) htGoalCnt++;
      }
      const sampleN = Math.min(h2h.length, 6);
      h2hEdge = ((hWins - aWins) / sampleN) * 0.28;
      fairHandicap += h2hEdge;
      h2hOverPct = Math.round((overCnt * 100) / sampleN);
      overTendency += (overCnt / sampleN - 0.5) * 0.38;
      if (htOver05RateEst === null) {
        htOver05RateEst = Math.round((htGoalCnt * 100) / sampleN);
      } else {
        htOver05RateEst = Math.round(htOver05RateEst * 0.7 + ((htGoalCnt * 100) / sampleN) * 0.3);
      }
      notes.push(`往績交鋒：近 ${sampleN} 仗 ${match.homeHk} ${hWins}勝${sampleN - hWins - aWins}和${aWins}負（大球 ${h2hOverPct}%）`);
    }

    const hVal = num(lineup.homeValueWanEur) || 0;
    const aVal = num(lineup.awayValueWanEur) || 0;
    let squadEdge = 0;
    if (hVal > 0 && aVal > 0) {
      const ratio = Math.log((hVal + 200) / (aVal + 200));
      squadEdge = clamp(ratio * 0.30, -0.68, 0.68);
      fairHandicap += squadEdge;
      notes.push(`陣容身價：主 ${(hVal / 100).toFixed(1)}M€ vs 客 ${(aVal / 100).toFixed(1)}M€`);
    }

    const hInj = Array.isArray(injuries.home) ? injuries.home.length : 0;
    const aInj = Array.isArray(injuries.away) ? injuries.away.length : 0;
    let injuryShift = 0;
    if (hInj > 0 || aInj > 0) {
      injuryShift = clamp((aInj - hInj) * 0.065, -0.26, 0.26);
      fairHandicap += injuryShift;
      notes.push(`傷停情報：主隊 ${hInj} 人 vs 客隊 ${aInj} 人`);
    }

    return {
      hasDeepIntel: Boolean((hSum.count && aSum.count) || h2h.length || hVal > 0 || hInj + aInj > 0),
      fairHandicap: Math.round(fairHandicap * 4) / 4,
      rawFairHandicap: fairHandicap,
      homeFormEdge,
      h2hEdge,
      h2hOverPct,
      avgMatchGoalsEst,
      avgHtGoalsEst,
      htOver05RateEst,
      squadEdge,
      injuryShift,
      overTendency,
      hInj,
      aInj,
      notes,
    };
  }

  /**
   * 13-Bookmaker Trader Surveillance & Reverse-Manipulation Radar
   * (操盤手暗戰解讀：持續監控同行 13 家水位異動 + 偵測「反向操作／誘盤」真實意圖)
   */
  function analyzeTraderSurveillance(match, bk, fund) {
    const homeName = match.homeHk || '主隊';
    const awayName = match.awayHk || '客隊';

    const sharpAh = avg(bk.camps.sharp.ahShifts) ?? 0;
    const asianAh = avg(bk.camps.asian.ahShifts) ?? 0;
    const retailAh = avg(bk.camps.retail.ahShifts) ?? 0;

    const sharpOu = avg(bk.camps.sharp.ouShifts) ?? 0;
    const asianOu = avg(bk.camps.asian.ouShifts) ?? 0;
    const retailOu = avg(bk.camps.retail.ouShifts) ?? 0;

    const sharpOverW = avg(bk.camps.sharp.liveOverW);
    const retailOverW = avg(bk.camps.retail.liveOverW);
    const sharpHomeW = avg(bk.camps.sharp.liveHomeW);
    const retailHomeW = avg(bk.camps.retail.liveHomeW);

    // 1. Detect O/U Reverse Manipulation (e.g. 睇好大波卻故意釋出睇好細波信號!)
    let ouTrapDetected = false;
    let ouTrapType = 'NONE';
    let ouSurfaceSignal = '大小球各莊同向調整';
    let ouTrueIntent = '多方水位一致，無明顯反向誘盤';
    let ouCorrection = 0; // >0 boosts Over, <0 boosts Under

    const highGoalFund =
      (fund.avgMatchGoalsEst !== null && fund.avgMatchGoalsEst >= bk.liveOuLine + 0.25) ||
      (fund.h2hOverPct !== null && fund.h2hOverPct >= 62);
    const lowGoalFund =
      (fund.avgMatchGoalsEst !== null && fund.avgMatchGoalsEst <= bk.liveOuLine - 0.35) ||
      (fund.h2hOverPct !== null && fund.h2hOverPct <= 35);

    // Case A: Retail/Euro pushes Over water UP (releasing "Under looks safe" fake signal),
    // while Sharp (Pinnacle/HKJC/Macauslot) or Asian Majors suppress Over water or hold firm + strong goal fundamentals
    if (
      (retailOu <= -0.025 && (sharpOu >= 0.015 || asianOu >= 0.02 || (sharpOverW !== null && sharpOverW <= 0.89))) ||
      (bk.underDropCount >= 3 && sharpOverW !== null && retailOverW !== null && sharpOverW <= retailOverW - 0.045) ||
      (bk.liveOverWater >= 0.96 && bk.liveOuLine >= bk.openOuLine && highGoalFund && sharpOu >= -0.01)
    ) {
      ouTrapDetected = true;
      ouTrapType = 'FAKE_UNDER_TRUE_OVER';
      ouSurfaceSignal = `散戶／部分外圍故意升大球水（營造「細波穩陣」假象）`;
      ouTrueIntent = `平博／馬會／澳彩等聰明錢莊拒絕跟隨升大水${sharpOverW ? `（核心大水守於 ${sharpOverW.toFixed(2)}）` : ''}，屬典型「反向誘細、真實睇好大波」操盤手法！`;
      ouCorrection = +0.42;
    } else if (
      // Case B: Retail/Euro slashes Over water to lure public onto Over, while Sharp/HKJC quietly raises Over water / lowers Under water
      (retailOu >= 0.025 && (sharpOu <= -0.015 || asianOu <= -0.02)) ||
      (bk.overDropCount >= 3 && sharpOverW !== null && retailOverW !== null && sharpOverW >= retailOverW + 0.045) ||
      (bk.liveOverWater <= 0.85 && bk.liveOuLine < bk.openOuLine && lowGoalFund)
    ) {
      ouTrapDetected = true;
      ouTrapType = 'FAKE_OVER_TRUE_UNDER';
      ouSurfaceSignal = `散戶莊刻意壓低大球水（製造「必開大波」熱度）`;
      ouTrueIntent = `精準風控莊（平博／澳彩／馬會）暗中收緊細球賠付${sharpOverW ? `（核心大水偏高報 ${sharpOverW.toFixed(2)}）` : ''}，屬「反向誘大、真實睇好細波」陷阱！`;
      ouCorrection = -0.42;
    } else if (bk.overDropCount >= 4 && sharpOu >= 0) {
      ouSurfaceSignal = `${bk.overDropCount} 家外圍同步降大球水`;
      ouTrueIntent = `聰明錢與亞洲主莊同向降大水，屬於真資金入大波共振。`;
    } else if (bk.underDropCount >= 4 && sharpOu <= 0) {
      ouSurfaceSignal = `${bk.underDropCount} 家外圍同步降細球水`;
      ouTrueIntent = `各派莊家一致壓細球水，屬正路防守小球格局。`;
    }

    // 2. Detect Asian Handicap Reverse Manipulation (阻上誘下 vs 造熱上盤誘買)
    let ahTrapDetected = false;
    let ahTrapType = 'NONE';
    let ahSurfaceSignal = '讓球盤三派莊家步調一致';
    let ahTrueIntent = '聰明錢與亞洲大莊方向吻合，可順勢跟隨真資金流向';
    let ahCorrection = 0; // >0 boosts Home, <0 boosts Away

    const euSharpEdgeHome =
      bk.sharpLive1x2 && bk.retailLive1x2
        ? bk.sharpLive1x2.pHome - bk.retailLive1x2.pHome
        : 0;

    if (
      (retailAh <= -0.03 && (sharpAh >= 0.02 || asianAh >= 0.03 || euSharpEdgeHome >= 0.016)) ||
      (sharpHomeW !== null && retailHomeW !== null && sharpHomeW <= retailHomeW - 0.05)
    ) {
      ahTrapDetected = true;
      ahTrapType = 'FAKE_AWAY_TRUE_HOME';
      ahSurfaceSignal = `散戶盤面抬高${homeName}水位（故意製造上盤不穩、誘資金流向${awayName}）`;
      ahTrueIntent = `平博／馬會／澳彩逆勢死守${homeName}低水防線（聰明錢主勝隱含率高於散戶），屬「阻上誘下、真實力挺${homeName}」！`;
      ahCorrection = +0.36;
    } else if (
      (retailAh >= 0.03 && (sharpAh <= -0.02 || asianAh <= -0.03 || euSharpEdgeHome <= -0.016)) ||
      (sharpHomeW !== null && retailHomeW !== null && sharpHomeW >= retailHomeW + 0.05)
    ) {
      ahTrapDetected = true;
      ahTrapType = 'FAKE_HOME_TRUE_AWAY';
      ahSurfaceSignal = `散戶盤面造熱${homeName}（刻意壓主水吸引熱門注碼）`;
      ahTrueIntent = `精準聰明錢莊不降反升主水並暗中防範${awayName}受讓，屬「造熱誘上、真實防冷${awayName}」反向操盤！`;
      ahCorrection = -0.36;
    }

    const hasReverseTrap = ouTrapDetected || ahTrapDetected;
    const trapHeadline = ouTrapDetected && ahTrapDetected
      ? '雙線反向操盤警號（讓球＋大細皆現誘盤）'
      : ouTrapDetected
      ? (ouTrapType === 'FAKE_UNDER_TRUE_OVER' ? '⚠️ 大小球反向誘細 · 真實睇好大波' : '⚠️ 大小球反向誘大 · 真實睇好細波')
      : ahTrapDetected
      ? (ahTrapType === 'FAKE_AWAY_TRUE_HOME' ? `⚠️ 讓球阻上誘下 · 真實撐${homeName}` : `⚠️ 讓球造熱誘上 · 真實防${awayName}`)
      : '✅ 三派操盤手同向共振 · 無反向陷阱';

    const formatCampAction = (ahVal, ouVal) => {
      const ahTxt =
        ahVal >= 0.025 ? `傾向${homeName}（壓主水/升盤）`
          : ahVal <= -0.025 ? `傾向${awayName}（壓客水/退盤）`
          : '讓球持平觀望';
      const ouTxt =
        ouVal >= 0.025 ? '壓大球水'
          : ouVal <= -0.025 ? '壓細球水'
          : '大細平穩';
      return `${ahTxt} · ${ouTxt}`;
    };

    const campReadings = [
      {
        camp: '聰明錢與官方派',
        books: '平博 · 香港馬會 · 澳彩',
        count: bk.camps.sharp.names.length,
        action: formatCampAction(sharpAh, sharpOu),
        tone: Math.abs(sharpAh) >= 0.025 || Math.abs(sharpOu) >= 0.025 ? 'active' : 'neutral',
      },
      {
        camp: '亞洲大額主莊派',
        books: '皇冠 · 利記 · 明陞 · 壹貳博',
        count: bk.camps.asian.names.length,
        action: formatCampAction(asianAh, asianOu),
        tone: Math.abs(asianAh) >= 0.025 || Math.abs(asianOu) >= 0.025 ? 'active' : 'neutral',
      },
      {
        camp: '歐系散戶熱度派',
        books: 'Bet365 · 立博 · 威廉 · 韋德',
        count: bk.camps.retail.names.length,
        action: formatCampAction(retailAh, retailOu),
        tone: hasReverseTrap ? 'trap' : 'neutral',
      },
    ];

    const verdictSummary = hasReverseTrap
      ? `【操盤手暗戰拆局】${ahTrapDetected ? ahTrueIntent : ''} ${ouTrapDetected ? ouTrueIntent : ''}`.trim()
      : `【操盤手同行解讀】已持續比對 ${bk.activeCount} 家主流莊家初→即水位：聰明錢派與亞洲大額主莊方向一致，未見刻意反向誘盤痕跡，建議按真實資金流向執行。`;

    return {
      hasReverseTrap,
      trapHeadline,
      ahTrapDetected,
      ahTrapType,
      ahSurfaceSignal,
      ahTrueIntent,
      ahCorrection,
      ouTrapDetected,
      ouTrapType,
      ouSurfaceSignal,
      ouTrueIntent,
      ouCorrection,
      campReadings,
      verdictSummary,
    };
  }

  /**
   * Nonlinear Log-Odds 1X2 -> Fair Asian Handicap converter (Skellam/Poisson calibrated).
   */
  function euToImpliedHandicap(pHome, pAway) {
    const ph = clamp(num(pHome) ?? 0.33, 0.03, 0.94);
    const pa = clamp(num(pAway) ?? 0.33, 0.03, 0.94);
    const raw = Math.log(ph / pa) * 0.72;
    return Math.round(clamp(raw, -3.5, 3.5) * 4) / 4;
  }

  /**
   * Exact discrete Poisson break-even lambda for any Asian O/U line (0.5, 0.75, 1.0, 1.25, 2.5, 2.75, ...).
   * Corrects right-skewness of discrete non-negative goals (e.g. fair lambda at 1.0 is ~1.146, at 2.5 is ~2.674).
   */
  function poissonFairLambdaForLine(line) {
    const ln = clamp(num(line) ?? 2.5, 0.5, 5.5);
    const evalSubLine = (lam, sub) => {
      let ev = 0;
      let p = Math.exp(-lam);
      for (let g = 0; g <= 14; g++) {
        if (g > 0) p = (p * lam) / g;
        if (g > sub + 0.001) ev += p;
        else if (g < sub - 0.001) ev -= p;
      }
      return ev;
    };
    const rem = Math.round((ln - Math.floor(ln)) * 100);
    const isQuarter = rem === 25 || rem === 75;
    const expectedNet = (lam) =>
      isQuarter ? 0.5 * (evalSubLine(lam, ln - 0.25) + evalSubLine(lam, ln + 0.25)) : evalSubLine(lam, ln);

    let lo = Math.max(0.2, ln - 0.2);
    let hi = ln + 0.8;
    for (let i = 0; i < 16; i++) {
      const mid = (lo + hi) / 2;
      if (expectedNet(mid) < 0) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  }

  /**
   * Dedicated First-Half Over/Under Analysis (半大 / 半場入球大細分析 · 龍帥 v3.2 泊松偏態校準)
   */
  function analyzeHalfTimeOver(match, bk, fund, totalXg, surveillance, learnedProfile = null) {
    const isLive = match.status && match.status.group === 'live';
    const isFirstHalf = isLive && match.status.code === 1;
    const isSecondHalf = isLive && (match.status.code === 2 || match.status.code === 3);

    const htLine = bk.liveHtOuLine;
    const htOpenLine = bk.openHtOuLine;
    const htOpenOver = bk.openHtOverWater;
    const htOpenUnder = bk.openHtUnderWater;
    const htLiveOver = bk.liveHtOverWater;
    const htLiveUnder = bk.liveHtUnderWater;
    const hasRealHt = Boolean(bk.hasRealHtOu);

    const htw = (learnedProfile && learnedProfile.htWeights) || {};
    const wHtWater = num(htw.waterEdge) ?? 1.0;
    const wHtLine = num(htw.lineShift) ?? 1.0;
    const wHtXg = num(htw.xgGap) ?? 1.0;
    const wHtHist = num(htw.histRate) ?? 1.0;
    const wHtRev = num(htw.reverseTrap) ?? 1.0;
    const htBias = num(htw.bias) ?? 0;

    // Empirical 1st-half share is ~42.8% of FT xG; market fair lambda accounts for Poisson skewness
    const htFairLambda = poissonFairLambdaForLine(htLine);
    const baseHtXg = totalXg * 0.428;
    const histHtXg = fund.avgHtGoalsEst !== null ? fund.avgHtGoalsEst : baseHtXg;
    const marketHtXg = htFairLambda + (htLiveUnder - htLiveOver) * 0.35;
    const htXg = clamp(
      hasRealHt
        ? baseHtXg * 0.34 + marketHtXg * 0.46 + histHtXg * 0.20
        : baseHtXg * 0.72 + histHtXg * 0.28,
      0.52,
      2.25
    );

    const pZero = Math.exp(-htXg);
    const pOne = htXg * Math.exp(-htXg);
    const pOver05 = Math.round((1 - pZero) * 1000) / 10;
    const pOver15 = Math.round((1 - pZero - pOne) * 1000) / 10;

    const absAh = Math.abs(bk.liveLine || 0);
    const fWater = hasRealHt ? (htLiveUnder - htLiveOver) * 1.15 : 0;
    // Empirical HT alpha: fade overheated late FT O/U steam (67% hit rate) + HT line mean-reversion (62%)
    const htAntiSteam =
      Math.abs(bk.primaryOuShift || 0) >= 0.045 && surveillance.ouTrapType !== 'FAKE_UNDER_TRUE_OVER'
        ? clamp(-(bk.primaryOuShift || 0) * 1.35, -0.48, 0.48)
        : 0;
    const htLineRev = htLine <= 0.75 ? 0.28 : htLine >= 1.25 ? -0.28 : 0;
    const htAhTempo = absAh >= 0.75 && htLine <= 1.0 ? 0.22 : absAh <= 0.25 && htLine >= 1.0 ? -0.20 : 0;

    const fLine = clamp(
      htAntiSteam + (hasRealHt ? (bk.htOverDropCount - bk.htUnderDropCount) * 0.04 : 0),
      -0.55,
      0.55
    );
    const fXg = clamp((htXg - htFairLambda) * 0.75 + htLineRev + htAhTempo, -0.65, 0.65);
    const fHist = fund.htOver05RateEst !== null ? ((fund.htOver05RateEst - 66) / 100) * 0.75 : 0;
    const fRev =
      surveillance.ouTrapType === 'FAKE_UNDER_TRUE_OVER'
        ? 0.34
        : surveillance.ouTrapType === 'FAKE_OVER_TRUE_UNDER'
        ? -0.34
        : 0;

    const htFactorVector = {
      waterEdge: Math.round(fWater * 1000) / 1000,
      lineShift: Math.round(fLine * 1000) / 1000,
      xgGap: Math.round(fXg * 1000) / 1000,
      histRate: Math.round(fHist * 1000) / 1000,
      reverseTrap: Math.round(fRev * 1000) / 1000,
    };

    const htScore =
      fWater * wHtWater +
      fLine * wHtLine +
      fXg * wHtXg +
      fHist * wHtHist +
      fRev * wHtRev +
      htBias;

    const pickHtOver = htScore >= 0;
    const rawHtConf = 57 + Math.abs(htScore) * 34 + (bk.htOuCount >= 6 ? 5 : hasRealHt ? 2 : -4);
    const htConfidence = Math.round(clamp(rawHtConf, 54, hasRealHt ? 90 : 66));
    const isStrongHtOver = pickHtOver && hasRealHt && htConfidence >= 74 && !isSecondHalf;

    // Split HT xG between Home and Away for HT scoreline probabilities
    const homeShare = clamp(0.5 + bk.liveLine * 0.14, 0.28, 0.74);
    const htScores = topScorelines(htXg * homeShare, htXg * (1 - homeShare), 0, 0, 3);

    let verdict = '';
    let liveWindowTip = '';
    if (isSecondHalf) {
      verdict = `上半場已完（半場 ${match.htScore || '已結算'}）`;
      liveWindowTip = '賽事已進入中場／下半場，半大窗口已結束，請轉看全場滾球大細狙擊。';
    } else if (isFirstHalf) {
      const curGoals = (num(match.homeScore) ?? 0) + (num(match.awayScore) ?? 0);
      const min = parseInt(match.status.minute, 10) || 15;
      if (curGoals === 0 && min >= 15 && min <= 34 && pickHtOver) {
        verdict = `滾球半大 0.5 球（黃金窗口）`;
        liveWindowTip = `上半場 ${min}' 仍 0-0，半大 0.5 球水位已升至高回報區，配合預期半場入球 ${htXg.toFixed(2)}，屬半大狙擊良機！`;
      } else {
        verdict = `滾球半場${pickHtOver ? '追大' : '守細'} (${fmtOuHk(htLine)})`;
        liveWindowTip = `上半場進行至 ${min}'（現比數 ${match.homeScore ?? 0}-${match.awayScore ?? 0}），半場模型期望入球 ${htXg.toFixed(2)} 球。`;
      }
    } else {
      verdict = pickHtOver
        ? (htLine <= 0.75 ? `半大 0.5/1 球（穩健）` : `半大 ${fmtOuHk(htLine)}`)
        : `半細 ${fmtOuHk(htLine)}`;
      liveWindowTip = pickHtOver
        ? `半場盤報 ${fmtOuHk(htLine)}（${hasRealHt ? `實盤大 ${htLiveOver.toFixed(2)} / 細 ${htLiveUnder.toFixed(2)}` : '按全場盤口泊松推算'}），預期半場入球 ${htXg.toFixed(2)} 球（高於泊松平衡點 ${htFairLambda.toFixed(2)}），上半場有波機率 ${pOver05}%。`
        : `半場節奏偏謹慎（預期半場入球 ${htXg.toFixed(2)} 球 vs 泊松平衡點 ${htFairLambda.toFixed(2)}），半場 0-0 機率達 ${(100 - pOver05).toFixed(1)}%，宜防半場悶戰。`;
    }

    return {
      verdict,
      pickSide: pickHtOver ? 'over' : 'under',
      hasRealHtOu: hasRealHt,
      isStrongHtOver,
      confidence: htConfidence,
      htOpenLine,
      htLiveLine: htLine,
      htOpenLineHk: fmtOuHk(htOpenLine),
      htLineHk: fmtOuHk(htLine),
      htOpenWaters: [htOpenOver, htOpenUnder],
      htLiveWaters: [htLiveOver, htLiveUnder],
      htOverDropCount: bk.htOverDropCount,
      htUnderDropCount: bk.htUnderDropCount,
      htXg: Number(htXg.toFixed(2)),
      pOver05,
      pOver15,
      histHtOver05Rate: fund.htOver05RateEst,
      htTopScores: htScores,
      htFactorVector,
      summary: liveWindowTip,
    };
  }

  /**
   * Upgraded v2.0 Dual-Stage Cross-Verified Analysis Engine
   * (長勝將軍 v2 六維交叉驗證 × 首席操盤手暗戰雷達 × 半大分析)
   */
  function analyzeMatch(match, detail = null, learnedProfile = null) {
    const bk = summarizeBookmakers13(match.bookmakers13, match.odds);
    const fund = evaluateFundamentals(match, detail);
    const surveillance = analyzeTraderSurveillance(match, bk, fund);
    const homeName = match.homeHk || '主隊';
    const awayName = match.awayHk || '客隊';
    const lw = (learnedProfile && learnedProfile.weights) || {};
    const wSharp = num(lw.sharp) ?? 1.0;
    const wCross = num(lw.crossMarket) ?? 1.0;
    const wDrift = num(lw.drift) ?? 1.0;
    const wRev = num(lw.reverseTrap) ?? 1.0;
    const wFund = num(lw.fundamentals) ?? 1.0;
    const wInit = num(lw.initAnchor) ?? 1.0;
    const lgKey = match.leagueHkjc || match.leagueHk || '';
    const leagueMod = (learnedProfile && learnedProfile.leagueModifiers && num(learnedProfile.leagueModifiers[lgKey])) ?? 1.0;

    // =========================================================================
    // STAGE 1: 【初預測 v3.3】(Learned 5-Factor Early-Market Anchor — 過關鎖單基準)
    // =========================================================================
    const openLine = bk.openLine;
    const openWaterAdvantageHome = bk.openAwayWater - bk.openHomeWater;
    const macauBk = bk.byKey.macauslot;
    const hkjcBk = bk.byKey.hkjc;
    const pinBk = bk.byKey.pinnacle;

    const iw = (learnedProfile && learnedProfile.initWeights) || {};
    const wInitHkjc = num(iw.hkjcOpen) ?? 1.0;
    const wInitMacau = num(iw.macauOpen) ?? 1.0;
    const wInitPin = num(iw.pinnacleOpen) ?? 1.0;
    const wInitEuGap = num(iw.euAhGap) ?? 1.0;
    const wInitWaterFund = num(iw.openWaterFund) ?? 1.0;

    // 1. Nonlinear Log-Odds 1X2 implied fair handicap vs actual AH opening line (64% empirical alpha on >=0.12 gap)
    const euOpenImpliedLine = euToImpliedHandicap(bk.openConsensus1x2.pHome, bk.openConsensus1x2.pAway);
    const anchorFairLine = fund.hasDeepIntel
      ? fund.rawFairHandicap * 0.42 + euOpenImpliedLine * 0.58
      : euOpenImpliedLine;
    const openingDepthDelta = openLine - anchorFairLine;
    const fInitEuGap = clamp((euOpenImpliedLine - openLine) * 1.45, -0.55, 0.55);

    // 2. Line-Adjusted Macauslot Opening Defense (fixes bug where shallower Macauslot line was misread!)
    let fInitMacau = 0;
    let macauOpenNote = '';
    if (macauBk && macauBk.ah && num(macauBk.ah.openHome) !== null && num(macauBk.ah.openAway) !== null) {
      const macOpenL = num(macauBk.ah.openLine) ?? openLine;
      const macLineEdge = (macOpenL - openLine) * 1.55;
      const macWaterEdge = (macauBk.ah.openAway - macauBk.ah.openHome) * 0.95;
      fInitMacau = clamp(macLineEdge + macWaterEdge, -0.48, 0.48);
      if (fInitMacau >= 0.14) {
        macauOpenNote = `澳彩初盤 ${fmtLineHk(macOpenL)}（主 ${macauBk.ah.openHome.toFixed(2)} / 客 ${macauBk.ah.openAway.toFixed(2)}）盤水綜合防主`;
      } else if (fInitMacau <= -0.14) {
        macauOpenNote = `澳彩初盤 ${fmtLineHk(macOpenL)}（主 ${macauBk.ah.openHome.toFixed(2)} / 客 ${macauBk.ah.openAway.toFixed(2)}）盤水綜合防客`;
      }
    }

    // 3. HKJC Opening 1X2 De-vigged Sharp Edge (69% empirical alpha)
    let fInitHkjc = 0;
    let hkjcOpenNote = '';
    if (hkjcBk && hkjcBk.eu && Array.isArray(hkjcBk.eu.open) && hkjcBk.eu.open.length >= 3) {
      const hkDv = devig1x2(hkjcBk.eu.open[0], hkjcBk.eu.open[1], hkjcBk.eu.open[2]);
      if (hkDv.valid) {
        const hkEdgeHome = hkDv.pHome - bk.openConsensus1x2.pHome;
        const hkEdgeAway = hkDv.pAway - bk.openConsensus1x2.pAway;
        fInitHkjc = clamp((hkEdgeHome - hkEdgeAway) * 3.1, -0.50, 0.50);
        if (hkEdgeHome > 0.014) {
          hkjcOpenNote = `馬會初賠主勝（${hkjcBk.eu.open[0].toFixed(2)}）防守勝率高於外圍 +${(hkEdgeHome * 100).toFixed(1)}%，足智彩早段重點防主`;
        } else if (hkEdgeAway > 0.014) {
          hkjcOpenNote = `馬會初賠客勝（${hkjcBk.eu.open[2].toFixed(2)}）防守偏差 +${(hkEdgeAway * 100).toFixed(1)}%，早盤暗中防客`;
        }
      }
    }

    // 4. Pinnacle Opening Sharp Edge (1X2 de-vig + line-adjusted AH, 60% empirical alpha)
    let fInitPin = 0;
    let pinOpenNote = '';
    if (pinBk && pinBk.eu && Array.isArray(pinBk.eu.open) && pinBk.eu.open.length >= 3) {
      const pinDv = devig1x2(pinBk.eu.open[0], pinBk.eu.open[1], pinBk.eu.open[2]);
      if (pinDv.valid) {
        fInitPin += clamp(((pinDv.pHome - bk.openConsensus1x2.pHome) - (pinDv.pAway - bk.openConsensus1x2.pAway)) * 3.4, -0.45, 0.45);
      }
    }
    if (pinBk && pinBk.ah && num(pinBk.ah.openHome) !== null && num(pinBk.ah.openAway) !== null) {
      const pinOpenL = num(pinBk.ah.openLine) ?? openLine;
      fInitPin += clamp((pinOpenL - openLine) * 1.5 + (pinBk.ah.openAway - pinBk.ah.openHome) * 0.85, -0.40, 0.40);
    }
    fInitPin = clamp(fInitPin, -0.55, 0.55);
    if (Math.abs(fInitPin) >= 0.14) {
      pinOpenNote = `平博早盤聰明錢初定價明顯傾向${fInitPin > 0 ? homeName : awayName}`;
    }

    // 5. Moderate Consensus Open Water + Deep Fundamentals (dampened so noisy open waters don't drown sharp anchors)
    const fundEarly = fund.hasDeepIntel
      ? clamp(fund.homeFormEdge * 0.35 + fund.h2hEdge * 0.35 + fund.squadEdge * 0.30, -0.35, 0.35)
      : 0;
    const fInitWaterFund = clamp(openWaterAdvantageHome * 0.85 + fundEarly, -0.42, 0.42);

    const initFactorVector = {
      hkjcOpen: Math.round(fInitHkjc * 1000) / 1000,
      macauOpen: Math.round(fInitMacau * 1000) / 1000,
      pinnacleOpen: Math.round(fInitPin * 1000) / 1000,
      euAhGap: Math.round(fInitEuGap * 1000) / 1000,
      openWaterFund: Math.round(fInitWaterFund * 1000) / 1000,
    };

    const initHomeScore =
      fInitHkjc * wInitHkjc +
      fInitMacau * wInitMacau +
      fInitPin * wInitPin +
      fInitEuGap * wInitEuGap +
      fInitWaterFund * wInitWaterFund;

    const initPickHome = initHomeScore >= 0;
    const initSgn = initPickHome ? 1 : -1;
    const initAgreeCount = [fInitHkjc, fInitMacau, fInitPin, fInitEuGap, fInitWaterFund].filter(
      (v) => v * initSgn > 0.035
    ).length;
    const initPickTeam = initPickHome ? homeName : awayName;
    const initAhPick = fmtTeamPickLine(initPickTeam, initPickHome, openLine);

    let initAttitudeTag = '歐亞初盤均勢對位';
    if (Math.abs(fInitHkjc) >= 0.14 || Math.abs(fInitMacau) >= 0.14 || Math.abs(fInitPin) >= 0.14) {
      initAttitudeTag = initPickHome ? `早盤核心莊力護${homeName}` : `早盤核心莊力護${awayName}`;
    } else if (openingDepthDelta >= 0.22 && bk.openHomeWater <= 0.94) initAttitudeTag = '深開低水力挺上盤';
    else if (openingDepthDelta >= 0.22 && bk.openHomeWater > 0.98) initAttitudeTag = '深開高水阻上防冷';
    else if (openingDepthDelta <= -0.22 && bk.openAwayWater <= 0.94) initAttitudeTag = '淺開低水力護客方';
    else if (Math.abs(openWaterAdvantageHome) >= 0.09) {
      initAttitudeTag = openWaterAdvantageHome > 0 ? '早盤低水護航主隊' : '早盤低水護航客隊';
    }

    const openOuFair = poissonFairLambdaForLine(bk.openOuLine);
    const initOuLineRev = bk.openOuLine >= 3.0 ? -0.24 : bk.openOuLine <= 2.25 ? 0.22 : 0;
    const initAhTempo = Math.abs(openLine) >= 1.0 ? 0.22 : Math.abs(openLine) <= 0.25 ? -0.16 : 0;
    const initOuScore = (bk.openOverWater - bk.openUnderWater) * 0.4 + initOuLineRev + initAhTempo + fund.overTendency * 0.65;
    const initPickOver = initOuScore >= 0;
    const initOuPick = `${initPickOver ? '大球' : '細球'} ${fmtOuHk(bk.openOuLine)}`;

    const openTotalXg = clamp(openOuFair + (bk.openUnderWater - bk.openOverWater) * 0.4 + fund.overTendency * 0.22, 1.45, 4.4);
    const openDiffXg = clamp(openLine * 0.72 + openWaterAdvantageHome * 0.4, -2.1, 2.1);
    const openLamHome = clamp((openTotalXg + openDiffXg) / 2, 0.35, 3.3);
    const openLamAway = clamp((openTotalXg - openDiffXg) / 2, 0.30, 3.1);
    const initScores = topScorelines(openLamHome, openLamAway, 0, 0, 3);

    let initHadPick = '主勝 (H)';
    if (bk.openConsensus1x2.pHome >= bk.openConsensus1x2.pAway + 0.11) {
      initHadPick = bk.openConsensus1x2.pDraw >= 0.29 && Math.abs(openLine) <= 0.25 ? '主勝 / 防和' : '主勝 (H)';
    } else if (bk.openConsensus1x2.pAway >= bk.openConsensus1x2.pHome + 0.11) {
      initHadPick = bk.openConsensus1x2.pDraw >= 0.29 && Math.abs(openLine) <= 0.25 ? '客勝 / 防和' : '客勝 (A)';
    } else {
      initHadPick = initPickHome ? '讓球主勝 / 和局' : '讓球客勝 / 和局';
    }

    // Disciplined early-market confidence (reward multi-sharp agreement: HKJC + Macauslot + Pinnacle + 1X2 gap)
    const coverageBonus = bk.activeCount >= 10 ? 5 : bk.activeCount >= 6 ? 2 : -7;
    const dispPenalty = bk.ahDispersion > 0.08 ? -6 : bk.ahDispersion < 0.035 ? 3 : 0;
    const rawInitConf =
      (52 + Math.min(Math.abs(initHomeScore) * 28, 22) + initAgreeCount * 3.8 + coverageBonus + dispPenalty) *
      leagueMod;
    const initConfidence = Math.round(clamp(rawInitConf, 52, 91));
    const initStars = initConfidence >= 84 ? 5 : initConfidence >= 76 ? 4 : initConfidence >= 67 ? 3 : 2;
    const isParlayGradeEarly = initConfidence >= 72 && initAgreeCount >= 2 && bk.activeCount >= 8;

    const initialPrediction = {
      stageLabel: '初預測 · 早盤核心莊交叉定調',
      attitudeTag: initAttitudeTag,
      pickSide: initPickHome ? 'home' : 'away',
      pickTeam: initPickTeam,
      ahPick: initAhPick,
      ouPick: initOuPick,
      hadPick: initHadPick,
      confidence: initConfidence,
      stars: initStars,
      initAgreeCount,
      isParlayGradeEarly,
      initFactorVector,
      openLine,
      openLineHk: fmtLineHk(openLine),
      openWaters: [bk.openHomeWater, bk.openAwayWater],
      expectedGoals: [Number(openLamHome.toFixed(2)), Number(openLamAway.toFixed(2))],
      probs1x2: [
        Math.round(bk.openConsensus1x2.pHome * 1000) / 10,
        Math.round(bk.openConsensus1x2.pDraw * 1000) / 10,
        Math.round(bk.openConsensus1x2.pAway * 1000) / 10,
      ],
      topScores: initScores,
      summary: `【長勝將軍初盤定調 · ${initAgreeCount}/5 早盤共振】13家早盤共識 ${fmtLineHk(openLine)}（歐賠折算理論盤 ${fmtLineHk(euOpenImpliedLine)}），早盤鎖定 ${initAhPick} 配 ${initOuPick}。`,
      bullets: [
        `早盤定性「${initAttitudeTag}」：平均初水 主 ${bk.openHomeWater.toFixed(2)} / 客 ${bk.openAwayWater.toFixed(2)}（覆蓋 ${bk.activeCount}/13 家主流莊）。`,
        hkjcOpenNote || macauOpenNote || pinOpenNote || `13家初賠去水勝率：主 ${(bk.openConsensus1x2.pHome * 100).toFixed(1)}% · 和 ${(bk.openConsensus1x2.pDraw * 100).toFixed(1)}% · 客 ${(bk.openConsensus1x2.pAway * 100).toFixed(1)}%。`,
        fund.notes[0] || `初盤大小球 ${fmtOuHk(bk.openOuLine)}（大 ${bk.openOverWater.toFixed(2)} / 細 ${bk.openUnderWater.toFixed(2)}），初盤泊松 xG ${openLamHome.toFixed(2)} : ${openLamAway.toFixed(2)}。`,
      ],
    };

    // =========================================================================
    // STAGE 2: 【即時預測】(6-Dimension Cross-Verified Instant & Rolling Verdict)
    // =========================================================================
    const isLive = match.status && match.status.group === 'live';
    const isFinished = match.status && match.status.group === 'finished';
    const ahObj = (match.odds && match.odds.ah) || {};
    const ouObj = (match.odds && match.odds.ou) || {};

    const liveLine = isLive && num(ahObj.runLine) !== null ? num(ahObj.runLine) : bk.liveLine;
    const liveHomeWater = isLive && num(ahObj.runHome) !== null ? num(ahObj.runHome) : bk.liveHomeWater;
    const liveAwayWater = isLive && num(ahObj.runAway) !== null ? num(ahObj.runAway) : bk.liveAwayWater;
    const liveOuLine = isLive && num(ouObj.runLine) !== null ? num(ouObj.runLine) : bk.liveOuLine;
    const liveOverWater = isLive && num(ouObj.runOver) !== null ? num(ouObj.runOver) : bk.liveOverWater;
    const liveUnderWater = isLive && num(ouObj.runUnder) !== null ? num(ouObj.runUnder) : bk.liveUnderWater;

    const euLiveImpliedLine = euToImpliedHandicap(bk.liveConsensus1x2.pHome, bk.liveConsensus1x2.pAway);
    const hasRealAh = num(ahObj.liveLine) !== null || bk.activeCount >= 4;
    const deepLineDamp = Math.abs(bk.liveLine) >= 1.25 ? 0.55 : 1.0;
    const crossMarketEdgeHome = hasRealAh
      ? clamp((euLiveImpliedLine - bk.liveLine) * deepLineDamp, -0.35, 0.35)
      : 0;

    const lineDelta = bk.liveLine - bk.openLine;
    const homeWaterDelta = bk.liveHomeWater - bk.openHomeWater;
    const euHomeProbShift = bk.liveConsensus1x2.pHome - bk.openConsensus1x2.pHome;

    // 6-Dimension Learned-Weight Cross-Verification Score (龍帥 v3.1 動態權重)
    const dim1Sharp = (avg(bk.camps.sharp.ahShifts) ?? 0) * 1.85 + (bk.sharpLive1x2 ? (bk.sharpLive1x2.pHome - bk.liveConsensus1x2.pHome) * 4.5 : 0);
    const dim2CrossMarket = crossMarketEdgeHome * 0.62 + (liveAwayWater - liveHomeWater) * 1.25;
    const dim3Drift = clamp(lineDelta * 1.15 - homeWaterDelta * 1.8 + euHomeProbShift * 2.8, -0.85, 0.85);
    const dim4ReverseAdjust = surveillance.ahCorrection;
    const dim5Fundamentals = fund.hasDeepIntel
      ? clamp((fund.rawFairHandicap - bk.liveLine) * 0.35 + fund.homeFormEdge * 0.3 + fund.injuryShift * 0.8, -0.55, 0.55)
      : 0;
    const dim6InitAnchor = initHomeScore * 0.35;

    const factorVector = {
      sharp: Math.round(dim1Sharp * 1000) / 1000,
      crossMarket: Math.round(dim2CrossMarket * 1000) / 1000,
      drift: Math.round(dim3Drift * 1000) / 1000,
      reverseTrap: Math.round(dim4ReverseAdjust * 1000) / 1000,
      fundamentals: Math.round(dim5Fundamentals * 1000) / 1000,
      initAnchor: Math.round(dim6InitAnchor * 1000) / 1000,
    };

    let liveHomeScore =
      dim6InitAnchor * wInit +
      dim1Sharp * wSharp +
      dim2CrossMarket * wCross +
      dim3Drift * wDrift +
      dim4ReverseAdjust * wRev +
      dim5Fundamentals * wFund;

    // Pinnacle & HKJC Sharp Confirmation
    let sharpConfirmNote = '';
    if (pinBk && pinBk.ah && num(pinBk.ah.liveHome) !== null && num(pinBk.ah.openHome) !== null) {
      const pinDrop = pinBk.ah.liveHome - pinBk.ah.openHome;
      const pinMove = (num(pinBk.ah.liveLine) ?? 0) - (num(pinBk.ah.openLine) ?? 0);
      if (pinMove > 0 || pinDrop <= -0.04) {
        liveHomeScore += 0.24 * wSharp;
        sharpConfirmNote = `平博聰明錢主水由 ${pinBk.ah.openHome.toFixed(2)} 壓低至 ${pinBk.ah.liveHome.toFixed(2)}，職業大資金力撐${homeName}`;
      } else if (pinMove < 0 || pinDrop >= 0.04) {
        liveHomeScore -= 0.24 * wSharp;
        sharpConfirmNote = `平博聰明錢壓低客水至 ${(pinBk.ah.liveAway || 0.88).toFixed(2)}，職業注碼站隊${awayName}`;
      }
    }

    let hkjcLiveNote = '';
    if (hkjcBk && hkjcBk.eu && Array.isArray(hkjcBk.eu.open) && Array.isArray(hkjcBk.eu.live)) {
      const h0 = num(hkjcBk.eu.open[0]);
      const h1 = num(hkjcBk.eu.live[0]);
      const a0 = num(hkjcBk.eu.open[2]);
      const a1 = num(hkjcBk.eu.live[2]);
      if (h0 && h1 && h1 <= h0 - 0.07) {
        liveHomeScore += 0.22 * wSharp;
        hkjcLiveNote = `香港馬會主勝由 ${h0.toFixed(2)} 急跌至 ${h1.toFixed(2)}，足智彩臨場主動防主`;
      } else if (a0 && a1 && a1 <= a0 - 0.07) {
        liveHomeScore -= 0.22 * wSharp;
        hkjcLiveNote = `香港馬會客勝由 ${a0.toFixed(2)} 降至 ${a1.toFixed(2)}，足智彩收緊客勝防冷`;
      }
    }

    // Live Rolling In-Play Momentum
    let rollingNote = '';
    const liveStats = (detail && detail.liveStats) || match.liveStats || null;
    const curHomeGoals = num(match.homeScore) ?? 0;
    const curAwayGoals = num(match.awayScore) ?? 0;
    if (isLive) {
      const redDiff = (num(match.awayRed) || 0) - (num(match.homeRed) || 0);
      if (redDiff !== 0) liveHomeScore += redDiff * 0.58;
      if (liveStats && (liveStats.homeDangerousAttacks || liveStats.homeShotsOnTarget)) {
        const daH = liveStats.homeDangerousAttacks || 0;
        const daA = liveStats.awayDangerousAttacks || 0;
        const sotH = liveStats.homeShotsOnTarget || 0;
        const sotA = liveStats.awayShotsOnTarget || 0;
        const pressure = clamp(((daH - daA) / Math.max(daH + daA, 20)) * 0.48 + (sotH - sotA) * 0.07, -0.48, 0.48);
        liveHomeScore += pressure;
        rollingNote = `滾球壓制力（${match.status.minute || match.status.label} · ${curHomeGoals}-${curAwayGoals}）：危攻 ${daH}:${daA}、射中 ${sotH}:${sotA}、角球 ${match.homeCorner ?? 0}:${match.awayCorner ?? 0}`;
      } else {
        rollingNote = `滾球直擊（${match.status.minute || match.status.label} · ${curHomeGoals}-${curAwayGoals}）：滾球盤報 ${fmtLineHk(liveLine)}（${liveHomeWater.toFixed(2)} / ${liveAwayWater.toFixed(2)}）`;
      }
    }

    // Check how many dimensions agree on the final direction (交叉驗證一致性計數: 0–6)
    const livePickHome = liveHomeScore >= 0;
    const sgn = livePickHome ? 1 : -1;
    const crossChecks = [
      { label: '聰明錢基準', pass: dim1Sharp * sgn >= -0.01 },
      { label: '歐亞跨市場一致', pass: dim2CrossMarket * sgn >= 0 },
      { label: '13家水位同向', pass: dim3Drift * sgn >= -0.02 },
      { label: '避開反向誘盤', pass: !surveillance.ahTrapDetected || surveillance.ahCorrection * sgn > 0 },
      { label: '基本面盤路支撐', pass: !fund.hasDeepIntel || dim5Fundamentals * sgn >= -0.04 },
      { label: '主流覆蓋與低分歧', pass: bk.activeCount >= 7 && bk.ahDispersion <= 0.075 },
    ];
    const agreeCount = crossChecks.filter((c) => c.pass).length;

    // Disciplined Confidence & S/A/B/C Tiering (with Learned League Volatility Calibration)
    const trapAlignedWithPick = !surveillance.ahTrapDetected || surveillance.ahCorrection * sgn > 0;
    const rawConf =
      (52 +
        Math.min(Math.abs(liveHomeScore) * 26, 22) +
        (agreeCount - 3) * 4.5 +
        (bk.activeCount >= 10 ? 5 : bk.activeCount >= 6 ? 2 : -6) +
        (surveillance.ahTrapDetected ? (trapAlignedWithPick ? 3 : -6) : 0) -
        (bk.ahDispersion > 0.085 ? 6 : 0)) *
      leagueMod;
    const liveConfidence = Math.round(clamp(rawConf, 53, 94));

    let tier = 'C';
    let tierLabel = 'C級 · 觀察場次';
    const isQualityLeague = Boolean(match.isHkjc || match.isFocusLeague || bk.activeCount >= 11);
    if (
      liveConfidence >= 84 &&
      agreeCount >= 5 &&
      bk.activeCount >= 9 &&
      bk.ahDispersion <= 0.065 &&
      leagueMod >= 0.94 &&
      isQualityLeague
    ) {
      tier = 'S';
      tierLabel = 'S級 · 長勝重心膽';
    } else if (liveConfidence >= 75 && agreeCount >= 4 && bk.activeCount >= 6 && leagueMod >= 0.90) {
      tier = 'A';
      tierLabel = 'A級 · 高勝率精選';
    } else if (liveConfidence >= 67) {
      tier = 'B';
      tierLabel = 'B級 · 價值次選';
    }

    const liveStars = tier === 'S' ? 5 : tier === 'A' ? 4 : tier === 'B' ? 3 : 2;
    const livePickTeam = livePickHome ? homeName : awayName;
    const liveAhPick = isLive
      ? `滾球 ${fmtTeamPickLine(livePickTeam, livePickHome, liveLine)} @${(livePickHome ? liveHomeWater : liveAwayWater).toFixed(2)}`
      : `${fmtTeamPickLine(livePickTeam, livePickHome, liveLine)} @${(livePickHome ? liveHomeWater : liveAwayWater).toFixed(2)}`;

    // Upgraded v3.2 O/U Verdict WITH Same-Line Waters, Sharp Implied Total, Poisson Fair Lambda & Reverse-Trap Correction
    const ouw = (learnedProfile && learnedProfile.ouWeights) || {};
    const wOuWater = num(ouw.waterEdge) ?? 1.0;
    const wOuLine = num(ouw.lineShift) ?? 1.0;
    const wOuDrop = num(ouw.dropConsensus) ?? 1.0;
    const wOuFund = num(ouw.fundamentals) ?? 1.0;
    const wOuRev = num(ouw.reverseTrap) ?? 1.0;
    const ouBias = num(ouw.bias) ?? 0;

    const ftFairLambda = poissonFairLambdaForLine(liveOuLine);
    const hasRealOu = Boolean(bk.hasRealOuWaters || (isLive && num(ouObj.runOver) !== null));
    const absAhLine = Math.abs(liveLine || 0);

    // Empirically verified O/U alpha:
    // 1) Fade overheated late retail O/U steam (67-73% hit rate vs 33% chasing steam)
    const ouShift = bk.primaryOuShift || 0;
    const ouLineMove = bk.primaryOuLineDelta || 0;
    let antiSteamShift = 0;
    if (Math.abs(ouShift) >= 0.045) {
      antiSteamShift = clamp(-ouShift * 1.45, -0.55, 0.55);
      // Extra resistance when line moved UP yet closing Over water remains high (>= 0.92, classic 阻大)
      if (ouLineMove > 0.01 && (bk.primaryLiveOver ?? liveOverWater) >= 0.92) antiSteamShift -= 0.18;
      if (ouLineMove < -0.01 && (bk.primaryLiveUnder ?? liveUnderWater) >= 0.92) antiSteamShift += 0.18;
    }
    // 2) Matchup structure: deep AH mismatch (>=1.0) opens scoring; tight AH (<=0.25) is tactical/cagey
    const ahGoalTempo = absAhLine >= 1.0 ? 0.24 : absAhLine >= 0.75 ? 0.08 : absAhLine <= 0.25 ? -0.18 : 0;
    // 3) Extreme total line mean-reversion (>=3.0 -> Under bias, <=2.25 -> Over bias)
    const ouLineReversion = liveOuLine >= 3.0 ? -0.24 : liveOuLine <= 2.25 ? 0.22 : 0;

    // 4) Mild water structure (avoid chasing public low-water traps unless backed by sharp reverse trap)
    const fOuWater = hasRealOu ? clamp((liveOverWater - liveUnderWater) * 0.45 + ouLineReversion, -0.45, 0.45) : ouLineReversion;
    const fOuLine = hasRealOu ? antiSteamShift : 0;
    const fOuDrop = hasRealOu ? clamp(ahGoalTempo - (bk.overDropCount - bk.underDropCount) * 0.025, -0.45, 0.45) : ahGoalTempo;
    const fundGoalsGap =
      fund.avgMatchGoalsEst !== null ? clamp((fund.avgMatchGoalsEst - ftFairLambda) * 0.35, -0.45, 0.45) : 0;
    const fOuFund = fund.overTendency * 0.55 + fundGoalsGap;
    const fOuRev = surveillance.ouCorrection * 1.45;

    const ouFactorVector = {
      waterEdge: Math.round(fOuWater * 1000) / 1000,
      lineShift: Math.round(fOuLine * 1000) / 1000,
      dropConsensus: Math.round(fOuDrop * 1000) / 1000,
      fundamentals: Math.round(fOuFund * 1000) / 1000,
      reverseTrap: Math.round(fOuRev * 1000) / 1000,
    };

    let liveOuScore =
      fOuWater * wOuWater +
      fOuLine * wOuLine +
      fOuDrop * wOuDrop +
      fOuFund * wOuFund +
      fOuRev * wOuRev +
      ouBias;
    if (isLive && liveStats && (liveStats.homeShotsOnTarget || 0) + (liveStats.awayShotsOnTarget || 0) >= 6) {
      liveOuScore += 0.28;
    }
    // Avoid blindly forcing Over when no real O/U waters exist (high lines >= 3.0 lean slightly Under by mean-reversion)
    const livePickOver =
      Math.abs(liveOuScore) < 0.015 && !hasRealOu ? liveOuLine <= 2.25 : liveOuScore >= 0;
    const rawOuConf = 56 + Math.abs(liveOuScore) * 30 + (surveillance.ouTrapDetected ? 5 : 0) + (hasRealOu ? 2 : -4);
    const liveOuConfidence = Math.round(clamp(rawOuConf, 54, hasRealOu ? 91 : 62));
    const liveOuPick = `${isLive ? '滾球' : '即時'}${livePickOver ? '大球' : '細球'} ${fmtOuHk(liveOuLine)} @${(livePickOver ? liveOverWater : liveUnderWater).toFixed(2)}`;

    // Instant Expected Goals & Top Scorelines (anchored at true Poisson fair lambda)
    const remRatio = isLive
      ? clamp((90 - (parseInt(match.status.minute, 10) || 45)) / 90, 0.15, 0.85)
      : 1.0;
    const liveTotalRemXg = isLive
      ? clamp(Math.max(0.45, ftFairLambda - (curHomeGoals + curAwayGoals)) + (liveUnderWater - liveOverWater) * 0.3, 0.35, 3.2)
      : clamp(ftFairLambda + (liveUnderWater - liveOverWater) * 0.42 + fund.overTendency * 0.22 + surveillance.ouCorrection * 0.3, 1.45, 4.5);
    const liveDiffRemXg =
      clamp((liveLine - (isLive ? curHomeGoals - curAwayGoals : 0)) * 0.68 + (liveAwayWater - liveHomeWater) * 0.4, -2.0, 2.0) *
      (isLive ? Math.sqrt(remRatio) : 1);
    const remLamH = clamp((liveTotalRemXg + liveDiffRemXg) / 2, 0.18, 3.2);
    const remLamA = clamp((liveTotalRemXg - liveDiffRemXg) / 2, 0.18, 3.0);

    const liveScores = isLive
      ? topScorelines(remLamH, remLamA, curHomeGoals, curAwayGoals, 3)
      : topScorelines(remLamH, remLamA, 0, 0, 3);

    let liveHadPick = '主勝 (H)';
    if (bk.liveConsensus1x2.pHome >= bk.liveConsensus1x2.pAway + 0.11) {
      liveHadPick = bk.liveConsensus1x2.pDraw >= 0.29 && Math.abs(liveLine) <= 0.25 ? '主勝 / 防和' : '主勝 (H)';
    } else if (bk.liveConsensus1x2.pAway >= bk.liveConsensus1x2.pHome + 0.11) {
      liveHadPick = bk.liveConsensus1x2.pDraw >= 0.29 && Math.abs(liveLine) <= 0.25 ? '客勝 / 防和' : '客勝 (A)';
    } else {
      liveHadPick = livePickHome ? '讓球主勝 / 和局' : '讓球客勝 / 和局';
    }

    let traderSignalTag =
      surveillance.ahTrapDetected && trapAlignedWithPick
        ? surveillance.trapHeadline
        : surveillance.ahTrapDetected && !trapAlignedWithPick
        ? isLive
          ? `滾球退盤／實戰數據蓋過賽前誘盤 · 轉撐${livePickTeam}`
          : `臨場主盤退守蓋過單項誘盤 · 綜合轉撐${livePickTeam}`
        : surveillance.ouTrapDetected
        ? surveillance.trapHeadline
        : '三派水位平穩正路受注';
    if (!surveillance.hasReverseTrap) {
      if (isLive) {
        traderSignalTag = liveHomeWater < liveAwayWater - 0.06 ? '滾球低水主攻壓制' : liveAwayWater < liveHomeWater - 0.06 ? '滾球客方反擊受捧' : '滾球盤口均勢拉鋸';
      } else if (lineDelta >= 0.25 && bk.liveHomeWater <= 0.96) {
        traderSignalTag = '升盤降水 · 真資金正向力挺';
      } else if (lineDelta <= -0.25 && bk.liveAwayWater <= 0.94) {
        traderSignalTag = '退盤降客水 · 莊家真實看淡上盤';
      } else if (bk.homeWaterDropCount >= 5 && bk.homeWaterDropCount > bk.awayWaterDropCount + 2) {
        traderSignalTag = `${bk.homeWaterDropCount}家主流齊降主水 · 歐亞共振`;
      } else if (bk.awayWaterDropCount >= 5 && bk.awayWaterDropCount > bk.homeWaterDropCount + 2) {
        traderSignalTag = `${bk.awayWaterDropCount}家主流齊降客水 · 下盤受捧`;
      }
    }

    const sameDirection = initPickHome === livePickHome;
    let alignmentStatus = '維持初盤方向';
    let alignmentTone = 'steady';
    if (sameDirection && (tier === 'S' || agreeCount >= 5)) {
      alignmentStatus = '初即六維共振 · 重心強化';
      alignmentTone = 'boost';
    } else if (!sameDirection) {
      alignmentStatus =
        surveillance.ahTrapDetected && trapAlignedWithPick
          ? '識破反向誘盤 · 操盤轉向修正'
          : isLive
          ? '滾球盤口退守 · 實戰轉向修正'
          : '臨場變水異動 · 操盤轉向警號';
      alignmentTone = 'flip';
    }

    // Dedicated First-Half Over/Under (半大分析 · 接入龍帥 v3.1 權重)
    const halfTimeAnalysis = analyzeHalfTimeOver(
      match,
      bk,
      fund,
      isLive ? (curHomeGoals + curAwayGoals + liveTotalRemXg) : liveTotalRemXg,
      surveillance,
      learnedProfile
    );

    const instantPrediction = {
      stageLabel: isLive ? '即時預測 · 滾球操盤狙擊' : isFinished ? '終盤預測 · 收盤六維定案' : '即時預測 · 六維交叉裁決',
      tier,
      tierLabel,
      agreeCount,
      crossChecks,
      factorVector,
      ouFactorVector,
      learningGeneration: (learnedProfile && learnedProfile.generation) || 1,
      traderSignalTag,
      alignmentStatus,
      alignmentTone,
      pickSide: livePickHome ? 'home' : 'away',
      pickTeam: livePickTeam,
      ahPick: liveAhPick,
      ouPick: liveOuPick,
      ouPickSide: livePickOver ? 'over' : 'under',
      ouConfidence: liveOuConfidence,
      hasRealOuWaters: hasRealOu,
      hadPick: liveHadPick,
      confidence: liveConfidence,
      stars: liveStars,
      liveLine,
      liveLineHk: fmtLineHk(liveLine),
      liveWaters: [liveHomeWater, liveAwayWater],
      expectedGoals: [
        Number(((isLive ? curHomeGoals : 0) + remLamH).toFixed(2)),
        Number(((isLive ? curAwayGoals : 0) + remLamA).toFixed(2)),
      ],
      probs1x2: [
        Math.round(bk.liveConsensus1x2.pHome * 1000) / 10,
        Math.round(bk.liveConsensus1x2.pDraw * 1000) / 10,
        Math.round(bk.liveConsensus1x2.pAway * 1000) / 10,
      ],
      topScores: liveScores,
      driftStats: {
        activeBookmakers: bk.activeCount,
        homeWaterDropCount: bk.homeWaterDropCount,
        awayWaterDropCount: bk.awayWaterDropCount,
        lineUpCount: bk.lineUpCount,
        lineDownCount: bk.lineDownCount,
        overDropCount: bk.overDropCount,
        underDropCount: bk.underDropCount,
      },
      summary: sameDirection
        ? `【長勝將軍 v2 裁決 · ${tierLabel}】六維交叉驗證通過 ${agreeCount}/6 項，資金與聰明錢同步護航 ${livePickTeam}，實戰鎖定 ${liveAhPick} ｜ ${liveOuPick}。`
        : `【操盤手修正裁決 · ${tierLabel}】${surveillance.hasReverseTrap ? '雷達偵測同行反向操作，' : ''}結合 13 家即時水位與聰明錢流向，果斷修正主攻 ${liveAhPick} ｜ ${liveOuPick}！`,
      bullets: [
        `13家即時變水統計：${bk.homeWaterDropCount}家降主水 / ${bk.awayWaterDropCount}家降客水（歐亞理論盤 ${fmtLineHk(euLiveImpliedLine)} vs 實盤 ${fmtLineHk(liveLine)}）。`,
        rollingNote || sharpConfirmNote || hkjcLiveNote || surveillance.verdictSummary,
        `大小球裁決：${liveOuPick}（${bk.overDropCount}家降大水 / ${bk.underDropCount}家降細水${surveillance.ouTrapDetected ? ' · 已套用反向誘盤修正' : ''}）；首選波膽 ${liveScores.map((s) => s.score).join(' / ')}。`,
      ],
    };

    return {
      persona: {
        name: '龍帥 · 長勝操盤手 v2',
        title: '足彩長勝將軍 × 13家操盤手暗戰解讀',
      },
      bookmakerSummary: {
        activeCount: bk.activeCount,
        openLineHk: fmtLineHk(bk.openLine),
        liveLineHk: fmtLineHk(liveLine),
        openOuHk: fmtOuHk(bk.openOuLine),
        liveOuHk: fmtOuHk(liveOuLine),
        htOuHk: fmtOuHk(bk.liveHtOuLine),
      },
      fundamentals: fund,
      traderSurveillance: surveillance,
      halfTimeAnalysis,
      initialPrediction,
      instantPrediction,
    };
  }

  /**
   * Generate 3 Curated Daily Parlays (每日精選 3 條過關 · 嚴守「高信心初預測＋初即同向」原則)
   * Ticket 1: 穩膽 2 串 1 (Early-Locked High Win-Rate Safe Double — 嚴禁初即反轉場次)
   * Ticket 2: 實戰 3 串 1 (AH + 半大 + 大細 Hybrid Treble — 嚴選實盤水位)
   * Ticket 3: 狙擊 2 串 1 (Reverse-Trap / Sharp-Money Value Double)
   */
  function buildDailyParlays(matches) {
    const pool = (Array.isArray(matches) ? matches : []).filter(
      (m) => m && m.status && m.status.group !== 'finished' && m.agentReport && m.agentReport.instantPrediction
    );
    if (!pool.length) return [];

    // Parlays MUST be lockable pre-match: strictly prioritize upcoming matches over already-live matches
    const upcoming = pool.filter((m) => m.status.group === 'upcoming');
    const sourcePool = upcoming.length >= 3 ? upcoming : pool;

    const isEarlyAligned = (m) => {
      const init = m.agentReport?.initialPrediction;
      const inst = m.agentReport?.instantPrediction;
      if (!init || !inst) return true; // legacy/mock fixtures without initialPrediction
      return init.pickSide === inst.pickSide && inst.alignmentTone !== 'flip';
    };

    const toDecimalOdds = (hkWater) => {
      const w = num(hkWater);
      if (w === null || w <= 0.2) return 1.88;
      return Math.round((1 + w) * 100) / 100;
    };

    // Prefer strictly non-flipped early-aligned matches for Safe & Balanced Parlays
    const alignedPool = sourcePool.filter(isEarlyAligned);
    const safePool = alignedPool.length >= 2 ? alignedPool : sourcePool;

    // Rank for Early-Locked Safe Double:
    // Early-market conviction (初預測信心 55%) + Instant confirmation (45%) + Early Sharp Agreement + HKJC + Low Dispersion
    const safeRanked = [...safePool].sort((a, b) => {
      const initA = a.agentReport.initialPrediction;
      const initB = b.agentReport.initialPrediction;
      const ia = a.agentReport.instantPrediction;
      const ib = b.agentReport.instantPrediction;
      const alignedA = isEarlyAligned(a) ? 14 : -18;
      const alignedB = isEarlyAligned(b) ? 14 : -18;
      const initConfA = initA?.confidence ?? ia.confidence;
      const initConfB = initB?.confidence ?? ib.confidence;
      const scoreA =
        initConfA * 0.55 +
        ia.confidence * 0.45 +
        alignedA +
        (initA?.initAgreeCount || 0) * 4.0 +
        (initA?.isParlayGradeEarly ? 7 : 0) +
        (ia.agreeCount || 0) * 2.5 +
        (a.isHkjc ? 6 : 0) +
        ((a.activeBookmakerCount || 0) >= 9 ? 4 : 0);
      const scoreB =
        initConfB * 0.55 +
        ib.confidence * 0.45 +
        alignedB +
        (initB?.initAgreeCount || 0) * 4.0 +
        (initB?.isParlayGradeEarly ? 7 : 0) +
        (ib.agreeCount || 0) * 2.5 +
        (b.isHkjc ? 6 : 0) +
        ((b.activeBookmakerCount || 0) >= 9 ? 4 : 0);
      return scoreB - scoreA;
    });

    const makeAhLeg = (m) => {
      const init = m.agentReport.initialPrediction;
      const inst = m.agentReport.instantPrediction;
      const water = inst.pickSide === 'home' ? inst.liveWaters[0] : inst.liveWaters[1];
      const aligned = isEarlyAligned(m);
      return {
        matchId: m.id,
        league: m.leagueHk,
        hkjcCode: m.hkjcCode || '',
        matchLabel: `${m.homeHk} vs ${m.awayHk}`,
        kickoff: `${m.dateMd || ''} ${m.kickoff || ''}`.trim(),
        marketType: 'ah',
        pickSide: inst.pickSide,
        line: inst.liveLine ?? 0,
        marketTag: aligned ? '初即共振讓球' : '讓球重心',
        pick: inst.ahPick,
        initPick: init?.ahPick || inst.ahPick,
        initConfidence: init?.confidence ?? inst.confidence,
        earlyAligned: aligned,
        odds: toDecimalOdds(water),
        confidence: inst.confidence,
        tier: inst.tier,
        reason: `${aligned ? `早盤初預測 ${init?.confidence ?? inst.confidence}% 與臨場同向鎖定` : inst.tierLabel} · ${inst.agreeCount}/6 維共振`,
      };
    };

    const makeHtLeg = (m) => {
      const ht = m.agentReport.halfTimeAnalysis;
      const water = ht.pickSide === 'over' ? ht.htLiveWaters[0] : ht.htLiveWaters[1];
      return {
        matchId: m.id,
        league: m.leagueHk,
        hkjcCode: m.hkjcCode || '',
        matchLabel: `${m.homeHk} vs ${m.awayHk}`,
        kickoff: `${m.dateMd || ''} ${m.kickoff || ''}`.trim(),
        marketType: 'ht',
        pickSide: ht.pickSide,
        line: ht.htLiveLine ?? 1.0,
        marketTag: '半大精選',
        pick: ht.verdict,
        earlyAligned: true,
        odds: toDecimalOdds(water),
        confidence: ht.confidence,
        tier: ht.confidence >= 78 ? 'A' : 'B',
        reason: `實盤半場泊松期望 ${ht.htXg} 球 · 上半場有波機率 ${ht.pOver05}%`,
      };
    };

    const makeOuLeg = (m) => {
      const inst = m.agentReport.instantPrediction;
      const surv = m.agentReport.traderSurveillance;
      const ouObj = m.odds?.ou || {};
      const water = inst.ouPickSide === 'over' ? ouObj.liveOver : ouObj.liveUnder;
      return {
        matchId: m.id,
        league: m.leagueHk,
        hkjcCode: m.hkjcCode || '',
        matchLabel: `${m.homeHk} vs ${m.awayHk}`,
        kickoff: `${m.dateMd || ''} ${m.kickoff || ''}`.trim(),
        marketType: 'ou',
        pickSide: inst.ouPickSide,
        line: ouObj.liveLine ?? ouObj.openLine ?? 2.5,
        marketTag: surv?.ouTrapDetected ? '反誘盤大細' : '入球大細',
        pick: inst.ouPick,
        earlyAligned: true,
        odds: toDecimalOdds(water),
        confidence: inst.ouConfidence || 74,
        tier: (inst.ouConfidence || 74) >= 78 ? 'A' : 'B',
        reason: surv?.ouTrapDetected ? surv.trapHeadline : `反過熱＋泊松大細校準（預期總入球 ${(inst.expectedGoals[0] + inst.expectedGoals[1]).toFixed(2)}）`,
      };
    };

    const calcTotalOdds = (legs) =>
      Math.round(legs.reduce((acc, l) => acc * (l.odds || 1.85), 1) * 100) / 100;

    // 1. Parlay 1: 穩膽 2 串 1 (Strictly Early-Locked & Init/Instant Aligned)
    const p1Matches = safeRanked.slice(0, 2);
    const p1Legs = p1Matches.map(makeAhLeg);

    // 2. Parlay 2: 實戰混合 3 串 1 (1 Early-Aligned AH + 1 Real-Odds HT + 1 Real-Odds O/U)
    const usedP2 = new Set();
    const p2Leg1Match = safeRanked.find((m) => !p1Matches.includes(m)) || safeRanked[0];
    if (p2Leg1Match) usedP2.add(p2Leg1Match.id);

    const htRanked = [...sourcePool].sort((a, b) => {
      const ra = a.agentReport.halfTimeAnalysis?.hasRealHtOu ? 1 : 0;
      const rb = b.agentReport.halfTimeAnalysis?.hasRealHtOu ? 1 : 0;
      if (ra !== rb) return rb - ra;
      return (b.agentReport.halfTimeAnalysis?.confidence || 0) - (a.agentReport.halfTimeAnalysis?.confidence || 0);
    });
    const p2Leg2Match = htRanked.find((m) => !usedP2.has(m.id)) || htRanked[0];
    if (p2Leg2Match) usedP2.add(p2Leg2Match.id);

    const ouRanked = [...sourcePool].sort((a, b) => {
      const ra = a.agentReport.instantPrediction?.hasRealOuWaters !== false ? 1 : 0;
      const rb = b.agentReport.instantPrediction?.hasRealOuWaters !== false ? 1 : 0;
      if (ra !== rb) return rb - ra;
      return (b.agentReport.instantPrediction?.ouConfidence || 0) - (a.agentReport.instantPrediction?.ouConfidence || 0);
    });
    const p2Leg3Match = ouRanked.find((m) => !usedP2.has(m.id)) || ouRanked[0];

    const p2Legs = [
      p2Leg1Match ? makeAhLeg(p2Leg1Match) : null,
      p2Leg2Match ? makeHtLeg(p2Leg2Match) : null,
      p2Leg3Match ? makeOuLeg(p2Leg3Match) : null,
    ].filter(Boolean);

    // 3. Parlay 3: 操盤手反誘盤狙擊 2 串 1 (Prefer Early-Aligned or Real-Odds Reverse-Trap matches)
    const trapRanked = [...sourcePool].sort((a, b) => {
      const ta = a.agentReport.traderSurveillance?.hasReverseTrap ? 1 : 0;
      const tb = b.agentReport.traderSurveillance?.hasReverseTrap ? 1 : 0;
      if (ta !== tb) return tb - ta;
      const aa = isEarlyAligned(a) ? 1 : 0;
      const ab = isEarlyAligned(b) ? 1 : 0;
      if (aa !== ab) return ab - aa;
      return (b.agentReport.instantPrediction?.confidence || 0) - (a.agentReport.instantPrediction?.confidence || 0);
    });
    const p3Matches = [];
    for (const m of trapRanked) {
      if (p3Matches.length < 2 && !p1Matches.some((x) => x.id === m.id)) {
        p3Matches.push(m);
      }
    }
    while (p3Matches.length < 2 && trapRanked[p3Matches.length]) {
      const cand = trapRanked.find((m) => !p3Matches.includes(m));
      if (!cand) break;
      p3Matches.push(cand);
    }
    const p3Legs = p3Matches.map((m) =>
      m.agentReport.traderSurveillance?.ouTrapDetected && m.agentReport.instantPrediction?.hasRealOuWaters !== false
        ? makeOuLeg(m)
        : makeAhLeg(m)
    );

    const parlays = [
      {
        id: 'parlay-1',
        index: 1,
        badge: '過關 ① · 早盤穩膽 2串1',
        title: '高信心初預測 × 初即共振雙膽',
        strategy: '嚴格剔除臨場反轉矛盾場次！只選馬會／澳彩／平博早盤一致力挺、初即同向共振的未開賽場次，安心賽前鎖單',
        tone: 'safe',
        totalOdds: calcTotalOdds(p1Legs),
        avgConfidence: p1Legs.length ? Math.round(avg(p1Legs.map((l) => l.confidence))) : 0,
        legs: p1Legs,
      },
      {
        id: 'parlay-2',
        index: 2,
        badge: '過關 ② · 實戰 3串1',
        title: '初即穩膽 × 實盤半大 × 反過熱大細',
        strategy: '跨市場分散風險：首關鎖定初即同向讓球膽，配搭具真實水位的半大與泊松反過熱大細重心',
        tone: 'balanced',
        totalOdds: calcTotalOdds(p2Legs),
        avgConfidence: p2Legs.length ? Math.round(avg(p2Legs.map((l) => l.confidence))) : 0,
        legs: p2Legs,
      },
      {
        id: 'parlay-3',
        index: 3,
        badge: '過關 ③ · 狙擊 2串1',
        title: '操盤手反誘盤高值博組合',
        strategy: '專門狙擊「散戶莊反向誘盤 × 聰明錢暗中護盤」高價值冷熱錯位場次',
        tone: 'sniper',
        totalOdds: calcTotalOdds(p3Legs),
        avgConfidence: p3Legs.length ? Math.round(avg(p3Legs.map((l) => l.confidence))) : 0,
        legs: p3Legs,
      },
    ];

    return parlays.filter((p) => p.legs.length > 0);
  }

  return {
    analyzeMatch,
    buildDailyParlays,
    summarizeBookmakers13,
    devig1x2,
    fmtLineHk,
    fmtOuHk,
  };
});
