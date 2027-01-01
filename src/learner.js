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

const DEFAULT_INIT_WEIGHTS = {
  hkjcOpen: 1.0,
  macauOpen: 1.0,
  pinnacleOpen: 1.0,
  euAhGap: 1.0,
  openWaterFund: 1.0,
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
      version: 3.3,
      generation: 1,
      updatedAt: '',
      weights: { ...DEFAULT_WEIGHTS },
      initWeights: { ...DEFAULT_INIT_WEIGHTS },
      ouWeights: { ...DEFAULT_OU_WEIGHTS },
      htWeights: { ...DEFAULT_HT_WEIGHTS },
      totals: {
        reviewedMatches: 0,
        ahHits: 0,
        ahMisses: 0,
        ahPushes: 0,
        saHits: 0,
        saMisses: 0,
        initHits: 0,
        initMisses: 0,
        initPushes: 0,
        initHighHits: 0,
        initHighMisses: 0,
        ouHits: 0,
        ouMisses: 0,
        htHits: 0,
        htMisses: 0,
      },
      leagueStats: {}, // leagueName -> { hits, misses, modifier }
      reviewedIds: {}, // matchId -> compact post-mortem summary
      recentPostMortems: [], // newest 30 post-mortem reviews
      parlayTotals: {
        ticketsSettled: 0,
        ticketsHit: 0,
        ticketsMissed: 0,
        ticketsPush: 0,
        legsSettled: 0,
        legsHit: 0,
        legsMissed: 0,
        legsPush: 0,
        byTone: {
          safe: { hit: 0, miss: 0 },
          balanced: { hit: 0, miss: 0 },
          sniper: { hit: 0, miss: 0 },
        },
      },
      parlayTickets: {}, // ticketKey -> locked parlay ticket + settlement
      recentParlayReviews: [], // newest 20 settled parlay post-mortems
    };
  }

  _load() {
    try {
      if (fs.existsSync(this.storePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.storePath, 'utf8'));
        if (parsed && parsed.weights && parsed.totals) {
          const def = this._defaultState();
          const merged = {
            ...def,
            ...parsed,
            weights: { ...DEFAULT_WEIGHTS, ...parsed.weights },
            initWeights: { ...DEFAULT_INIT_WEIGHTS, ...(parsed.initWeights || {}) },
            ouWeights: { ...DEFAULT_OU_WEIGHTS, ...(parsed.ouWeights || {}) },
            htWeights: { ...DEFAULT_HT_WEIGHTS, ...(parsed.htWeights || {}) },
            totals: { ...def.totals, ...parsed.totals },
            parlayTotals: {
              ...def.parlayTotals,
              ...(parsed.parlayTotals || {}),
              byTone: {
                ...def.parlayTotals.byTone,
                ...(parsed.parlayTotals?.byTone || {}),
              },
            },
            parlayTickets: parsed.parlayTickets || {},
            recentParlayReviews: Array.isArray(parsed.recentParlayReviews) ? parsed.recentParlayReviews : [],
          };
          const oldVer = Number(parsed.version) || 3;
          // One-time v3.1 migration: soft-rebalance legacy v3 runaway weights back into healthy range
          if (oldVer < 3.1) {
            const ahKeys = Object.keys(DEFAULT_WEIGHTS);
            for (const k of ahKeys) {
              merged.weights[k] = round3(clamp(1.0 + (merged.weights[k] - 1.0) * 0.45, WEIGHT_MIN, WEIGHT_MAX));
            }
            normalizeAndRegularize(merged.weights, ahKeys);
          }
          // One-time v3.2 migration: reset O/U & HT bias after removing hardcoded pro-Over & mixed-line water bugs
          if (oldVer < 3.2) {
            merged.ouWeights.bias = 0;
            merged.htWeights.bias = 0;
          }
          if (oldVer < 3.3) {
            merged.version = 3.3;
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
      const tkEntries = Object.entries(this.state.parlayTickets || {});
      if (tkEntries.length > 80) {
        this.state.parlayTickets = Object.fromEntries(tkEntries.slice(-80));
      }
      this.state.recentPostMortems = (this.state.recentPostMortems || []).slice(0, 30);
      this.state.recentParlayReviews = (this.state.recentParlayReviews || []).slice(0, 20);
      fs.writeFileSync(this.storePath, JSON.stringify(this.state, null, 2), 'utf8');
    } catch (_e) {
      // non-fatal disk write error
    }
  }

  getModelProfile() {
    const t = this.state.totals;
    const ahDec = t.ahHits + t.ahMisses;
    const saDec = t.saHits + t.saMisses;
    const initDec = (t.initHits || 0) + (t.initMisses || 0);
    const initHighDec = (t.initHighHits || 0) + (t.initHighMisses || 0);
    const ouDec = t.ouHits + t.ouMisses;
    const htDec = t.htHits + t.htMisses;

    const pt = this.state.parlayTotals || this._defaultState().parlayTotals;
    const tkDec = (pt.ticketsHit || 0) + (pt.ticketsMissed || 0);
    const lgDec = (pt.legsHit || 0) + (pt.legsMissed || 0);
    const pendingTickets = Object.values(this.state.parlayTickets || {}).filter((x) => x.status === 'pending');

    const leagueModifiers = {};
    for (const [lg, st] of Object.entries(this.state.leagueStats || {})) {
      leagueModifiers[lg] = st.modifier ?? 1.0;
    }

    return {
      version: this.state.version || 3.3,
      generation: this.state.generation,
      updatedAt: this.state.updatedAt,
      weights: { ...this.state.weights },
      initWeights: { ...this.state.initWeights },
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
        initHitRate: initDec ? Math.round(((t.initHits || 0) * 100) / initDec) : null,
        initRecord: `${t.initHits || 0}中 ${t.initMisses || 0}失${t.initPushes ? ` ${t.initPushes}走` : ''}`,
        initHighHitRate: initHighDec ? Math.round(((t.initHighHits || 0) * 100) / initHighDec) : null,
        initHighRecord: `${t.initHighHits || 0}中 ${t.initHighMisses || 0}失`,
        ouHitRate: ouDec ? Math.round((t.ouHits * 100) / ouDec) : null,
        ouRecord: `${t.ouHits}中 ${t.ouMisses}失`,
        htHitRate: htDec ? Math.round((t.htHits * 100) / htDec) : null,
        htRecord: `${t.htHits}中 ${t.htMisses}失`,
      },
      parlayStats: {
        ticketsSettled: pt.ticketsSettled || 0,
        ticketHitRate: tkDec ? Math.round(((pt.ticketsHit || 0) * 100) / tkDec) : null,
        ticketRecord: `${pt.ticketsHit || 0}中 ${pt.ticketsMissed || 0}斷${pt.ticketsPush ? ` ${pt.ticketsPush}走` : ''}`,
        legHitRate: lgDec ? Math.round(((pt.legsHit || 0) * 100) / lgDec) : null,
        legRecord: `${pt.legsHit || 0}中 ${pt.legsMissed || 0}失${pt.legsPush ? ` ${pt.legsPush}走` : ''}`,
        pendingCount: pendingTickets.length,
        byTone: {
          safe: pt.byTone?.safe || { hit: 0, miss: 0 },
          balanced: {
            hit: (pt.byTone?.balanced?.hit || 0) + (pt.byTone?.hybrid?.hit || 0),
            miss: (pt.byTone?.balanced?.miss || 0) + (pt.byTone?.hybrid?.miss || 0),
          },
          sniper: pt.byTone?.sniper || { hit: 0, miss: 0 },
        },
        recentParlayReviews: (this.state.recentParlayReviews || []).slice(0, 12),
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

    // 1. Settle Instant AH (liveLine), Initial AH (openLine), O/U, and First-Half O/U against actual score
    const ahLine = match.odds?.ah?.liveLine ?? match.odds?.ah?.openLine ?? 0;
    const openAhLine = match.odds?.ah?.openLine ?? init?.openLine ?? ahLine;
    const ouLine = match.odds?.ou?.liveLine ?? match.odds?.ou?.openLine ?? 2.5;
    const ahSettle = settleAsianHandicap(match.homeScore, match.awayScore, ahLine);
    const initSettle = settleAsianHandicap(match.homeScore, match.awayScore, openAhLine);
    const ouSettle = settleOverUnder(match.homeScore, match.awayScore, ouLine);

    const ahStatus = !ahSettle
      ? null
      : ahSettle.side === 'push'
      ? '走水'
      : ahSettle.side === inst.pickSide
      ? '命中'
      : '未中';

    const initStatus = !init || !initSettle
      ? null
      : initSettle.side === 'push'
      ? '走水'
      : initSettle.side === init.pickSide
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

    const isInitHigh = (init?.confidence || 0) >= 72;
    if (initStatus === '命中') {
      this.state.totals.initHits = (this.state.totals.initHits || 0) + 1;
      if (isInitHigh) this.state.totals.initHighHits = (this.state.totals.initHighHits || 0) + 1;
    } else if (initStatus === '未中') {
      this.state.totals.initMisses = (this.state.totals.initMisses || 0) + 1;
      if (isInitHigh) this.state.totals.initHighMisses = (this.state.totals.initHighMisses || 0) + 1;
    } else if (initStatus === '走水') {
      this.state.totals.initPushes = (this.state.totals.initPushes || 0) + 1;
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

    // 4. Root-Cause Diagnosis + 4-Track Online Weight Optimization with L2 Decay
    const actualSign = ahSettle?.side === 'home' ? 1 : ahSettle?.side === 'away' ? -1 : 0;
    const pickSign = inst.pickSide === 'home' ? 1 : -1;
    const hasRedCard = (match.homeRed || 0) + (match.awayRed || 0) > 0;
    const weightAdjustments = [];

    let rootCauseTag = '模型共振命中';
    let lessonNote = '';

    // Track 2, 3, 4: Independent O/U, HT-O/U, and Early-Market (初預測) learning (exempt red-card anomalies)
    if (!hasRedCard) {
      if (init && initSettle && initSettle.side !== 'push' && init.initFactorVector) {
        const initKeys = Object.keys(DEFAULT_INIT_WEIGHTS);
        const initActualSign = initSettle.side === 'home' ? 1 : -1;
        const initPickSign = init.pickSide === 'home' ? 1 : -1;
        const iVec = init.initFactorVector;
        if (initStatus === '未中') {
          const iLr = isInitHigh ? 0.042 : 0.028;
          let worstK = null;
          let worstMag = 0;
          for (const k of initKeys) {
            const fv = Number(iVec[k]) || 0;
            if (fv * initPickSign > 0.03 && Math.abs(fv) > worstMag) {
              worstMag = Math.abs(fv);
              worstK = k;
            }
            if (fv * initActualSign > 0.03) {
              this.state.initWeights[k] = round3(clamp(this.state.initWeights[k] + iLr * 0.7, WEIGHT_MIN, WEIGHT_MAX));
            }
          }
          if (worstK) {
            this.state.initWeights[worstK] = round3(clamp(this.state.initWeights[worstK] - iLr, WEIGHT_MIN, WEIGHT_MAX));
          }
          normalizeAndRegularize(this.state.initWeights, initKeys);
        } else if (initStatus === '命中') {
          for (const k of initKeys) {
            const fv = Number(iVec[k]) || 0;
            if (fv * initActualSign > 0.03) {
              this.state.initWeights[k] = round3(clamp(this.state.initWeights[k] + 0.018, WEIGHT_MIN, WEIGHT_MAX));
            }
          }
          normalizeAndRegularize(this.state.initWeights, initKeys);
        }
      }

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
      initStatus: initStatus || '—',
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

  /**
   * Lock newly generated daily parlays and automatically settle & post-mortem any finished tickets.
   */
  trackAndReviewParlays(dailyParlays, matches) {
    let changed = false;
    const hktNowStr = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ') + ' HKT';
    const hktDate = hktNowStr.slice(0, 10);

    // 1. Lock new daily parlay tickets (deduplicated by date + parlayId + leg matchIds)
    for (const p of dailyParlays || []) {
      if (!p || !Array.isArray(p.legs) || !p.legs.length) continue;
      const legSig = p.legs.map((l) => `${l.matchId}:${l.marketType || l.marketTag}`).join('|');
      const ticketKey = `${hktDate}::${p.id || p.tone}::${legSig}`;
      if (!this.state.parlayTickets[ticketKey]) {
        this.state.parlayTickets[ticketKey] = {
          ticketKey,
          date: hktDate,
          id: p.id || p.tone || 'parlay',
          badge: p.badge || '精選過關',
          title: p.title || '每日過關',
          tone: p.tone || 'safe',
          totalOdds: p.totalOdds || 1.85,
          createdAt: hktNowStr,
          status: 'pending', // 'pending' | '過關命中' | '斷關未中' | '全數走水'
          settledAt: '',
          postMortemNote: '',
          legs: p.legs.map((l) => ({
            matchId: String(l.matchId),
            league: l.league || '',
            matchLabel: l.matchLabel || '',
            marketType: l.marketType || (l.marketTag && l.marketTag.includes('半大') ? 'ht' : l.marketTag && l.marketTag.includes('大細') ? 'ou' : 'ah'),
            marketTag: l.marketTag || '讓球重心',
            pickSide: l.pickSide || 'home',
            line: l.line ?? 0,
            pick: l.pick || '',
            odds: l.odds || 1.85,
            confidence: l.confidence || 75,
            status: 'pending', // 'pending' | '命中' | '未中' | '走水'
            score: '',
            causeTag: '',
          })),
        };
        changed = true;
      }
    }

    // 2. Build lookup map of finished matches (current batch + reviewedIds history)
    const finById = new Map();
    for (const m of matches || []) {
      if (m && m.status?.group === 'finished' && m.homeScore !== null && m.awayScore !== null) {
        finById.set(String(m.id), m);
      }
    }

    // 3. Settle pending parlay tickets
    let newlySettledTickets = 0;
    for (const ticket of Object.values(this.state.parlayTickets || {})) {
      if (ticket.status !== 'pending') continue;

      let allResolved = true;
      for (const leg of ticket.legs) {
        if (leg.status !== 'pending') continue;
        const m = finById.get(String(leg.matchId));
        const pm = this.state.reviewedIds[String(leg.matchId)] || m?.postMortem || null;

        if (m) {
          let st = null;
          if (leg.marketType === 'ah') {
            const s = settleAsianHandicap(m.homeScore, m.awayScore, leg.line);
            st = !s ? null : s.side === 'push' ? '走水' : s.side === leg.pickSide ? '命中' : '未中';
          } else if (leg.marketType === 'ou') {
            const s = settleOverUnder(m.homeScore, m.awayScore, leg.line);
            st = !s
              ? null
              : s.code === 'PUSH'
              ? '走水'
              : (s.code.startsWith('OVER') && leg.pickSide === 'over') || (s.code.startsWith('UNDER') && leg.pickSide === 'under')
              ? '命中'
              : '未中';
          } else if (leg.marketType === 'ht') {
            st = settleHtOverUnder(m.htScore, leg.line, leg.pickSide);
          }
          if (st) {
            leg.status = st;
            leg.score = `${m.homeScore}-${m.awayScore}`;
            leg.causeTag = pm?.rootCauseTag || '';
            changed = true;
          } else {
            allResolved = false;
          }
        } else if (pm) {
          // Match already rotated out of live feed, recover status from reviewedIds post-mortem
          const st = leg.marketType === 'ah' ? pm.ahStatus : leg.marketType === 'ou' ? pm.ouStatus : pm.htStatus;
          if (st && st !== '—') {
            leg.status = st;
            leg.score = pm.score || '';
            leg.causeTag = pm.rootCauseTag || '';
            changed = true;
          } else {
            allResolved = false;
          }
        } else {
          allResolved = false;
        }
      }

      if (allResolved) {
        const missedLegs = ticket.legs.filter((l) => l.status === '未中');
        const hitLegs = ticket.legs.filter((l) => l.status === '命中');
        const pushLegs = ticket.legs.filter((l) => l.status === '走水');

        const pt = this.state.parlayTotals;
        pt.ticketsSettled = (pt.ticketsSettled || 0) + 1;
        pt.legsSettled = (pt.legsSettled || 0) + ticket.legs.length;
        pt.legsHit = (pt.legsHit || 0) + hitLegs.length;
        pt.legsMissed = (pt.legsMissed || 0) + missedLegs.length;
        pt.legsPush = (pt.legsPush || 0) + pushLegs.length;

        const toneBucket = pt.byTone[ticket.tone] || (pt.byTone[ticket.tone] = { hit: 0, miss: 0 });
        if (missedLegs.length > 0) {
          ticket.status = '斷關未中';
          pt.ticketsMissed = (pt.ticketsMissed || 0) + 1;
          toneBucket.miss += 1;
          const brokenSummary = missedLegs
            .map((bl) => {
              const idx = ticket.legs.indexOf(bl) + 1;
              return `第${idx}關 ${bl.matchLabel}（${bl.marketTag} · 實果 ${bl.score}${bl.causeTag ? ` · ${bl.causeTag}` : ''}）`;
            })
            .join('；');
          ticket.postMortemNote = `斷關覆盤（${hitLegs.length}/${ticket.legs.length} 關命中）：${brokenSummary}。系統已將斷關因子納入權重校準。`;
        } else if (hitLegs.length > 0) {
          ticket.status = '過關命中';
          pt.ticketsHit = (pt.ticketsHit || 0) + 1;
          toneBucket.hit += 1;
          const effOdds = Math.round(hitLegs.reduce((acc, l) => acc * (l.odds || 1.85), 1) * 100) / 100;
          ticket.postMortemNote = `過關全中！共 ${hitLegs.length} 關命中${pushLegs.length ? `（${pushLegs.length} 關走水）` : ''}，有效回報約 ${effOdds.toFixed(2)}x，策略共振驗證成功。`;
        } else {
          ticket.status = '全數走水';
          pt.ticketsPush = (pt.ticketsPush || 0) + 1;
          ticket.postMortemNote = '本票各關全數走水退本，不計入勝負。';
        }

        ticket.settledAt = hktNowStr;
        this.state.recentParlayReviews.unshift({
          ticketKey: ticket.ticketKey,
          date: ticket.date,
          badge: ticket.badge,
          title: ticket.title,
          tone: ticket.tone,
          totalOdds: ticket.totalOdds,
          status: ticket.status,
          settledAt: ticket.settledAt,
          postMortemNote: ticket.postMortemNote,
          legs: ticket.legs,
        });
        newlySettledTickets += 1;
        changed = true;
      }
    }

    if (changed) {
      this.save();
    }
    return { newlySettledTickets, parlayStats: this.getModelProfile().parlayStats };
  }
}

module.exports = {
  DragonLearner,
  DEFAULT_WEIGHTS,
  DEFAULT_INIT_WEIGHTS,
  DEFAULT_OU_WEIGHTS,
  DEFAULT_HT_WEIGHTS,
  WEIGHT_LABELS,
};
