'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { settleAsianHandicap, settleOverUnder, safeFloat } = require('./bookmakers');

const DEFAULT_WEIGHTS = {
  sharp: 1.0,
  crossMarket: 1.0,
  drift: 1.0,
  reverseTrap: 1.0,
  fundamentals: 1.0,
  initAnchor: 1.0,
};

const DEFAULT_OU_WEIGHTS = {
  waterEdge: 1.0,
  lineShift: 1.0,
  dropConsensus: 1.0,
  fundamentals: 1.0,
  reverseTrap: 1.0,
  bias: 0.0,
};

const DEFAULT_HT_WEIGHTS = {
  waterEdge: 1.0,
  lineShift: 1.0,
  xgGap: 1.0,
  histRate: 1.0,
  reverseTrap: 1.0,
  bias: 0.0,
};

const WEIGHT_LABELS = {
  sharp: '聰明錢基準',
  crossMarket: '歐亞跨市場一致',
  drift: '13家水位異動',
  reverseTrap: '反向誘盤修正',
  fundamentals: '基本面盤路',
  initAnchor: '早盤初預測錨點',
};

const WEIGHT_MIN = 0.65;
const WEIGHT_MAX = 1.40;
const BIAS_MAX = 0.35;
const L2_DECAY = 0.97; // Gently pulls weights toward 1.0 each update to prevent single-factor runaway

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function round3(v) {
  return Math.round(v * 1000) / 1000;
}

function normalizeAndRegularize(weightObj, keys) {
  // Apply mild L2 shrinkage toward 1.0, then re-normalize mean to 1.0 within [WEIGHT_MIN, WEIGHT_MAX]
  for (const k of keys) {
    const cur = Number(weightObj[k]) || 1.0;
    weightObj[k] = 1.0 + (cur - 1.0) * L2_DECAY;
  }
  const meanW = keys.reduce((acc, k) => acc + weightObj[k], 0) / keys.length;
  if (meanW > 0) {
    for (const k of keys) {
      weightObj[k] = round3(clamp(weightObj[k] / meanW, WEIGHT_MIN, WEIGHT_MAX));
    }
  }
}

function parseHtGoals(htScore) {
  if (!htScore || typeof htScore !== 'string' || !htScore.includes('-')) return null;
  const parts = htScore.split('-').map((x) => parseInt(x.trim(), 10));
  if (parts.length !== 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) return null;
  return parts[0] + parts[1];
}

function settleHtOverUnder(htScore, htLine, pickSide) {
  const htGoals = parseHtGoals(htScore);
  const ln = safeFloat(htLine);
  if (htGoals === null || ln === null) return null;
  const diff = htGoals - ln;
  if (Math.abs(diff) <= 0.1) return '走水';
  const actualOver = diff > 0;
  return (actualOver && pickSide === 'over') || (!actualOver && pickSide === 'under') ? '命中' : '未中';
}

class DragonLearner {
  constructor({ dataDir = path.join(__dirname, '..', 'data') } = {}) {
    this.dataDir = dataDir;
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.storePath = path.join(this.dataDir, 'dragon_learning.json');
    this.state = this._load();
  }

  _defaultState() {
    return {
      version: 3.1,
      generation: 1,
      updatedAt: '',
      weights: { ...DEFAULT_WEIGHTS },
      ouWeights: { ...DEFAULT_OU_WEIGHTS },
      htWeights: { ...DEFAULT_HT_WEIGHTS },
      totals: {
        reviewedMatches: 0,
        ahHits: 0,
        ahMisses: 0,
        ahPushes: 0,
        saHits: 0,
        saMisses: 0,
        ouHits: 0,
        ouMisses: 0,
        htHits: 0,
        htMisses: 0,
      },
      leagueStats: {}, // leagueName -> { hits, misses, modifier }
      reviewedIds: {}, // matchId -> compact post-mortem summary
      recentPostMortems: [], // newest 30 post-mortem reviews
    };
  }

  _load() {
    try {
      if (fs.existsSync(this.storePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.storePath, 'utf8'));
        if (parsed && parsed.weights && parsed.totals) {
          const merged = {
            ...this._defaultState(),
            ...parsed,
            weights: { ...DEFAULT_WEIGHTS, ...parsed.weights },
            ouWeights: { ...DEFAULT_OU_WEIGHTS, ...(parsed.ouWeights || {}) },
            htWeights: { ...DEFAULT_HT_WEIGHTS, ...(parsed.htWeights || {}) },
            totals: { ...this._defaultState().totals, ...parsed.totals },
          };
          // One-time v3.1 migration: soft-rebalance legacy v3 runaway weights back into healthy range
          if ((Number(parsed.version) || 3) < 3.1) {
            const ahKeys = Object.keys(DEFAULT_WEIGHTS);
            for (const k of ahKeys) {
              merged.weights[k] = round3(clamp(1.0 + (merged.weights[k] - 1.0) * 0.45, WEIGHT_MIN, WEIGHT_MAX));
            }
            normalizeAndRegularize(merged.weights, ahKeys);
            merged.version = 3.1;
          }
          return merged;
        }
      }
    } catch (_e) {
      // recreate clean store on corruption
    }
    return this._defaultState();
  }

  save() {
    try {
      const idEntries = Object.entries(this.state.reviewedIds || {});
      if (idEntries.length > 500) {
        this.state.reviewedIds = Object.fromEntries(idEntries.slice(-500));
      }
      this.state.recentPostMortems = (this.state.recentPostMortems || []).slice(0, 30);
      fs.writeFileSync(this.storePath, JSON.stringify(this.state, null, 2), 'utf8');
    } catch (_e) {
      // non-fatal disk write error
    }
  }

  getModelProfile() {
    const t = this.state.totals;
    const ahDec = t.ahHits + t.ahMisses;
    const saDec = t.saHits + t.saMisses;
    const ouDec = t.ouHits + t.ouMisses;
    const htDec = t.htHits + t.htMisses;

    const leagueModifiers = {};
    for (const [lg, st] of Object.entries(this.state.leagueStats || {})) {
      leagueModifiers[lg] = st.modifier ?? 1.0;
    }

    return {
      version: this.state.version || 3.1,
      generation: this.state.generation,
      updatedAt: this.state.updatedAt,
      weights: { ...this.state.weights },
      ouWeights: { ...this.state.ouWeights },
      htWeights: { ...this.state.htWeights },
      weightItems: Object.keys(DEFAULT_WEIGHTS).map((k) => ({
        key: k,
        label: WEIGHT_LABELS[k],
        weight: round3(this.state.weights[k] ?? 1.0),
      })),
      leagueModifiers,
      winRates: {
        reviewedMatches: t.reviewedMatches,
        ahHitRate: ahDec ? Math.round((t.ahHits * 100) / ahDec) : null,
        ahRecord: `${t.ahHits}中 ${t.ahMisses}失${t.ahPushes ? ` ${t.ahPushes}走` : ''}`,
        saHitRate: saDec ? Math.round((t.saHits * 100) / saDec) : null,
        saRecord: `${t.saHits}中 ${t.saMisses}失`,
        ouHitRate: ouDec ? Math.round((t.ouHits * 100) / ouDec) : null,
        ouRecord: `${t.ouHits}中 ${t.ouMisses}失`,
        htHitRate: htDec ? Math.round((t.htHits * 100) / htDec) : null,
        htRecord: `${t.htHits}中 ${t.htMisses}失`,
      },
      recentPostMortems: this.state.recentPostMortems.slice(0, 15),
    };
  }

  getPostMortemForMatch(matchId) {
    return this.state.reviewedIds[String(matchId)] || null;
  }

  /**
   * Online weight + bias update helper for O/U and HT-O/U tracks.
   */
  _updateGoalTrack(weightObj, factorKeys, factorVec, status, actualSign, pickSign) {
    if (!status || status === '走水' || !actualSign) return;
    const lr = status === '未中' ? 0.032 : 0.015;
    if (status === '未中') {
      // Shift bias slightly toward actual outcome (prevents systematic Over/Under drift)
      weightObj.bias = round3(clamp((weightObj.bias || 0) + actualSign * 0.022, -BIAS_MAX, BIAS_MAX));
      if (factorVec) {
        let worstK = null;
        let worstMag = 0;
        for (const k of factorKeys) {
          const fv = Number(factorVec[k]) || 0;
          if (fv * pickSign > 0.03 && Math.abs(fv) > worstMag) {
            worstMag = Math.abs(fv);
            worstK = k;
          }
          if (fv * actualSign > 0.03) {
            weightObj[k] = round3(clamp(weightObj[k] + lr * 0.65, WEIGHT_MIN, WEIGHT_MAX));
          }
        }
        if (worstK) {
          weightObj[worstK] = round3(clamp(weightObj[worstK] - lr, WEIGHT_MIN, WEIGHT_MAX));
        }
      }
    } else if (status === '命中' && factorVec) {
      for (const k of factorKeys) {
        const fv = Number(factorVec[k]) || 0;
        if (fv * actualSign > 0.03) {
          weightObj[k] = round3(clamp(weightObj[k] + lr, WEIGHT_MIN, WEIGHT_MAX));
        }
      }
    }
    normalizeAndRegularize(weightObj, factorKeys);
  }

  /**
   * Automatically diagnose WHY a finished match hit or missed, and perform 3-track online optimization.
   */
  reviewSingleFinishedMatch(match) {
    if (!match || !match.id || match.status?.group !== 'finished') return null;
    if (match.homeScore === null || match.awayScore === null) return null;

    const mid = String(match.id);
    if (this.state.reviewedIds[mid]) {
      return this.state.reviewedIds[mid];
    }

    const report = match.agentReport;
    if (!report || !report.instantPrediction) return null;

    const inst = report.instantPrediction;
    const init = report.initialPrediction;
    const ht = report.halfTimeAnalysis;
    const surv = report.traderSurveillance;
    const factors = inst.factorVector || {
      sharp: 0,
      crossMarket: 0,
      drift: 0,
      reverseTrap: 0,
      fundamentals: 0,
      initAnchor: 0,
    };

    // 1. Settle AH, O/U, and First-Half O/U against actual score
    const ahLine = match.odds?.ah?.liveLine ?? match.odds?.ah?.openLine ?? 0;
    const ouLine = match.odds?.ou?.liveLine ?? match.odds?.ou?.openLine ?? 2.5;
    const ahSettle = settleAsianHandicap(match.homeScore, match.awayScore, ahLine);
    const ouSettle = settleOverUnder(match.homeScore, match.awayScore, ouLine);

    const ahStatus = !ahSettle
      ? null
      : ahSettle.side === 'push'
      ? '走水'
      : ahSettle.side === inst.pickSide
      ? '命中'
      : '未中';

    const ouStatus = !ouSettle
      ? null
      : ouSettle.code === 'PUSH'
      ? '走水'
      : (ouSettle.code.startsWith('OVER') && inst.ouPickSide === 'over') ||
        (ouSettle.code.startsWith('UNDER') && inst.ouPickSide === 'under')
      ? '命中'
      : '未中';

    const htStatus = ht ? settleHtOverUnder(match.htScore, ht.htLiveLine, ht.pickSide) : null;

    // 2. Update cumulative counters
    this.state.totals.reviewedMatches += 1;
    const isSa = inst.tier === 'S' || inst.tier === 'A';
    if (ahStatus === '命中') {
      this.state.totals.ahHits += 1;
      if (isSa) this.state.totals.saHits += 1;
    } else if (ahStatus === '未中') {
      this.state.totals.ahMisses += 1;
      if (isSa) this.state.totals.saMisses += 1;
    } else if (ahStatus === '走水') {
      this.state.totals.ahPushes += 1;
    }

    if (ouStatus === '命中') this.state.totals.ouHits += 1;
    else if (ouStatus === '未中') this.state.totals.ouMisses += 1;

    if (htStatus === '命中') this.state.totals.htHits += 1;
    else if (htStatus === '未中') this.state.totals.htMisses += 1;

    // 3. Per-league accuracy tracking & adaptive modifier
    const lgName = match.leagueHkjc || match.leagueHk || '其他聯賽';
    if (!this.state.leagueStats[lgName]) {
      this.state.leagueStats[lgName] = { hits: 0, misses: 0, modifier: 1.0 };
    }
    if (ahStatus === '命中') this.state.leagueStats[lgName].hits += 1;
    else if (ahStatus === '未中') this.state.leagueStats[lgName].misses += 1;
    const lgTot = this.state.leagueStats[lgName].hits + this.state.leagueStats[lgName].misses;
    if (lgTot >= 3) {
      const lgRate = this.state.leagueStats[lgName].hits / lgTot;
      this.state.leagueStats[lgName].modifier = round3(clamp(0.84 + lgRate * 0.30, 0.85, 1.12));
    }

    // 4. Root-Cause Diagnosis + 3-Track Online Weight Optimization with L2 Decay
    const actualSign = ahSettle?.side === 'home' ? 1 : ahSettle?.side === 'away' ? -1 : 0;
    const pickSign = inst.pickSide === 'home' ? 1 : -1;
    const hasRedCard = (match.homeRed || 0) + (match.awayRed || 0) > 0;
    const weightAdjustments = [];

    let rootCauseTag = '模型共振命中';
    let lessonNote = '';

    // Track 2 & Track 3: Independent O/U & HT-O/U learning (exempt red-card anomalies)
    if (!hasRedCard) {
      if (ouSettle && ouSettle.code !== 'PUSH') {
        const ouActualSign = ouSettle.code.startsWith('OVER') ? 1 : -1;
        const ouPickSign = inst.ouPickSide === 'over' ? 1 : -1;
        this._updateGoalTrack(
          this.state.ouWeights,
          ['waterEdge', 'lineShift', 'dropConsensus', 'fundamentals', 'reverseTrap'],
          inst.ouFactorVector,
          ouStatus,
          ouActualSign,
          ouPickSign
        );
      }
      if (ht && htStatus && htStatus !== '走水') {
        const htGoals = parseHtGoals(match.htScore);
        const htLn = safeFloat(ht.htLiveLine);
        if (htGoals !== null && htLn !== null) {
          const htActualSign = htGoals > htLn ? 1 : -1;
          const htPickSign = ht.pickSide === 'over' ? 1 : -1;
          this._updateGoalTrack(
            this.state.htWeights,
            ['waterEdge', 'lineShift', 'xgGap', 'histRate', 'reverseTrap'],
            ht.htFactorVector,
            htStatus,
            htActualSign,
            htPickSign
          );
        }
      }
    }

    // Track 1: Asian Handicap learning + Root-Cause Diagnosis
    const ahKeys = Object.keys(DEFAULT_WEIGHTS);
    if (ahStatus === '命中') {
      rootCauseTag = '預測命中 · 強化有效因子';
      const winners = [];
      for (const k of ahKeys) {
        const fv = Number(factors[k]) || 0;
        if (fv * actualSign > 0.04) {
          this.state.weights[k] = round3(clamp(this.state.weights[k] + 0.02, WEIGHT_MIN, WEIGHT_MAX));
          winners.push(WEIGHT_LABELS[k]);
        }
      }
      normalizeAndRegularize(this.state.weights, ahKeys);
      lessonNote = winners.length
        ? `命中覆盤：${winners.slice(0, 3).join('、')} 方向準確，已微幅強化並 L2 平衡權重。`
        : `命中覆盤：盤口與臨場走向一致，維持現有權重平衡。`;
    } else if (ahStatus === '未中') {
      if (hasRedCard) {
        rootCauseTag = '紅牌突發事件（豁免懲罰）';
        lessonNote = `比賽出現紅牌（主${match.homeRed || 0}/客${match.awayRed || 0}）打破賽前戰力平衡，屬不可控突發事件，系統保留現有權重避免過度擬合。`;
      } else {
        let worstKey = null;
        let worstMag = 0;
        const correctKeys = [];
        for (const k of ahKeys) {
          const fv = Number(factors[k]) || 0;
          if (fv * pickSign > 0.04 && Math.abs(fv) > worstMag) {
            worstMag = Math.abs(fv);
            worstKey = k;
          }
          if (fv * actualSign > 0.04) {
            correctKeys.push(k);
          }
        }

        const lr = isSa ? 0.048 : 0.032;
        if (worstKey) {
          const oldW = this.state.weights[worstKey];
          this.state.weights[worstKey] = round3(clamp(oldW - lr, WEIGHT_MIN, WEIGHT_MAX));
          weightAdjustments.push(`${WEIGHT_LABELS[worstKey]} ${oldW.toFixed(2)}→${this.state.weights[worstKey].toFixed(2)}`);
        }
        for (const ck of correctKeys.slice(0, 2)) {
          const oldW = this.state.weights[ck];
          this.state.weights[ck] = round3(clamp(oldW + lr * 0.7, WEIGHT_MIN, WEIGHT_MAX));
          weightAdjustments.push(`${WEIGHT_LABELS[ck]} ${oldW.toFixed(2)}→${this.state.weights[ck].toFixed(2)}`);
        }

        if (worstKey === 'reverseTrap' && surv?.ahTrapDetected) {
          rootCauseTag = '反誘盤過度修正';
          lessonNote = `覆盤錯因：本場觸發反向誘盤修正但實盤走正路，已自動下調「反向誘盤修正」權重（${weightAdjustments.join('，')}）。`;
        } else if (worstKey === 'drift') {
          rootCauseTag = '臨場追水過熱陷阱';
          lessonNote = `覆盤錯因：臨場水位急跌屬散戶追熱假象，已下調「13家水位異動」權重並提升反方向有效因子（${weightAdjustments.join('，')}）。`;
        } else if (worstKey === 'crossMarket') {
          rootCauseTag = '歐亞盤口脫節';
          lessonNote = `覆盤錯因：歐賠理論盤與亞盤實際承壓脫節，已下調「歐亞跨市場一致」權重（${weightAdjustments.join('，')}）。`;
        } else if (init && init.pickSide === ahSettle?.side && inst.pickSide !== init.pickSide) {
          rootCauseTag = '初盤正確但臨場誤轉向';
          const oldInit = this.state.weights.initAnchor;
          this.state.weights.initAnchor = round3(clamp(oldInit + 0.035, WEIGHT_MIN, WEIGHT_MAX));
          lessonNote = `覆盤錯因：初預測原本命中但臨場轉向失手，已微調「早盤初預測錨點」權重至 ${this.state.weights.initAnchor.toFixed(2)}。`;
        } else {
          rootCauseTag = '賽果爆冷／臨門偏差';
          lessonNote = `覆盤錯因：賽果偏離主流定價預期（實果 ${match.homeScore}-${match.awayScore}），${weightAdjustments.length ? `已微調權重（${weightAdjustments.join('，')}）` : '已納入聯賽波動率校準'}。`;
        }

        normalizeAndRegularize(this.state.weights, ahKeys);
        this.state.generation += 1;
      }
    } else {
      rootCauseTag = '盤口走水（平手退本）';
      lessonNote = `亞盤走水不計勝負；全場大細：${ouStatus || '—'}，半大：${htStatus || '—'}。`;
    }

    const postMortem = {
      matchId: mid,
      league: lgName,
      matchLabel: `${match.homeHkjc || match.homeHk} vs ${match.awayHkjc || match.awayHk}`,
      score: `${match.homeScore}-${match.awayScore}`,
      htScore: match.htScore || '',
      tier: inst.tier || 'B',
      predictedAh: inst.ahPick,
      predictedOu: inst.ouPick,
      predictedHt: ht?.verdict || '',
      ahStatus: ahStatus || '—',
      ouStatus: ouStatus || '—',
      htStatus: htStatus || '—',
      rootCauseTag,
      lessonNote,
      weightAdjustments,
      reviewedAt: new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ') + ' HKT',
    };

    this.state.reviewedIds[mid] = postMortem;
    this.state.recentPostMortems.unshift(postMortem);
    this.state.updatedAt = postMortem.reviewedAt;
    return postMortem;
  }

  /**
   * Batch background review for all newly finished matches in a sync cycle.
   */
  reviewBatch(matches) {
    let newlyReviewed = 0;
    for (const m of matches || []) {
      if (m && m.status?.group === 'finished' && m.homeScore !== null && m.awayScore !== null) {
        const existed = Boolean(this.state.reviewedIds[String(m.id)]);
        const pm = this.reviewSingleFinishedMatch(m);
        if (pm) {
          m.postMortem = pm;
          if (!existed) newlyReviewed += 1;
        }
      }
    }
    if (newlyReviewed > 0) {
      this.save();
    }
    return { newlyReviewed, profile: this.getModelProfile() };
  }
}

module.exports = {
  DragonLearner,
  DEFAULT_WEIGHTS,
  DEFAULT_OU_WEIGHTS,
  DEFAULT_HT_WEIGHTS,
  WEIGHT_LABELS,
};
