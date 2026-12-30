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
    if (n === null) return '平手 (0)';
    if (Math.abs(n) < 1e-6) return '平手 (0)';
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
      return { pHome: 0.43, pDraw: 0.27, pAway: 0.30, payout: 0.92, valid: false };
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
    const lam = clamp(lambda, 0.12, 5.2);
    return (Math.pow(lam, k) * Math.exp(-lam)) / factorial(k);
  }

  function topScorelines(lamHome, lamAway, minHome = 0, minAway = 0, topN = 4) {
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
   * Extract consensus & divergence metrics across the 13 mainstream bookmakers
   * for BOTH stage='open' (初盤/初水) and stage='live' (即盤/即時水位).
   */
  function summarizeBookmakers13(bookmakers13, matchOdds) {
    const rows = Array.isArray(bookmakers13) ? bookmakers13 : [];
    const openAhLines = [];
    const liveAhLines = [];
    const openAhHomeW = [];
    const openAhAwayW = [];
    const liveAhHomeW = [];
    const liveAhAwayW = [];

    const openOuLines = [];
    const liveOuLines = [];
    const openOuOverW = [];
    const openOuUnderW = [];
    const liveOuOverW = [];
    const liveOuUnderW = [];

    const openEuProbs = [];
    const liveEuProbs = [];

    let homeWaterDropCount = 0;
    let awayWaterDropCount = 0;
    let lineUpCount = 0;   // 主讓加深 (e.g. 0.25 -> 0.5 or -0.5 -> -0.25)
    let lineDownCount = 0; // 主讓退盤 (e.g. 0.5 -> 0.25)
    let overDropCount = 0;
    let underDropCount = 0;
    let ouLineUpCount = 0;
    let ouLineDownCount = 0;
    let activeCount = 0;

    const byKey = {};
    for (const r of rows) {
      if (!r || !r.key) continue;
      byKey[r.key] = r;
      const hasAny =
        (r.ah && (num(r.ah.openHome) !== null || num(r.ah.liveHome) !== null)) ||
        (r.eu && (Array.isArray(r.eu.open) || Array.isArray(r.eu.live))) ||
        (r.ou && (num(r.ou.openOver) !== null || num(r.ou.liveOver) !== null));
      if (hasAny) activeCount++;

      if (r.ah) {
        const oL = num(r.ah.openLine);
        const lL = num(r.ah.liveLine);
        const oH = num(r.ah.openHome);
        const oA = num(r.ah.openAway);
        const lH = num(r.ah.liveHome);
        const lA = num(r.ah.liveAway);
        if (oL !== null) openAhLines.push(oL);
        if (lL !== null) liveAhLines.push(lL);
        if (oH !== null) openAhHomeW.push(oH);
        if (oA !== null) openAhAwayW.push(oA);
        if (lH !== null) liveAhHomeW.push(lH);
        if (lA !== null) liveAhAwayW.push(lA);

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
        if (lL !== null) liveOuLines.push(lL);
        if (oO !== null) openOuOverW.push(oO);
        if (oU !== null) openOuUnderW.push(oU);
        if (lO !== null) liveOuOverW.push(lO);
        if (lU !== null) liveOuUnderW.push(lU);

        if (oL !== null && lL !== null && Math.abs(lL - oL) >= 0.12) {
          if (lL > oL) ouLineUpCount++;
          else ouLineDownCount++;
        } else if (oO !== null && lO !== null && Math.abs(lO - oO) >= 0.015) {
          if (lO < oO) overDropCount++;
          else underDropCount++;
        }
      }

      if (r.eu) {
        if (Array.isArray(r.eu.open) && r.eu.open.length >= 3) {
          const dv = devig1x2(r.eu.open[0], r.eu.open[1], r.eu.open[2]);
          if (dv.valid) openEuProbs.push({ key: r.key, weight: r.weight || 1, ...dv, odds: r.eu.open });
        }
        if (Array.isArray(r.eu.live) && r.eu.live.length >= 3) {
          const dv = devig1x2(r.eu.live[0], r.eu.live[1], r.eu.live[2]);
          if (dv.valid) liveEuProbs.push({ key: r.key, weight: r.weight || 1, ...dv, odds: r.eu.live });
        }
      }
    }

    const fallbackAh = (matchOdds && matchOdds.ah) || {};
    const fallbackOu = (matchOdds && matchOdds.ou) || {};
    const fallbackEu = (matchOdds && matchOdds.eu) || {};

    const openLine = median(openAhLines) ?? num(fallbackAh.openLine) ?? num(fallbackAh.liveLine) ?? 0;
    const liveLine = median(liveAhLines) ?? num(fallbackAh.liveLine) ?? openLine;
    const openHomeWater = avg(openAhHomeW) ?? num(fallbackAh.openHome) ?? 0.92;
    const openAwayWater = avg(openAhAwayW) ?? num(fallbackAh.openAway) ?? 0.92;
    const liveHomeWater = avg(liveAhHomeW) ?? num(fallbackAh.liveHome) ?? openHomeWater;
    const liveAwayWater = avg(liveAhAwayW) ?? num(fallbackAh.liveAway) ?? openAwayWater;

    const openOuLine = median(openOuLines) ?? num(fallbackOu.openLine) ?? num(fallbackOu.liveLine) ?? 2.5;
    const liveOuLine = median(liveOuLines) ?? num(fallbackOu.liveLine) ?? openOuLine;
    const openOverWater = avg(openOuOverW) ?? num(fallbackOu.openOver) ?? 0.90;
    const openUnderWater = avg(openOuUnderW) ?? num(fallbackOu.openUnder) ?? 0.90;
    const liveOverWater = avg(liveOuOverW) ?? num(fallbackOu.liveOver) ?? openOverWater;
    const liveUnderWater = avg(liveOuUnderW) ?? num(fallbackOu.liveUnder) ?? openUnderWater;

    function weightedProbs(list, fbOdds) {
      if (!list.length) {
        if (Array.isArray(fbOdds) && fbOdds.length >= 3) {
          return devig1x2(fbOdds[0], fbOdds[1], fbOdds[2]);
        }
        // Derive approximate 1X2 probabilities from Asian Handicap line & water
        const baseShift = clamp(openLine * 0.17 + (openAwayWater - openHomeWater) * 0.14, -0.32, 0.36);
        const pH = clamp(0.38 + baseShift, 0.10, 0.82);
        const pD = clamp(0.27 - Math.abs(baseShift) * 0.22, 0.11, 0.33);
        const pA = clamp(1 - pH - pD, 0.08, 0.78);
        return { pHome: pH, pDraw: pD, pAway: pA, payout: 93.5, valid: true };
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
      };
    }

    const openConsensus1x2 = weightedProbs(openEuProbs, fallbackEu.open);
    const liveConsensus1x2 = weightedProbs(liveEuProbs, fallbackEu.live || fallbackEu.open);

    return {
      activeCount,
      byKey,
      openLine: Math.round(openLine * 4) / 4,
      liveLine: Math.round(liveLine * 4) / 4,
      openHomeWater: Math.round(openHomeWater * 1000) / 1000,
      openAwayWater: Math.round(openAwayWater * 1000) / 1000,
      liveHomeWater: Math.round(liveHomeWater * 1000) / 1000,
      liveAwayWater: Math.round(liveAwayWater * 1000) / 1000,
      openOuLine: Math.round(openOuLine * 4) / 4,
      liveOuLine: Math.round(liveOuLine * 4) / 4,
      openOverWater: Math.round(openOverWater * 1000) / 1000,
      openUnderWater: Math.round(openUnderWater * 1000) / 1000,
      liveOverWater: Math.round(liveOverWater * 1000) / 1000,
      liveUnderWater: Math.round(liveUnderWater * 1000) / 1000,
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
    };
  }

  /**
   * Compute fundamental handicap strength from rankings, recent 10 form, H2H panlu,
   * lineup market values, and injury/suspension counts.
   */
  function evaluateFundamentals(match, detail) {
    const panlu = (detail && detail.panlu) || {};
    const lineup = (detail && detail.lineup) || {};
    const injuries = (detail && detail.injuries) || {};

    const hSum = panlu.homeSummary || {};
    const aSum = panlu.awaySummary || {};
    const h2h = Array.isArray(panlu.h2h) ? panlu.h2h : [];

    let fairHandicap = 0.20; // Baseline home-field advantage (~平/半高水)
    const notes = [];

    // 1. League table ranking signal
    const hRank = num(match.homeRank);
    const aRank = num(match.awayRank);
    if (hRank && aRank && hRank > 0 && aRank > 0) {
      const rankGap = clamp((aRank - hRank) / 16, -1.1, 1.1);
      fairHandicap += rankGap * 0.55;
      if (Math.abs(aRank - hRank) >= 5) {
        notes.push(
          hRank < aRank
            ? `聯賽排名主隊（#${hRank}）明顯領先客隊（#${aRank}），基本面具備讓球底氣`
            : `客隊聯賽排名（#${aRank}）高於主隊（#${hRank}），實力定位反客為主`
        );
      }
    }

    // 2. Recent 10 form & Asian Handicap cover rate
    let homeFormEdge = 0;
    let overTendency = 0;
    if (hSum.count && aSum.count) {
      const netGoalDiff = (hSum.avgGf - hSum.avgGa) - (aSum.avgGf - aSum.avgGa);
      homeFormEdge = clamp(netGoalDiff * 0.24, -0.75, 0.75);
      fairHandicap += homeFormEdge;

      const coverDiff = ((hSum.coverRate || 50) - (aSum.coverRate || 50)) / 100;
      fairHandicap += coverDiff * 0.22;

      const avgOverRate = ((hSum.overRate || 50) + (aSum.overRate || 50)) / 2;
      overTendency += (avgOverRate - 50) / 100;

      notes.push(
        `近況盤路：${match.homeHk}近${hSum.count}場贏盤率 ${hSum.coverRate}%（場均入${hSum.avgGf}/失${hSum.avgGa}），${match.awayHk}贏盤率 ${aSum.coverRate}%（場均入${aSum.avgGf}/失${aSum.avgGa}）`
      );
    }

    // 3. H2H psychological & panlu edge
    let h2hEdge = 0;
    if (h2h.length >= 2) {
      let hWins = 0;
      let aWins = 0;
      let overCnt = 0;
      for (const row of h2h.slice(0, 6)) {
        const isMatchHomeAtHome = row.home === match.homeHk;
        const mHomeGoals = isMatchHomeAtHome ? row.hs : row.gs;
        const mAwayGoals = isMatchHomeAtHome ? row.gs : row.hs;
        if (mHomeGoals > mAwayGoals) hWins++;
        else if (mAwayGoals > mHomeGoals) aWins++;
        if ((row.hs + row.gs) >= 3) overCnt++;
      }
      const sampleN = Math.min(h2h.length, 6);
      h2hEdge = ((hWins - aWins) / sampleN) * 0.25;
      fairHandicap += h2hEdge;
      overTendency += (overCnt / sampleN - 0.5) * 0.35;
      notes.push(`往績交鋒：近 ${sampleN} 次碰頭 ${match.homeHk} 錄得 ${hWins}勝 ${sampleN - hWins - aWins}和 ${aWins}負（大球 ${overCnt}/${sampleN} 場）`);
    }

    // 4. Squad starting XI market value & injury/suspension penalty
    const hVal = num(lineup.homeValueWanEur) || 0;
    const aVal = num(lineup.awayValueWanEur) || 0;
    let squadEdge = 0;
    if (hVal > 0 && aVal > 0) {
      const ratio = Math.log((hVal + 200) / (aVal + 200));
      squadEdge = clamp(ratio * 0.28, -0.65, 0.65);
      fairHandicap += squadEdge;
      notes.push(`陣容身價：主隊正選總值約 ${(hVal / 100).toFixed(1)}M 歐元 vs 客隊 ${(aVal / 100).toFixed(1)}M 歐元`);
    }

    const hInj = Array.isArray(injuries.home) ? injuries.home.length : 0;
    const aInj = Array.isArray(injuries.away) ? injuries.away.length : 0;
    let injuryShift = 0;
    if (hInj > 0 || aInj > 0) {
      injuryShift = clamp((aInj - hInj) * 0.06, -0.25, 0.25);
      fairHandicap += injuryShift;
      notes.push(`傷停情報：主隊傷停 ${hInj} 人 vs 客隊傷停 ${aInj} 人`);
    }

    return {
      hasDeepIntel: Boolean((hSum.count && aSum.count) || h2h.length || hVal > 0 || hInj + aInj > 0),
      fairHandicap: Math.round(fairHandicap * 4) / 4,
      rawFairHandicap: fairHandicap,
      homeFormEdge,
      h2hEdge,
      squadEdge,
      injuryShift,
      overTendency,
      hInj,
      aInj,
      notes,
    };
  }

  /**
   * Dual-Persona Dual-Stage Analysis Engine:
   * Persona: 專業足彩長勝將軍 × 首席足彩操盤手
   * Returns:
   *  - initialPrediction (初預測：基於13家初盤初水 + 賽前基本面定調)
   *  - instantPrediction (即時預測：基於13家即時水位異動 + 臨場陣容傷停 + 即場滾球壓制力)
   */
  function analyzeMatch(match, detail = null) {
    const bk = summarizeBookmakers13(match.bookmakers13, match.odds);
    const fund = evaluateFundamentals(match, detail);
    const homeName = match.homeHk || '主隊';
    const awayName = match.awayHk || '客隊';

    // =========================================================================
    // STAGE 1: 【初預測】(Initial Prediction — Opening Odds & Fundamental Pricing)
    // =========================================================================
    const openLine = bk.openLine;
    const openWaterAdvantageHome = bk.openAwayWater - bk.openHomeWater; // >0 means home has lower water (favored by traders)
    const crownBk = bk.byKey.crown;
    const macauBk = bk.byKey.macauslot;
    const hkjcBk = bk.byKey.hkjc;
    const pinBk = bk.byKey.pinnacle;

    // Compare bookmaker opening line against fundamental fair line (if deep intel available) or 1X2 implied line
    const euImpliedLine = Math.round(((bk.openConsensus1x2.pHome - bk.openConsensus1x2.pAway) * 1.85) * 4) / 4;
    const anchorFairLine = fund.hasDeepIntel
      ? (fund.rawFairHandicap * 0.55 + euImpliedLine * 0.45)
      : euImpliedLine;
    const openingDepthDelta = openLine - anchorFairLine; // >0.18: 深開力挺主隊; <-0.18: 淺開看淡主隊/力挺客隊

    let initHomeScore = openWaterAdvantageHome * 1.9 + clamp(openingDepthDelta, -0.5, 0.5) * 0.75;

    // Macau & HKJC early attitude bonus
    let macauOpenNote = '';
    if (macauBk && macauBk.ah && num(macauBk.ah.openHome) !== null && num(macauBk.ah.openAway) !== null) {
      const mDiff = macauBk.ah.openAway - macauBk.ah.openHome;
      initHomeScore += mDiff * 0.85;
      if (macauBk.ah.openHome <= 0.85) {
        macauOpenNote = `澳彩初盤開出 ${fmtLineHk(macauBk.ah.openLine)} 配主隊 ${macauBk.ah.openHome.toFixed(2)} 超低水，早盤防範主勝意圖極強`;
      } else if (macauBk.ah.openAway <= 0.85) {
        macauOpenNote = `澳彩初盤開出 ${fmtLineHk(macauBk.ah.openLine)} 配客隊 ${macauBk.ah.openAway.toFixed(2)} 低水，早盤明顯傾向下盤／客方`;
      }
    }

    let hkjcOpenNote = '';
    if (hkjcBk && hkjcBk.eu && Array.isArray(hkjcBk.eu.open) && hkjcBk.eu.open.length >= 3) {
      const hkDv = devig1x2(hkjcBk.eu.open[0], hkjcBk.eu.open[1], hkjcBk.eu.open[2]);
      if (hkDv.valid) {
        const hkEdgeHome = hkDv.pHome - bk.openConsensus1x2.pHome;
        const hkEdgeAway = hkDv.pAway - bk.openConsensus1x2.pAway;
        initHomeScore += (hkEdgeHome - hkEdgeAway) * 2.4;
        if (hkEdgeHome > 0.018) {
          hkjcOpenNote = `香港馬會初賠主勝（${hkjcBk.eu.open[0].toFixed(2)}）折算隱含勝率較外圍均值高出 +${(hkEdgeHome * 100).toFixed(1)}%，馬會風控早段重點防主`;
        } else if (hkEdgeAway > 0.018) {
          hkjcOpenNote = `香港馬會初賠客勝（${hkjcBk.eu.open[2].toFixed(2)}）壓得比外圍更低（防守偏差 +${(hkEdgeAway * 100).toFixed(1)}%），早盤暗藏冷意防客`;
        }
      }
    }

    if (fund.hasDeepIntel) {
      initHomeScore += clamp(fund.homeFormEdge * 0.45 + fund.h2hEdge * 0.5 + fund.squadEdge * 0.35, -0.45, 0.45);
    }

    const initPickHome = initHomeScore >= 0;
    const initPickTeam = initPickHome ? homeName : awayName;
    const initAhPick = fmtTeamPickLine(initPickTeam, initPickHome, openLine);

    let initAttitudeTag = '正路均勢開盤';
    if (openingDepthDelta >= 0.20 && bk.openHomeWater <= 0.94) {
      initAttitudeTag = '強勢深開力挺上盤';
    } else if (openingDepthDelta >= 0.20 && bk.openHomeWater > 0.98) {
      initAttitudeTag = '深開高水阻上／防誘盤';
    } else if (openingDepthDelta <= -0.20 && bk.openAwayWater <= 0.94) {
      initAttitudeTag = '初盤淺開看淡主隊';
    } else if (Math.abs(openWaterAdvantageHome) >= 0.10) {
      initAttitudeTag = openWaterAdvantageHome > 0 ? '初水低水護航主方' : '初水低水護航客方';
    }

    // Initial O/U & Poisson xG
    const initOuScore = (bk.openUnderWater - bk.openOverWater) * 1.8 + fund.overTendency * 0.8 + (bk.openOuLine >= 2.75 ? 0.12 : 0);
    const initPickOver = initOuScore >= 0;
    const initOuPick = `${initPickOver ? '大球' : '細球'} ${fmtOuHk(bk.openOuLine)}`;

    const openTotalXg = clamp(bk.openOuLine + (bk.openUnderWater - bk.openOverWater) * 0.45 + fund.overTendency * 0.25, 1.45, 4.4);
    const openDiffXg = clamp(openLine * 0.72 + openWaterAdvantageHome * 0.45, -2.1, 2.1);
    const openLamHome = clamp((openTotalXg + openDiffXg) / 2, 0.35, 3.3);
    const openLamAway = clamp((openTotalXg - openDiffXg) / 2, 0.30, 3.1);
    const initScores = topScorelines(openLamHome, openLamAway, 0, 0, 3);

    // Initial 1X2 HAD recommendation
    let initHadPick = '主勝';
    if (bk.openConsensus1x2.pHome >= bk.openConsensus1x2.pAway + 0.10) {
      initHadPick = bk.openConsensus1x2.pDraw >= 0.29 && Math.abs(openLine) <= 0.25 ? '主勝 / 防和' : '主勝 (H)';
    } else if (bk.openConsensus1x2.pAway >= bk.openConsensus1x2.pHome + 0.10) {
      initHadPick = bk.openConsensus1x2.pDraw >= 0.29 && Math.abs(openLine) <= 0.25 ? '客勝 / 防和' : '客勝 (A)';
    } else {
      initHadPick = initPickHome ? '讓球主勝 / 和局 (D)' : '讓球客勝 / 和局 (D)';
    }

    const initConfidence = Math.round(clamp(58 + Math.abs(initHomeScore) * 42 + (bk.activeCount >= 8 ? 5 : 0), 56, 91));
    const initStars = initConfidence >= 84 ? 5 : initConfidence >= 76 ? 4 : initConfidence >= 67 ? 3 : 2;

    const initBullets = [
      `13家初盤共識開出【${fmtLineHk(openLine)}】（平均初水 主 ${bk.openHomeWater.toFixed(2)} / 客 ${bk.openAwayWater.toFixed(2)}），操盤定性屬「${initAttitudeTag}」。`,
      macauOpenNote || hkjcOpenNote || `13家外圍初賠去水勝率：主勝 ${(bk.openConsensus1x2.pHome * 100).toFixed(1)}% · 和局 ${(bk.openConsensus1x2.pDraw * 100).toFixed(1)}% · 客勝 ${(bk.openConsensus1x2.pAway * 100).toFixed(1)}%。`,
      fund.notes[0] || `初盤大小球定於 ${fmtOuHk(bk.openOuLine)}（大 ${bk.openOverWater.toFixed(2)} / 細 ${bk.openUnderWater.toFixed(2)}），泊松初盤預期入球 ${openLamHome.toFixed(2)} : ${openLamAway.toFixed(2)}。`,
    ];

    const initialPrediction = {
      stageLabel: '初預測 · 早盤操盤定調',
      attitudeTag: initAttitudeTag,
      pickSide: initPickHome ? 'home' : 'away',
      pickTeam: initPickTeam,
      ahPick: initAhPick,
      ouPick: initOuPick,
      hadPick: initHadPick,
      confidence: initConfidence,
      stars: initStars,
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
      summary: `【長勝將軍初盤定調】早盤13家主流機構以 ${fmtLineHk(openLine)} 起盤，${
        initPickHome
          ? `${homeName}獲初盤水位及基本面雙重支撐，早盤首選 ${initAhPick}`
          : `${awayName}於初盤受讓／低水端具備明顯保護，早盤首選 ${initAhPick}`
      }，配搭 ${initOuPick}。`,
      bullets: initBullets,
    };

    // =========================================================================
    // STAGE 2: 【即時預測】(Instant & In-Play Rolling Trader Verdict)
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

    // Analyze 13-bookmaker Opening -> Instant drift (初→即操盤異動)
    const lineDelta = bk.liveLine - bk.openLine; // >0 主讓升盤; <0 主讓退盤
    const homeWaterDelta = bk.liveHomeWater - bk.openHomeWater; // <0 主降水(利好主); >0 主升水
    const euHomeProbShift = bk.liveConsensus1x2.pHome - bk.openConsensus1x2.pHome;

    let liveHomeScore = initHomeScore * 0.55;
    liveHomeScore += (liveAwayWater - liveHomeWater) * 1.95;
    liveHomeScore += clamp(lineDelta * 1.35, -0.75, 0.75);
    liveHomeScore += clamp(-homeWaterDelta * 2.2, -0.55, 0.55);
    liveHomeScore += clamp(euHomeProbShift * 3.2, -0.65, 0.65);
    liveHomeScore += fund.injuryShift * 0.9;

    // Sharp Money (Pinnacle + Crown + HKJC) vs Public (Bet365) divergence check
    let sharpNote = '';
    if (pinBk && pinBk.ah && num(pinBk.ah.liveHome) !== null && num(pinBk.ah.openHome) !== null) {
      const pinDrop = pinBk.ah.liveHome - pinBk.ah.openHome;
      const pinLineMove = (num(pinBk.ah.liveLine) ?? 0) - (num(pinBk.ah.openLine) ?? 0);
      if (pinLineMove > 0 || pinDrop <= -0.05) {
        liveHomeScore += 0.24;
        sharpNote = `平博（Pinnacle 聰明錢）即時主水由 ${pinBk.ah.openHome.toFixed(2)} 壓至 ${pinBk.ah.liveHome.toFixed(2)}，職業大額注碼流向${homeName}`;
      } else if (pinLineMove < 0 || pinDrop >= 0.05) {
        liveHomeScore -= 0.24;
        sharpNote = `平博（Pinnacle 聰明錢）即時壓低客水至 ${(pinBk.ah.liveAway || 0.88).toFixed(2)}，聰明錢明顯吸納${awayName}方向`;
      }
    }

    if (!sharpNote && crownBk && crownBk.ah && num(crownBk.ah.liveHome) !== null && num(crownBk.ah.openHome) !== null) {
      const crDrop = crownBk.ah.liveHome - crownBk.ah.openHome;
      if (Math.abs(crDrop) >= 0.04 || crownBk.ah.liveLine !== crownBk.ah.openLine) {
        sharpNote = `亞盤龍頭皇冠由初盤 ${fmtLineHk(crownBk.ah.openLine)}（${crownBk.ah.openHome.toFixed(2)}）調整至即盤 ${fmtLineHk(crownBk.ah.liveLine)}（${crownBk.ah.liveHome.toFixed(2)}）`;
      }
    }

    // HKJC instant defensive drop check
    let hkjcLiveNote = '';
    if (hkjcBk && hkjcBk.eu && Array.isArray(hkjcBk.eu.open) && Array.isArray(hkjcBk.eu.live)) {
      const h0 = num(hkjcBk.eu.open[0]);
      const h1 = num(hkjcBk.eu.live[0]);
      const a0 = num(hkjcBk.eu.open[2]);
      const a1 = num(hkjcBk.eu.live[2]);
      if (h0 && h1 && h1 <= h0 - 0.08) {
        liveHomeScore += 0.22;
        hkjcLiveNote = `馬會即時主勝由 ${h0.toFixed(2)} 急跌至 ${h1.toFixed(2)}，足智彩臨場主動落閘防主`;
      } else if (a0 && a1 && a1 <= a0 - 0.08) {
        liveHomeScore -= 0.22;
        hkjcLiveNote = `馬會即時客勝由 ${a0.toFixed(2)} 下調至 ${a1.toFixed(2)}，足智彩臨場收緊客勝賠付`;
      }
    }

    // Live In-Play Rolling Momentum (滾球即場壓制力與紅牌修正)
    let rollingNote = '';
    const liveStats = (detail && detail.liveStats) || match.liveStats || null;
    const curHomeGoals = num(match.homeScore) ?? 0;
    const curAwayGoals = num(match.awayScore) ?? 0;
    if (isLive) {
      const redDiff = (num(match.awayRed) || 0) - (num(match.homeRed) || 0);
      if (redDiff !== 0) {
        liveHomeScore += redDiff * 0.55;
      }
      if (liveStats && (liveStats.homeDangerousAttacks || liveStats.homeShotsOnTarget)) {
        const daH = liveStats.homeDangerousAttacks || 0;
        const daA = liveStats.awayDangerousAttacks || 0;
        const sotH = liveStats.homeShotsOnTarget || 0;
        const sotA = liveStats.awayShotsOnTarget || 0;
        const pressure = clamp(((daH - daA) / Math.max(daH + daA, 20)) * 0.45 + (sotH - sotA) * 0.06, -0.45, 0.45);
        liveHomeScore += pressure;
        rollingNote = `滾球壓制力（${match.status.minute || match.status.label} · 比數 ${curHomeGoals}-${curAwayGoals}）：危險進攻 ${daH}:${daA}、射中目標 ${sotH}:${sotA}、角球 ${match.homeCorner ?? 0}:${match.awayCorner ?? 0}`;
      } else {
        rollingNote = `滾球直擊（${match.status.minute || match.status.label} · 即時比數 ${curHomeGoals}-${curAwayGoals}）：滾球盤口即時報 ${fmtLineHk(liveLine)}（主 ${liveHomeWater.toFixed(2)} / 客 ${liveAwayWater.toFixed(2)}）`;
      }
    }

    // Trader Manipulation / Drift Pattern Classification (操盤手變水定性)
    let traderSignalTag = '水位平穩正路受注';
    if (isLive) {
      traderSignalTag = liveHomeWater < liveAwayWater - 0.06 ? '滾球低水主攻壓制' : liveAwayWater < liveHomeWater - 0.06 ? '滾球客方反擊受捧' : '滾球盤口均勢拉鋸';
    } else if (lineDelta >= 0.25 && bk.liveHomeWater <= 0.96) {
      traderSignalTag = '升盤降水 · 真資金正向力挺';
    } else if (lineDelta >= 0.25 && bk.liveHomeWater >= 1.02) {
      traderSignalTag = '升盤高水 · 強隊阻上防平／贏粒輸半';
    } else if (lineDelta <= -0.25 && bk.liveAwayWater <= 0.94) {
      traderSignalTag = '退盤降客水 · 莊家真實看淡上盤';
    } else if (lineDelta <= -0.25 && bk.liveHomeWater <= 0.84) {
      traderSignalTag = '退盤超低水 · 刻意散熱誘下護主';
    } else if (bk.homeWaterDropCount >= 5 && bk.homeWaterDropCount > bk.awayWaterDropCount + 2) {
      traderSignalTag = `${bk.homeWaterDropCount}家主流齊降主水 · 歐亞同向共振`;
    } else if (bk.awayWaterDropCount >= 5 && bk.awayWaterDropCount > bk.homeWaterDropCount + 2) {
      traderSignalTag = `${bk.awayWaterDropCount}家主流齊降客水 · 下盤資金湧入`;
    }

    const livePickHome = liveHomeScore >= 0;
    const livePickTeam = livePickHome ? homeName : awayName;
    const liveAhPick = isLive
      ? `滾球 ${fmtTeamPickLine(livePickTeam, livePickHome, liveLine)} @${(livePickHome ? liveHomeWater : liveAwayWater).toFixed(2)}`
      : `${fmtTeamPickLine(livePickTeam, livePickHome, liveLine)} @${(livePickHome ? liveHomeWater : liveAwayWater).toFixed(2)}`;

    // Instant / Rolling Over-Under verdict
    let liveOuScore =
      (liveUnderWater - liveOverWater) * 2.0 +
      (bk.liveOuLine - bk.openOuLine) * 1.4 +
      (bk.overDropCount - bk.underDropCount) * 0.08 +
      fund.overTendency * 0.65;
    if (isLive && liveStats) {
      const totalSot = (liveStats.homeShotsOnTarget || 0) + (liveStats.awayShotsOnTarget || 0);
      if (totalSot >= 6) liveOuScore += 0.28;
    }
    const livePickOver = liveOuScore >= 0;
    const liveOuPick = `${isLive ? '滾球' : '即時'}${livePickOver ? '大球' : '細球'} ${fmtOuHk(liveOuLine)} @${(livePickOver ? liveOverWater : liveUnderWater).toFixed(2)}`;

    // Instant Expected Goals & Top Scorelines
    const remRatio = isLive
      ? clamp((90 - (parseInt(match.status.minute, 10) || 45)) / 90, 0.15, 0.85)
      : 1.0;
    const liveTotalRemXg = isLive
      ? clamp(Math.max(0.45, liveOuLine - (curHomeGoals + curAwayGoals)) + (liveUnderWater - liveOverWater) * 0.3, 0.35, 3.2)
      : clamp(liveOuLine + (liveUnderWater - liveOverWater) * 0.48 + fund.overTendency * 0.22, 1.45, 4.5);
    const liveDiffRemXg = clamp((liveLine - (isLive ? curHomeGoals - curAwayGoals : 0)) * 0.68 + (liveAwayWater - liveHomeWater) * 0.42, -2.0, 2.0) * (isLive ? Math.sqrt(remRatio) : 1);
    const remLamH = clamp((liveTotalRemXg + liveDiffRemXg) / 2, 0.18, 3.2);
    const remLamA = clamp((liveTotalRemXg - liveDiffRemXg) / 2, 0.18, 3.0);

    const liveScores = isLive
      ? topScorelines(remLamH, remLamA, curHomeGoals, curAwayGoals, 3)
      : topScorelines(remLamH, remLamA, 0, 0, 3);

    let liveHadPick = '主勝 (H)';
    if (bk.liveConsensus1x2.pHome >= bk.liveConsensus1x2.pAway + 0.10) {
      liveHadPick = bk.liveConsensus1x2.pDraw >= 0.29 && Math.abs(liveLine) <= 0.25 ? '主勝 / 防和' : '主勝 (H)';
    } else if (bk.liveConsensus1x2.pAway >= bk.liveConsensus1x2.pHome + 0.10) {
      liveHadPick = bk.liveConsensus1x2.pDraw >= 0.29 && Math.abs(liveLine) <= 0.25 ? '客勝 / 防和' : '客勝 (A)';
    } else {
      liveHadPick = livePickHome ? '讓球主勝 / 和局 (D)' : '讓球客勝 / 和局 (D)';
    }

    const sameDirection = initPickHome === livePickHome;
    let alignmentStatus = '維持初盤方向';
    let alignmentTone = 'steady';
    if (sameDirection && Math.abs(liveHomeScore) > Math.abs(initHomeScore) + 0.08) {
      alignmentStatus = '初即共振 · 重心強化';
      alignmentTone = 'boost';
    } else if (!sameDirection) {
      alignmentStatus = '臨場變水異動 · 操盤轉向警號';
      alignmentTone = 'flip';
    }

    const liveConfidence = Math.round(
      clamp(
        60 +
          Math.abs(liveHomeScore) * 44 +
          (sameDirection ? 4 : -2) +
          (bk.activeCount >= 10 ? 4 : 0),
        57,
        94
      )
    );
    const liveStars = liveConfidence >= 86 ? 5 : liveConfidence >= 78 ? 4 : liveConfidence >= 69 ? 3 : 2;

    const driftCountText = `13家外圍統計：${bk.homeWaterDropCount}家降主水 / ${bk.awayWaterDropCount}家降客水` +
      (bk.lineUpCount || bk.lineDownCount ? `（${bk.lineUpCount}家升盤 · ${bk.lineDownCount}家退盤）` : '');

    const liveBullets = [
      `${driftCountText}；即盤報【${fmtLineHk(liveLine)}】（主 ${liveHomeWater.toFixed(2)} / 客 ${liveAwayWater.toFixed(2)}），定性為「${traderSignalTag}」。`,
      rollingNote || sharpNote || hkjcLiveNote || `即時去水真實勝率：主 ${(bk.liveConsensus1x2.pHome * 100).toFixed(1)}% · 和 ${(bk.liveConsensus1x2.pDraw * 100).toFixed(1)}% · 客 ${(bk.liveConsensus1x2.pAway * 100).toFixed(1)}%。`,
      (rollingNote && (sharpNote || hkjcLiveNote))
        ? (sharpNote || hkjcLiveNote)
        : `即時大小球報 ${fmtOuHk(liveOuLine)}（大 ${liveOverWater.toFixed(2)} / 細 ${liveUnderWater.toFixed(2)}），${bk.overDropCount}家降大水 / ${bk.underDropCount}家降細水，首選波膽 ${liveScores.map((s) => s.score).join(' / ')}。`,
    ];

    const instantPrediction = {
      stageLabel: isLive ? '即時預測 · 滾球操盤狙擊' : isFinished ? '終盤預測 · 臨場收盤定案' : '即時預測 · 臨場變水裁決',
      traderSignalTag,
      alignmentStatus,
      alignmentTone,
      pickSide: livePickHome ? 'home' : 'away',
      pickTeam: livePickTeam,
      ahPick: liveAhPick,
      ouPick: liveOuPick,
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
        ? `【操盤手即時裁決】${alignmentStatus}！綜合 13 家即時水位異動與臨場資訊，資金持續護航 ${livePickTeam}，實戰鎖定 ${liveAhPick} 及 ${liveOuPick}。`
        : `【操盤手轉向警號】初盤原傾向 ${initPickTeam}，但臨場/即時盤口出現「${traderSignalTag}」，操盤手建議果斷跟隨真金白銀流向轉捧 ${liveAhPick}！`,
      bullets: liveBullets,
    };

    return {
      persona: {
        name: '龍帥 · 長勝操盤手',
        title: '足彩長勝將軍 × 首席足彩操盤手',
      },
      bookmakerSummary: {
        activeCount: bk.activeCount,
        openLineHk: fmtLineHk(bk.openLine),
        liveLineHk: fmtLineHk(liveLine),
        openOuHk: fmtOuHk(bk.openOuLine),
        liveOuHk: fmtOuHk(liveOuLine),
      },
      fundamentals: fund,
      initialPrediction,
      instantPrediction,
    };
  }

  /**
   * Interactive Cantonese Trader Co-Pilot Q&A for a selected match or slate.
   */
  function askTraderAgent(match, detail, question = '') {
    const report = match.agentReport || analyzeMatch(match, detail);
    const initP = report.initialPrediction;
    const instP = report.instantPrediction;
    const q = String(question || '').trim().toLowerCase();
    const bks = Array.isArray(match.bookmakers13) ? match.bookmakers13 : [];
    const byKey = {};
    for (const b of bks) byKey[b.key] = b;

    const hkjc = byKey.hkjc;
    const crown = byKey.crown;
    const pin = byKey.pinnacle;
    const macau = byKey.macauslot;
    const b365 = byKey.bet365;

    if (q.includes('馬會') || q.includes('hkjc') || q.includes('背離') || q.includes('莊家') || q.includes('13')) {
      const parts = [`【13家外圍 × 香港馬會盤口拆局 — ${match.homeHk} vs ${match.awayHk}】`];
      if (hkjc && (hkjc.ah || hkjc.eu)) {
        const hkEu = hkjc.eu && hkjc.eu.live ? `主客和即賠 ${hkjc.eu.live.join(' / ')}（初賠 ${(hkjc.eu.open || hkjc.eu.live).join(' / ')}）` : '';
        const hkAh = hkjc.ah && num(hkjc.ah.liveHome) !== null ? `讓球盤 ${fmtLineHk(hkjc.ah.liveLine)} 水位 ${hkjc.ah.liveHome}/${hkjc.ah.liveAway}` : '';
        parts.push(`• 香港馬會：${[hkEu, hkAh].filter(Boolean).join('；')}。`);
      } else {
        parts.push(`• 本場屬外圍獨立開盤場次（馬會未開售主客和），主力參考皇冠、平博及澳彩定價。`);
      }
      if (crown && crown.ah && num(crown.ah.liveHome) !== null) {
        parts.push(`• 皇冠（亞盤龍頭）：初盤 ${fmtLineHk(crown.ah.openLine)}（${crown.ah.openHome}/${crown.ah.openAway}）→ 即盤 ${fmtLineHk(crown.ah.liveLine)}（${crown.ah.liveHome}/${crown.ah.liveAway}）。`);
      }
      if (pin && pin.ah && num(pin.ah.liveHome) !== null) {
        parts.push(`• 平博（聰明錢基準）：初盤 ${fmtLineHk(pin.ah.openLine)}（${pin.ah.openHome}/${pin.ah.openAway}）→ 即盤 ${fmtLineHk(pin.ah.liveLine)}（${pin.ah.liveHome}/${pin.ah.liveAway}）。`);
      }
      if (macau && macau.ah && num(macau.ah.liveHome) !== null) {
        parts.push(`• 澳彩 & Bet365：澳彩即盤 ${fmtLineHk(macau.ah.liveLine)}（${macau.ah.liveHome}/${macau.ah.liveAway}）${b365 && b365.ah && num(b365.ah.liveHome) !== null ? `；Bet365 即盤 ${fmtLineHk(b365.ah.liveLine)}（${b365.ah.liveHome}/${b365.ah.liveAway}）` : ''}。`);
      }
      parts.push(`• 操盤手結論：目前共 ${instP.driftStats.homeWaterDropCount} 家降主水、${instP.driftStats.awayWaterDropCount} 家降客水，屬「${instP.traderSignalTag}」，實戰建議：${instP.ahPick}（信心 ${instP.confidence}%）。`);
      return parts.join('\n');
    }

    if (q.includes('滾球') || q.includes('大細') || q.includes('大小') || q.includes('追大') || q.includes('下半場')) {
      const isLive = match.status && match.status.group === 'live';
      return [
        `【滾球及入球大細操盤策略 — ${match.homeHk} vs ${match.awayHk}】`,
        `• 賽事狀態：${match.status ? match.status.label : '未開賽'}${match.status && match.status.minute ? ` (${match.status.minute}')` : ''}${match.homeScore !== null && match.homeScore !== undefined ? `，當前比數 ${match.homeScore}-${match.awayScore}` : ''}。`,
        `• 初盤大小線：${report.bookmakerSummary.openOuHk} → 即時／滾球大小線：${report.bookmakerSummary.liveOuHk}（${instP.driftStats.overDropCount}家降大球水 / ${instP.driftStats.underDropCount}家降細球水）。`,
        `• 泊松期望總入球：${(instP.expectedGoals[0] + instP.expectedGoals[1]).toFixed(2)} 球（主 ${instP.expectedGoals[0]} : 客 ${instP.expectedGoals[1]}）。`,
        isLive
          ? `• 滾球實戰建議：即場優先關注【${instP.ouPick}】；若隨後 12 分鐘比數未變且滾球大小線退半格而大水維持 <0.92，屬黃金追大窗口！`
          : `• 賽前＋滾球聯動部署：賽前初選【${initP.ouPick}】，即時修正為【${instP.ouPick}】；若開賽前 20 分鐘悶和 0-0 且危險進攻合計 >18 次，可待滾球退至低一格盤口切入！`,
      ].join('\n');
    }

    if (q.includes('波膽') || q.includes('比數') || q.includes('半全場')) {
      return [
        `【長勝將軍泊松波膽與勝負結構 — ${match.homeHk} vs ${match.awayHk}】`,
        `• 初預測首選波膽：${initP.topScores.map((s) => `${s.score} (${s.prob}%)`).join(' · ')}`,
        `• 即時預測修正波膽：${instP.topScores.map((s) => `${s.score} (${s.prob}%)`).join(' · ')}`,
        `• 1X2 真實勝率分佈：主勝 ${instP.probs1x2[0]}% ｜ 和局 ${instP.probs1x2[1]}% ｜ 客勝 ${instP.probs1x2[2]}%`,
        `• 主客和及波膽組合建議：主推【${instP.hadPick}】，冷熱兼顧可取 ${instP.topScores[0]?.score || '1-0'} 作重心膽，副選 ${instP.topScores[1]?.score || '2-1'} 防護。`,
      ].join('\n');
    }

    // Default comprehensive dual-stage comparison answer
    return [
      `【長勝將軍 × 操盤手雙階段總結 — ${match.homeHk} vs ${match.awayHk}】`,
      `1️⃣ 初預測（早盤定調 · 信心 ${initP.confidence}%）：${initP.ahPick} ｜ ${initP.ouPick} ｜ 馬會初選 ${initP.hadPick}（定性：${initP.attitudeTag}）`,
      `2️⃣ 即時預測（變水裁決 · 信心 ${instP.confidence}%）：${instP.ahPick} ｜ ${instP.ouPick} ｜ 即時重心 ${instP.hadPick}（定性：${instP.traderSignalTag}）`,
      `⚖️ 初即對照：【${instP.alignmentStatus}】— ${instP.summary}`,
    ].join('\n');
  }

  return {
    analyzeMatch,
    askTraderAgent,
    summarizeBookmakers13,
    devig1x2,
    fmtLineHk,
    fmtOuHk,
  };
});
