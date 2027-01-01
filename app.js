(function () {
  'use strict';

  const APP_VERSION = '2.7.0';
  const AUTO_UPDATE_INTERVAL_SEC = 20;

  function getDisplayNames(m) {
    if (!m) return { league: '', home: '', away: '' };
    const useHkjc = state.mode === 'hkjc' || (state.mode !== 'all' && Boolean(m.isHkjc));
    return {
      league: (useHkjc ? m.leagueHkjc : m.leagueOuter) || m.leagueHk || m.leagueEn || '',
      home: (useHkjc ? m.homeHkjc : m.homeOuter) || m.homeHk || m.homeEn || '',
      away: (useHkjc ? m.awayHkjc : m.awayOuter) || m.awayHk || m.awayEn || '',
    };
  }

  const state = {
    mode: 'all',          // 'all' | 'hkjc' | 'live' | 'results' | 'agent'
    subFilter: 'default',
    league: 'ALL',
    search: '',
    selectedMatchId: null,
    inspectorTab: 'agent', // 'agent' | 'odds13' | 'intel' | 'lineup' | 'stats'
    odds13Market: 'ah',    // 'ah' | 'eu' | 'ou' | 'htou'
    overview: null,
    detailsById: {},
    loadingDetailId: null,
    isLiveServer: false,
    autoUpdateEnabled: localStorage.getItem('football_auto_update') !== '0',
    autoCountdown: AUTO_UPDATE_INTERVAL_SEC,
    lastKnownUpdatedAt: '',
    theme: localStorage.getItem('football_ios_theme') || 'dark',
  };

  const SUBFILTERS_BY_MODE = {
    all: [
      { id: 'default', label: '全部有開盤' },
      { id: 'elite_sa', label: 'S/A級長勝重心', amber: true },
      { id: 'ht_over', label: '半大精選', amber: true },
      { id: 'reverse_trap', label: '反向誘盤雷達' },
      { id: 'upcoming', label: '未開賽早／即盤' },
      { id: 'focus', label: '一級焦點聯賽' },
      { id: 'live', label: '即場滾球中' },
      { id: 'finished', label: '已完場賽果' },
    ],
    hkjc: [
      { id: 'default', label: '全部馬會開盤', hkjc: true },
      { id: 'hkjc_sa', label: '馬會 S/A 級重心', hkjc: true },
      { id: 'hkjc_ht_over', label: '馬會半大精選', hkjc: true },
      { id: 'hkjc_trap', label: '馬會反向誘盤', hkjc: true },
      { id: 'hkjc_live', label: '馬會即場滾球', hkjc: true },
      { id: 'hkjc_results', label: '馬會完場賽果', hkjc: true },
    ],
    live: [
      { id: 'default', label: '全部即場滾球' },
      { id: 'live_hkjc', label: '馬會滾球場次' },
      { id: 'live_ht', label: '上半場半大狙擊' },
      { id: 'live_high', label: 'S/A級高信心滾球' },
    ],
    results: [
      { id: 'default', label: '全部有開盤賽果' },
      { id: 'res_sa', label: 'S/A級重心復盤' },
      { id: 'res_hkjc', label: '馬會完場賽果' },
      { id: 'res_hit', label: '長勝將軍命中場次' },
    ],
    agent: [
      { id: 'default', label: '長勝重心 + 每日3條過關', amber: true },
      { id: 'agent_sa', label: 'S/A級高勝率膽', amber: true },
      { id: 'agent_trap', label: '反向誘盤狙擊場次' },
      { id: 'agent_ht_over', label: '今日半大重心榜' },
      { id: 'agent_hkjc', label: '馬會精選重心' },
    ],
  };

  let toastTimer = null;

  function showAutoToast(msg) {
    const el = document.getElementById('auto-update-toast');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 3200);
  }

  function esc(val) {
    if (val === null || val === undefined) return '';
    return String(val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtNum(v, digits = 2) {
    if (v === null || v === undefined || v === '' || !Number.isFinite(Number(v))) return '—';
    return Number(v).toFixed(digits);
  }

  function starsStr(n) {
    const c = Math.max(1, Math.min(5, Number(n) || 3));
    return '★'.repeat(c) + '☆'.repeat(5 - c);
  }

  function applyTheme(theme) {
    state.theme = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', state.theme);
    localStorage.setItem('football_ios_theme', state.theme);
    const lbl = document.getElementById('theme-icon-label');
    if (lbl) lbl.textContent = state.theme === 'dark' ? '淺色' : '深色';
  }

  function hydrateOverviewWithV2Agent(ov, detailsMap) {
    if (!ov || !Array.isArray(ov.matches) || !window.FootballTraderAgent) return ov;
    for (const m of ov.matches) {
      if (!m.agentReport || !m.agentReport.traderSurveillance || !m.agentReport.halfTimeAnalysis) {
        m.agentReport = window.FootballTraderAgent.analyzeMatch(m, detailsMap[m.id] || null);
      }
    }
    if (!Array.isArray(ov.dailyParlays) || !ov.dailyParlays.length) {
      ov.dailyParlays = window.FootballTraderAgent.buildDailyParlays(ov.matches);
    }
    return ov;
  }

  function bootstrapSnapshot() {
    if (window.__FOOTBALL_SNAPSHOT__ && window.__FOOTBALL_SNAPSHOT__.overview) {
      state.detailsById = window.__FOOTBALL_SNAPSHOT__.details || {};
      state.overview = hydrateOverviewWithV2Agent(
        window.__FOOTBALL_SNAPSHOT__.overview,
        state.detailsById
      );
      state.lastKnownUpdatedAt = state.overview.updatedAt || '';
      const first = (state.overview.matches || [])[0];
      if (first) state.selectedMatchId = first.id;
      renderAll();
    }
  }

  // Hot-reload live_snapshot.js when running on static GitHub Pages without a backend server
  function hotReloadStaticSnapshot() {
    return new Promise((resolve) => {
      const s = document.createElement('script');
      s.src = `live_snapshot.js?t=${Date.now()}`;
      s.async = true;
      s.onload = () => {
        s.remove();
        if (window.__FOOTBALL_SNAPSHOT__ && window.__FOOTBALL_SNAPSHOT__.overview) {
          const nextOv = hydrateOverviewWithV2Agent(
            window.__FOOTBALL_SNAPSHOT__.overview,
            window.__FOOTBALL_SNAPSHOT__.details || {}
          );
          const changed = nextOv.updatedAt && nextOv.updatedAt !== state.lastKnownUpdatedAt;
          state.overview = nextOv;
          state.detailsById = window.__FOOTBALL_SNAPSHOT__.details || state.detailsById;
          state.lastKnownUpdatedAt = nextOv.updatedAt || state.lastKnownUpdatedAt;
          renderAll();
          if (changed) {
            showAutoToast(`自動更新完成 · 最新實盤快照 ${nextOv.updatedAt}`);
          }
          resolve(true);
        } else {
          resolve(false);
        }
      };
      s.onerror = () => {
        s.remove();
        resolve(false);
      };
      document.head.appendChild(s);
    });
  }

  let isApplyingUpdate = false;

  async function applyAppUpdate(targetVer) {
    if (isApplyingUpdate) return;
    isApplyingUpdate = true;
    try {
      if ('caches' in window) {
        const keys = await window.caches.keys();
        await Promise.all(keys.map((k) => window.caches.delete(k)));
      }
    } catch (_e) {
      // ignore cache API errors
    }
    const baseUrl = window.location.origin + window.location.pathname;
    const ver = targetVer || APP_VERSION;
    window.location.replace(`${baseUrl}?v=${encodeURIComponent(ver)}&t=${Date.now()}`);
  }

  async function checkAppVersion(manual = false) {
    try {
      const res = await fetch(`version.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const v = await res.json();
      if (v && v.version && v.version !== APP_VERSION) {
        // Silent background auto-update without prompting user
        applyAppUpdate(v.version);
      } else if (manual) {
        showAutoToast(`目前已經係最新版本 v${APP_VERSION}`);
        fetchLiveOverview(true);
      }
    } catch (_e) {
      if (manual) fetchLiveOverview(true);
    }
  }

  async function fetchLiveOverview(manual = false) {
    const btn = document.getElementById('btn-sync-now');
    if (manual && btn) btn.classList.add('is-spinning');
    try {
      const endpoint = manual ? '/api/refresh' : '/api/overview';
      const method = manual ? 'POST' : 'GET';
      const res = await fetch(endpoint, { method, cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const ov = await res.json();
      if (ov && Array.isArray(ov.matches)) {
        const changed = ov.updatedAt && ov.updatedAt !== state.lastKnownUpdatedAt;
        state.overview = hydrateOverviewWithV2Agent(ov, state.detailsById);
        state.isLiveServer = true;
        state.lastKnownUpdatedAt = ov.updatedAt || state.lastKnownUpdatedAt;
        if (!state.selectedMatchId && ov.matches.length) {
          state.selectedMatchId = ov.matches[0].id;
        }
        renderAll();
        if (state.selectedMatchId) {
          ensureMatchDetail(state.selectedMatchId, manual);
        }
        if (manual) {
          showAutoToast(`即時盤口已刷新 · ${ov.updatedAt}`);
        } else if (changed) {
          showAutoToast(`自動更新 · 13家水位已同步 (${ov.updatedAt.slice(11, 19)})`);
        }
      }
    } catch (_err) {
      // Static hosting mode: reload live_snapshot.js seamlessly
      await hotReloadStaticSnapshot();
      if (manual) {
        showAutoToast(`已同步最新實盤快照 · ${state.overview?.updatedAt || ''}`);
      }
      updateSyncStatusLabel();
    } finally {
      if (btn) btn.classList.remove('is-spinning');
      state.autoCountdown = AUTO_UPDATE_INTERVAL_SEC;
      updateAutoToggleUi();
    }
  }

  function updateAutoToggleUi() {
    const btn = document.getElementById('btn-auto-toggle');
    const lbl = document.getElementById('auto-toggle-label');
    if (!btn || !lbl) return;
    btn.classList.toggle('is-auto-on', state.autoUpdateEnabled);
    lbl.textContent = state.autoUpdateEnabled ? `自動 ${state.autoCountdown}s` : '自動關';
  }

  function startAutoUpdateLoop() {
    updateAutoToggleUi();
    // Immediate version check on startup + whenever user switches back to the iOS PWA/Safari tab
    checkAppVersion(false);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        checkAppVersion(false);
        if (state.autoUpdateEnabled) fetchLiveOverview(false);
      }
    });
    window.addEventListener('pageshow', (ev) => {
      if (ev.persisted) checkAppVersion(false);
    });

    setInterval(() => {
      if (!state.autoUpdateEnabled || document.hidden) return;
      state.autoCountdown -= 1;
      if (state.autoCountdown <= 0) {
        state.autoCountdown = AUTO_UPDATE_INTERVAL_SEC;
        fetchLiveOverview(false);
      }
      updateAutoToggleUi();
    }, 1000);

    setInterval(() => {
      if (!document.hidden) checkAppVersion(false);
    }, 30000);
  }

  function connectSseStream() {
    if (typeof EventSource === 'undefined') return;
    try {
      const es = new EventSource('/api/stream');
      es.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'connected') {
            state.isLiveServer = true;
            updateSyncStatusLabel();
          } else if (msg.type === 'sync' && state.autoUpdateEnabled) {
            fetchLiveOverview(false);
          }
        } catch (_e) {
          // ignore malformed SSE packet
        }
      };
      es.onerror = () => es.close();
    } catch (_e) {
      // ignore SSE error on static hosting
    }
  }

  async function ensureMatchDetail(matchId, force = false) {
    if (!matchId) return;
    if (!force && state.detailsById[matchId]) {
      renderInspector();
      return;
    }
    state.loadingDetailId = matchId;
    renderInspector();
    try {
      const res = await fetch(`/api/match/${encodeURIComponent(matchId)}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = await res.json();
      if (payload) {
        const { match: updatedMatch, ...det } = payload;
        state.detailsById[matchId] = det;
        if (updatedMatch && state.overview && Array.isArray(state.overview.matches)) {
          const idx = state.overview.matches.findIndex((m) => m.id === matchId);
          if (idx !== -1) state.overview.matches[idx] = updatedMatch;
        }
      }
    } catch (_e) {
      // fallback to snapshot
    } finally {
      if (state.loadingDetailId === matchId) state.loadingDetailId = null;
      renderAll();
    }
  }

  function updateSyncStatusLabel() {
    const el = document.getElementById('live-sync-text');
    const dot = document.getElementById('live-sync-dot');
    if (!el || !state.overview) return;
    const c = state.overview.counts || {};
    const h = state.overview.engineHealth || null;
    const timePart = (state.overview.updatedAt || '').replace(/^20\d\d-/, '').replace(' HKT', '');

    if (h && h.mode === 'DEGRADED_BACKOFF') {
      el.textContent = `限流保護降級中 (${h.retryInSec}s後續更) · 保留快照 ${timePart}`;
    } else if (h && h.mode === 'OFFICIAL_API') {
      el.textContent = `官方API直連 · ${timePart} · ${c.openMarketTotal || 0} 場開盤`;
    } else if (state.isLiveServer) {
      const saved = (h?.stats?.cache304Hits || 0) + (h?.stats?.settledSkips || 0);
      el.textContent = `分層快取實時 · ${timePart} · ${c.openMarketTotal || 0} 場${saved > 0 ? ` (省${saved}次請求)` : ''}`;
    } else {
      el.textContent = `實盤快照 · ${timePart} · ${c.openMarketTotal || 0} 場開盤`;
    }
    if (dot) dot.classList.toggle('is-live-red', (c.liveTotal || 0) > 0);
  }

  function getFilteredMatches() {
    if (!state.overview || !Array.isArray(state.overview.matches)) return [];
    let list = [...state.overview.matches];

    if (state.mode === 'hkjc') {
      list = list.filter((m) => m.isHkjc);
    } else if (state.mode === 'live') {
      list = list.filter((m) => m.status.group === 'live');
    } else if (state.mode === 'results') {
      list = list.filter((m) => m.status.group === 'finished');
    } else if (state.mode === 'agent') {
      list = list.filter((m) => m.status.group !== 'finished');
    }

    const sf = state.subFilter;
    if (sf === 'upcoming') list = list.filter((m) => m.status.group === 'upcoming');
    else if (sf === 'focus') list = list.filter((m) => m.isFocusLeague);
    else if (sf === 'live' || sf === 'hkjc_live') list = list.filter((m) => m.status.group === 'live');
    else if (sf === 'finished' || sf === 'hkjc_results') list = list.filter((m) => m.status.group === 'finished');
    else if (sf === 'elite_sa' || sf === 'hkjc_sa' || sf === 'agent_sa' || sf === 'live_high' || sf === 'res_sa') {
      list = list.filter((m) => {
        const t = m.agentReport?.instantPrediction?.tier;
        return t === 'S' || t === 'A';
      });
    } else if (sf === 'ht_over' || sf === 'hkjc_ht_over' || sf === 'agent_ht_over') {
      list = list.filter((m) => m.agentReport?.halfTimeAnalysis?.isStrongHtOver);
      list.sort(
        (a, b) =>
          (b.agentReport?.halfTimeAnalysis?.confidence || 0) -
          (a.agentReport?.halfTimeAnalysis?.confidence || 0)
      );
    } else if (sf === 'live_ht') {
      list = list.filter((m) => m.status.code === 1);
    } else if (sf === 'reverse_trap' || sf === 'hkjc_trap' || sf === 'agent_trap') {
      list = list.filter((m) => m.agentReport?.traderSurveillance?.hasReverseTrap);
    } else if (sf === 'live_hkjc' || sf === 'res_hkjc' || sf === 'agent_hkjc') {
      list = list.filter((m) => m.isHkjc);
    } else if (sf === 'res_hit') {
      list = list.filter((m) => m.settlement?.instantAgentHit === '命中');
    }

    if (state.mode === 'agent' && sf !== 'agent_ht_over') {
      list.sort(
        (a, b) =>
          (b.agentReport?.instantPrediction?.confidence || 0) -
          (a.agentReport?.instantPrediction?.confidence || 0)
      );
    }

    if (state.league !== 'ALL') {
      list = list.filter((m) => m.leagueHk === state.league);
    }

    if (state.search) {
      const q = state.search.toLowerCase();
      list = list.filter(
        (m) =>
          (m.homeHk || '').toLowerCase().includes(q) ||
          (m.awayHk || '').toLowerCase().includes(q) ||
          (m.leagueHk || '').toLowerCase().includes(q) ||
          (m.hkjcCode || '').toLowerCase().includes(q) ||
          (m.agentReport?.traderSurveillance?.trapHeadline || '').toLowerCase().includes(q) ||
          (m.agentReport?.halfTimeAnalysis?.verdict || '').toLowerCase().includes(q)
      );
    }

    return list;
  }

  function renderCountsAndNav() {
    if (!state.overview) return;
    const c = state.overview.counts || {};
    const pairs = [
      ['cnt-all', 'mob-cnt-all', c.openMarketTotal || 0],
      ['cnt-hkjc', 'mob-cnt-hkjc', c.hkjcTotal || 0],
      ['cnt-live', 'mob-cnt-live', c.liveTotal || 0],
      ['cnt-results', 'mob-cnt-results', c.finishedTotal || 0],
      ['cnt-agent', 'mob-cnt-agent', c.eliteTotal || 0],
    ];
    for (const [dId, mId, val] of pairs) {
      const dEl = document.getElementById(dId);
      const mEl = document.getElementById(mId);
      if (dEl) dEl.textContent = String(val);
      if (mEl) mEl.textContent = String(val);
    }
    document.querySelectorAll('.mode-btn, .mob-tab-btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.mode === state.mode);
    });
    updateSyncStatusLabel();
  }

  function renderDynamicIsland() {
    const bar = document.getElementById('dynamic-island-bar');
    if (!bar || !state.overview) return;
    const matches = state.overview.matches || [];
    const liveList = matches.filter((m) => m.status.group === 'live');
    const hkjcList = matches.filter((m) => m.isHkjc);
    const trapCount = matches.filter(
      (m) => m.status.group !== 'finished' && m.agentReport?.traderSurveillance?.hasReverseTrap
    ).length;

    const pills = [
      `<button type="button" class="island-pill is-parlay-tag" data-jump-mode="agent">★ 每日3條精選過關</button>`,
      `<button type="button" class="island-pill is-live-tag" data-jump-mode="live">● 滾球直擊 ${liveList.length} 場</button>`,
      `<button type="button" class="island-pill is-hkjc-tag" data-jump-mode="hkjc">馬會專區 ${hkjcList.length} 場</button>`,
    ];

    if (trapCount > 0) {
      pills.push(
        `<button type="button" class="island-pill" data-jump-trap="1">⚠️ 反向誘盤警號 ${trapCount} 場</button>`
      );
    }

    for (const lm of liveList.slice(0, 5)) {
      const minTxt = lm.status.minute ? `${lm.status.minute}'` : lm.status.label;
      const lmNames = getDisplayNames(lm);
      pills.push(
        `<button type="button" class="island-pill" data-select-mid="${esc(lm.id)}">` +
          `<span style="color:var(--ios-red);font-weight:800">${esc(minTxt)}</span> ` +
          `<span>${esc(lmNames.home)} ${lm.homeScore ?? 0}-${lm.awayScore ?? 0} ${esc(lmNames.away)}</span>` +
        `</button>`
      );
    }

    bar.innerHTML = pills.join('');
  }

  function renderSubFiltersAndLeagues() {
    const wrap = document.getElementById('subfilter-chips');
    if (wrap) {
      const defs = SUBFILTERS_BY_MODE[state.mode] || SUBFILTERS_BY_MODE.all;
      wrap.innerHTML = defs
        .map((f) => {
          const active = state.subFilter === f.id ? 'is-active' : '';
          const extra = f.hkjc ? 'is-hkjc-chip' : f.amber ? 'is-amber-chip' : '';
          return `<button type="button" id="subchip-${esc(f.id)}" class="filter-chip ${extra} ${active}" data-subfilter="${esc(f.id)}">${esc(f.label)}</button>`;
        })
        .join('');
    }

    const sel = document.getElementById('league-filter-select');
    if (sel && state.overview) {
      const leagues = state.overview.leagues || [];
      const current = state.league;
      const opts = [`<option value="ALL">全部開盤聯賽 (${leagues.length})</option>`];
      for (const lg of leagues) {
        const cnt = state.mode === 'hkjc' ? lg.hkjc : lg.total;
        if (state.mode === 'hkjc' && !lg.hkjc) continue;
        opts.push(
          `<option value="${esc(lg.name)}" ${current === lg.name ? 'selected' : ''}>${esc(lg.name)} (${cnt})</option>`
        );
      }
      sel.innerHTML = opts.join('');
    }
  }

  function renderDailyParlays() {
    const deck = document.getElementById('daily-parlays-container');
    if (!deck || !state.overview) return;
    const showDeck = state.mode === 'agent' && state.subFilter === 'default';
    const parlays = state.overview.dailyParlays || [];
    if (!showDeck || !parlays.length) {
      deck.hidden = true;
      deck.innerHTML = '';
      return;
    }

    const ps = state.overview.dragonLearning?.parlayStats || null;
    const fmtPct = (v) => (v === null || v === undefined ? '待結算' : `${v}%`);
    const parlayStatsBar = ps
      ? `
      <section class="parlay-stats-strip ios-glass tabular" aria-label="每日過關勝率總覽">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:8px">
          <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">
            <strong style="font-size:13.5px;color:var(--ios-green)">每日過關實戰勝率與自動覆盤</strong>
            <span class="hkjc-pill">追蹤中 ${ps.pendingCount || 0} 票</span>
          </div>
          <span style="font-size:11.5px;color:var(--text-secondary)">
            穩膽2串1: ${ps.byTone?.safe?.hit || 0}中${ps.byTone?.safe?.miss || 0}斷 ｜
            混合3串1: ${ps.byTone?.balanced?.hit || 0}中${ps.byTone?.balanced?.miss || 0}斷 ｜
            狙擊2串1: ${ps.byTone?.sniper?.hit || 0}中${ps.byTone?.sniper?.miss || 0}斷
          </span>
        </div>
        <div style="display:flex;gap:14px;flex-wrap:wrap;font-size:12px">
          <div>過關全中勝率：<strong style="color:var(--ios-green);font-size:14px">${fmtPct(ps.ticketHitRate)}</strong> <span style="color:var(--text-muted)">(${esc(ps.ticketRecord || '0中 0斷')})</span></div>
          <div>過關單關命中率：<strong style="color:var(--ios-amber);font-size:14px">${fmtPct(ps.legHitRate)}</strong> <span style="color:var(--text-muted)">(${esc(ps.legRecord || '0中 0失')})</span></div>
        </div>
      </section>`
      : '';

    deck.hidden = false;
    deck.innerHTML =
      parlayStatsBar +
      parlays
        .map(
          (p) => `
      <section class="parlay-card ios-glass tabular is-${esc(p.tone || 'safe')}" aria-label="${esc(p.badge)}">
        <div class="parlay-head">
          <div>
            <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">
              <span class="tier-pill is-${p.tone === 'safe' ? 'A' : p.tone === 'sniper' ? 'S' : 'B'}">${esc(p.badge)}</span>
              <strong style="font-size:14.5px">${esc(p.title)}</strong>
            </div>
            <div style="font-size:12px;color:var(--text-secondary);margin-top:3px">${esc(p.strategy)}</div>
          </div>
          <div class="parlay-odds-badge">預計總賠 ${fmtNum(p.totalOdds)}x</div>
        </div>
        <div class="parlay-legs">
          ${(p.legs || [])
            .map(
              (leg, idx) => `
            <div class="parlay-leg-row" data-select-mid="${esc(leg.matchId)}">
              <div class="parlay-leg-left">
                <div style="font-size:11.5px;color:var(--text-muted)">
                  第 ${idx + 1} 關 · ${esc(leg.league)} ${leg.hkjcCode ? `<span class="hkjc-pill">${esc(leg.hkjcCode)}</span>` : ''} ${leg.earlyAligned ? `<span class="dl-gen-pill">初即同向鎖定</span>` : ''} · ${esc(leg.kickoff)}
                </div>
                <div style="font-size:13.5px;font-weight:700">${esc(leg.matchLabel)}</div>
                <div style="font-size:11.5px;color:var(--text-secondary)">${esc(leg.reason)}</div>
              </div>
              <div class="parlay-leg-right">
                <div style="font-size:13px;font-weight:800;color:var(--ios-amber)">${esc(leg.pick)}</div>
                <div style="font-size:11px;color:var(--text-muted)">${esc(leg.marketTag)} · @${fmtNum(leg.odds)} · ${leg.initConfidence ? `初${leg.initConfidence}%/` : ''}即${leg.confidence}%</div>
              </div>
            </div>`
            )
            .join('')}
        </div>
      </section>`
        )
        .join('');
  }

  function renderDragonLearningCard() {
    const host = document.getElementById('dragon-learning-container');
    if (!host || !state.overview) return;
    const dl = state.overview.dragonLearning;
    const showCard = (state.mode === 'results' || state.mode === 'agent') && Boolean(dl);
    if (!showCard) {
      host.hidden = true;
      host.innerHTML = '';
      return;
    }

    const wr = dl.winRates || {};
    const ps = dl.parlayStats || {};
    const fmtRate = (v) => (v === null || v === undefined ? '—' : `${v}%`);
    const weightsHtml = (dl.weightItems || [])
      .map((w) => {
        const cls = w.weight >= 1.04 ? 'is-boosted' : w.weight <= 0.96 ? 'is-dampened' : '';
        return `<span class="dl-weight-chip ${cls}">${esc(w.label)} ${Number(w.weight).toFixed(2)}x</span>`;
      })
      .join('');

    const parlayReviews = (ps.recentParlayReviews || []).slice(0, 4);
    const parlayReviewHtml = parlayReviews.length
      ? `
        <div style="margin:10px 0 6px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
          <strong style="font-size:12.5px;color:var(--ios-green)">每日過關自動覆盤紀錄（全中 ${fmtRate(ps.ticketHitRate)} · 單關 ${fmtRate(ps.legHitRate)}）</strong>
          <span style="font-size:11px;color:var(--text-muted)">${esc(ps.ticketRecord || '0中 0斷')} ｜ 待結算 ${ps.pendingCount || 0} 票</span>
        </div>
        <div class="parlay-review-list">
          ${parlayReviews
            .map((pr) => {
              const isHit = pr.status === '過關命中';
              const isMiss = pr.status === '斷關未中';
              const cls = isHit ? 'is-hit' : isMiss ? 'is-miss' : '';
              const badgeCls = isHit ? 'is-hit' : isMiss ? 'is-miss' : 'is-push';
              return `
                <div class="parlay-review-card ${cls}">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
                    <div style="font-size:12px;font-weight:800">
                      <span class="hkjc-pill" style="margin-right:4px">${esc(pr.badge)}</span>
                      ${esc(pr.title)} <span style="font-weight:600;color:var(--text-muted)">(${esc(pr.date)} · ${fmtNum(pr.totalOdds)}x)</span>
                    </div>
                    <span class="dl-pm-cause ${badgeCls}">${esc(pr.status)}</span>
                  </div>
                  <div class="parlay-review-legs">
                    ${(pr.legs || [])
                      .map((lg, idx) => {
                        const lCls = lg.status === '命中' ? 'is-hit' : lg.status === '未中' ? 'is-miss' : 'is-push';
                        return `
                          <div class="parlay-review-leg-row" data-select-mid="${esc(lg.matchId)}">
                            <span>第${idx + 1}關 · ${esc(lg.matchLabel)} (${esc(lg.score || '—')}) · <strong>${esc(lg.pick)}</strong></span>
                            <span class="dl-pm-cause ${lCls}">${esc(lg.status)}</span>
                          </div>`;
                      })
                      .join('')}
                  </div>
                  <div style="font-size:11.5px;color:var(--text-secondary)">${esc(pr.postMortemNote)}</div>
                </div>`;
            })
            .join('')}
        </div>`
      : `
        <div style="margin:8px 0;padding:8px 10px;border-radius:11px;background:var(--surface-subtle);font-size:11.5px;color:var(--text-secondary)">
          <strong style="color:var(--ios-green)">每日過關自動追蹤中</strong>（現有 ${ps.pendingCount || 0} 票待全數完場結算）：每當過關各關完場，系統會自動計算過關全中勝率、單關命中率並標出斷關原因。
        </div>`;

    const recent = (dl.recentPostMortems || []).slice(0, 5);
    const recentHtml = recent.length
      ? `<div style="margin:10px 0 6px;font-size:12.5px;font-weight:800;color:var(--text-primary)">最近單場自動覆盤摘要</div>
        <div class="dl-pm-list">
          ${recent
            .map((pm) => {
              const cls = pm.ahStatus === '命中' ? 'is-hit' : pm.ahStatus === '未中' ? 'is-miss' : 'is-push';
              return `
                <div class="dl-pm-row" data-select-mid="${esc(pm.matchId)}">
                  <div style="min-width:0;flex:1">
                    <div style="font-size:12px;font-weight:700">
                      <span class="tier-pill is-${esc(pm.tier || 'B')}" style="margin-right:4px">${esc(pm.tier || 'B')}級</span>
                      ${esc(pm.league)} · ${esc(pm.matchLabel)} <strong style="color:var(--ios-amber)">(${esc(pm.score)})</strong>
                    </div>
                    <div style="font-size:11.5px;color:var(--text-secondary);margin-top:2px">${esc(pm.lessonNote)}</div>
                  </div>
                  <div style="display:flex;flex-direction:column;align-items:flex-end;gap:3px;flex-shrink:0">
                    <span class="dl-pm-cause ${cls}">${esc(pm.ahStatus)} · ${esc(pm.rootCauseTag)}</span>
                    <span style="font-size:10.5px;color:var(--text-muted)">大細:${esc(pm.ouStatus)} / 半大:${esc(pm.htStatus)}</span>
                  </div>
                </div>`;
            })
            .join('')}
        </div>`
      : `<div style="font-size:12px;color:var(--text-muted)">系統已開啟背景自動覆盤：每當有賽事完場，龍帥會自動核對亞盤／大小球／半大賽果、拆解錯因並校準權重。</div>`;

    host.hidden = false;
    host.innerHTML = `
      <section class="dragon-learning-card ios-glass tabular" aria-label="龍帥 v3.1 自我進化與過關覆盤儀表板">
        <div class="dl-head">
          <div>
            <div class="dl-title-row">
              <strong style="font-size:14.5px;color:var(--ios-amber)">龍帥 v3.3 四線自我進化 · 過關與早盤覆盤</strong>
              <span class="dl-gen-pill">第 ${dl.generation || 1} 代權重</span>
              <span class="hkjc-pill">已自動覆盤 ${wr.reviewedMatches || 0} 場</span>
            </div>
            <div style="font-size:11.5px;color:var(--text-secondary);margin-top:3px">
              初預測＋即時亞盤＋大小球＋半大四線獨立學習；過關強制鎖定高信心初預測且初即同向場次
            </div>
          </div>
          ${dl.updatedAt ? `<span style="font-size:11px;color:var(--text-muted)">最近覆盤 ${esc(dl.updatedAt)}</span>` : ''}
        </div>

        <div class="dl-metrics-grid">
          <div class="dl-metric-card">
            <div class="dl-metric-label">S/A 重心 / 總亞盤</div>
            <div class="dl-metric-val" style="color:var(--ios-green)">${fmtRate(wr.saHitRate)} / ${fmtRate(wr.ahHitRate)}</div>
            <div class="dl-metric-sub">S/A ${esc(wr.saRecord || '0中 0失')}</div>
          </div>
          <div class="dl-metric-card">
            <div class="dl-metric-label">初預測 / 高信心(≥72%)</div>
            <div class="dl-metric-val" style="color:var(--ios-blue)">${fmtRate(wr.initHitRate)} / ${fmtRate(wr.initHighHitRate)}</div>
            <div class="dl-metric-sub">初盤 ${esc(wr.initRecord || '待累積')}</div>
          </div>
          <div class="dl-metric-card">
            <div class="dl-metric-label">過關全中 / 單關</div>
            <div class="dl-metric-val" style="color:var(--ios-amber)">${fmtRate(ps.ticketHitRate)} / ${fmtRate(ps.legHitRate)}</div>
            <div class="dl-metric-sub">${esc(ps.ticketRecord || '0中 0斷')} · 待結 ${ps.pendingCount || 0}</div>
          </div>
          <div class="dl-metric-card">
            <div class="dl-metric-label">大細 / 半大勝率</div>
            <div class="dl-metric-val" style="color:var(--ios-teal)">${fmtRate(wr.ouHitRate)} / ${fmtRate(wr.htHitRate)}</div>
            <div class="dl-metric-sub">大細 ${esc(wr.ouRecord || '0中 0失')}</div>
          </div>
        </div>

        <div class="dl-weight-pills">${weightsHtml}</div>
        ${parlayReviewHtml}
        ${recentHtml}
      </section>`;
  }

  function renderModeSummaryBanner(filteredList) {
    const box = document.getElementById('mode-summary-banner');
    if (!box || !state.overview) return;
    const c = state.overview.counts || {};
    const allMatches = state.overview.matches || [];

    if (state.mode === 'hkjc') {
      const hkList = allMatches.filter((m) => m.isHkjc);
      const saCnt = hkList.filter((m) => ['S', 'A'].includes(m.agentReport?.instantPrediction?.tier)).length;
      const htCnt = hkList.filter((m) => m.agentReport?.halfTimeAnalysis?.isStrongHtOver).length;
      box.innerHTML = `
        <div>
          <div style="font-size:13.5px;font-weight:800;color:var(--ios-green)">香港賽馬會（足智彩）獨立開盤專區</div>
          <div style="font-size:12px;color:var(--text-secondary)">同步追蹤馬會主客和／讓球／半場大細與13家外圍反向誘盤交叉對照</div>
        </div>
        <div class="summary-metrics">
          <div class="metric-block"><span class="metric-label">馬會開盤</span><span class="metric-val">${hkList.length} 場</span></div>
          <div class="metric-block"><span class="metric-label">S/A級重心</span><span class="metric-val" style="color:var(--ios-amber)">${saCnt} 場</span></div>
          <div class="metric-block"><span class="metric-label">馬會半大</span><span class="metric-val" style="color:var(--ios-teal)">${htCnt} 場</span></div>
        </div>`;
      return;
    }

    if (state.mode === 'live') {
      const liveList = allMatches.filter((m) => m.status.group === 'live');
      const htLive = liveList.filter((m) => m.status.code === 1).length;
      box.innerHTML = `
        <div>
          <div style="font-size:13.5px;font-weight:800;color:var(--ios-red)">即場滾球操盤與半大狙擊中心</div>
          <div style="font-size:12px;color:var(--text-secondary)">自動每 20 秒同步滾球讓球、滾球大小、上半場半大窗口及實時壓制力</div>
        </div>
        <div class="summary-metrics">
          <div class="metric-block"><span class="metric-label">進行中滾球</span><span class="metric-val" style="color:var(--ios-red)">${liveList.length} 場</span></div>
          <div class="metric-block"><span class="metric-label">上半場進行中</span><span class="metric-val" style="color:var(--ios-teal)">${htLive} 場</span></div>
        </div>`;
      return;
    }

    if (state.mode === 'results') {
      const fin = allMatches.filter((m) => m.status.group === 'finished' && m.settlement);
      const saFin = fin.filter((m) => ['S', 'A'].includes(m.agentReport?.instantPrediction?.tier));
      const saHits = saFin.filter((m) => m.settlement.instantAgentHit === '命中').length;
      const saDec = saFin.filter((m) => m.settlement.instantAgentHit === '命中' || m.settlement.instantAgentHit === '未中').length;
      const allHits = fin.filter((m) => m.settlement.instantAgentHit === '命中').length;
      const allDec = fin.filter((m) => m.settlement.instantAgentHit === '命中' || m.settlement.instantAgentHit === '未中').length;
      box.innerHTML = `
        <div>
          <div style="font-size:13.5px;font-weight:800">完場賽果 · 龍帥 v3 自動覆盤與分級結算</div>
          <div style="font-size:12px;color:var(--text-secondary)">完場後自動拆解預測錯因並校準權重，同步結算終盤讓球、大小球及半大</div>
        </div>
        <div class="summary-metrics">
          <div class="metric-block"><span class="metric-label">已完場</span><span class="metric-val">${fin.length} 場</span></div>
          <div class="metric-block"><span class="metric-label">S/A重心勝率</span><span class="metric-val" style="color:var(--ios-green)">${saDec ? `${Math.round((saHits * 100) / saDec)}%` : '—'}</span></div>
          <div class="metric-block"><span class="metric-label">全場總命中</span><span class="metric-val">${allDec ? `${Math.round((allHits * 100) / allDec)}%` : '—'}</span></div>
        </div>`;
      return;
    }

    if (state.mode === 'agent') {
      box.innerHTML = `
        <div>
          <div style="font-size:13.5px;font-weight:800;color:var(--ios-amber)">龍帥 v3 · 自我進化長勝將軍 × 操盤手暗戰雷達</div>
          <div style="font-size:12px;color:var(--text-secondary)">六維交叉驗證結合自動背景覆盤權重學習、24小時監控反向誘盤，生成每日 3 條過關</div>
        </div>
        <div class="summary-metrics">
          <div class="metric-block"><span class="metric-label">每日過關</span><span class="metric-val" style="color:var(--ios-amber)">${(state.overview.dailyParlays || []).length} 條</span></div>
          <div class="metric-block"><span class="metric-label">S/A級重心</span><span class="metric-val" style="color:var(--ios-green)">${c.eliteTotal || 0} 場</span></div>
          <div class="metric-block"><span class="metric-label">半大精選</span><span class="metric-val" style="color:var(--ios-teal)">${c.htOverTotal || 0} 場</span></div>
        </div>`;
      return;
    }

    box.innerHTML = `
      <div>
        <div style="font-size:13.5px;font-weight:800">全球有開盤足球賽事總覽</div>
        <div style="font-size:12px;color:var(--text-secondary)">實時聚合主流 13 家外圍初即水位、半大盤口、滾球與完場賽果，自動識別反向誘盤</div>
      </div>
      <div class="summary-metrics">
        <div class="metric-block"><span class="metric-label">有開盤</span><span class="metric-val">${c.openMarketTotal || 0}</span></div>
        <div class="metric-block"><span class="metric-label">馬會</span><span class="metric-val" style="color:var(--ios-green)">${c.hkjcTotal || 0}</span></div>
        <div class="metric-block"><span class="metric-label">滾球</span><span class="metric-val" style="color:var(--ios-red)">${c.liveTotal || 0}</span></div>
        <div class="metric-block"><span class="metric-label">半大熱</span><span class="metric-val" style="color:var(--ios-teal)">${c.htOverTotal || 0}</span></div>
      </div>`;
  }

  function renderMatchList() {
    const container = document.getElementById('matches-list-container');
    if (!container) return;
    const list = getFilteredMatches();
    renderModeSummaryBanner(list);
    renderDragonLearningCard();
    renderDailyParlays();

    if (!list.length) {
      container.innerHTML = `<div class="ios-glass empty-placeholder" style="border-radius:20px">當前篩選條件下暫無符合的開盤場次，請切換上方標籤或聯賽。</div>`;
      return;
    }

    container.innerHTML = list
      .map((m) => {
        const isSelected = m.id === state.selectedMatchId;
        const isLive = m.status.group === 'live';
        const isFin = m.status.group === 'finished';
        const stCls = isLive ? 'is-live' : isFin ? 'is-finished' : '';
        const stText = isLive
          ? `● ${m.status.label}${m.status.minute ? ` ${m.status.minute}'` : ''}`
          : isFin
          ? '完場 FT'
          : `${m.dateMd || ''} ${m.kickoff || ''}`;

        const ah = m.odds?.ah || {};
        const ou = m.odds?.ou || {};
        const dispAhLine = isLive && ah.runLine !== null ? ah.runLineHk : ah.liveLineHk || ah.openLineHk || '平手';
        const dispAhH = isLive && ah.runHome !== null ? ah.runHome : ah.liveHome;
        const dispAhA = isLive && ah.runAway !== null ? ah.runAway : ah.liveAway;
        const ahDirCls =
          ah.openHome && dispAhH
            ? dispAhH < ah.openHome - 0.005
              ? 'water-down'
              : dispAhH > ah.openHome + 0.005
              ? 'water-up'
              : ''
            : '';
        const ahArrow = ahDirCls === 'water-down' ? '↓' : ahDirCls === 'water-up' ? '↑' : '';
        const dispOuLine = isLive && ou.runLine !== null ? ou.runLineHk : ou.liveLineHk || ou.openLineHk || '2.5球';
        const dispOuO = isLive && ou.runOver !== null ? ou.runOver : ou.liveOver;

        const initP = m.agentReport?.initialPrediction;
        const instP = m.agentReport?.instantPrediction;
        const htA = m.agentReport?.halfTimeAnalysis;
        const surv = m.agentReport?.traderSurveillance;
        const isFlip = instP?.alignmentTone === 'flip';

        let predictionBarHtml = '';
        if (isFin && m.settlement) {
          const ahOut = m.settlement.ahOutcome?.label || '完場';
          const ouOut = m.settlement.ouOutcome?.label || '';
          const hit = m.settlement.instantAgentHit;
          const pmTag = m.postMortem?.rootCauseTag || '';
          const barCls = hit === '命中' ? 'is-settled-hit' : hit === '未中' ? 'is-settled-miss' : '';
          predictionBarHtml = `
            <div class="card-prediction-bar ${barCls}">
              <div class="card-pred-main">
                <span class="card-pred-pick" style="color:${hit === '命中' ? 'var(--ios-green)' : hit === '未中' ? 'var(--ios-red)' : 'var(--text-primary)'}">
                  完場結算：${esc(ahOut)}${ouOut ? ` ｜ ${esc(ouOut)}` : ''}
                </span>
                ${hit ? `<span class="settle-chip ${hit === '命中' ? 'is-win' : 'is-loss'}">龍帥${esc(hit)}</span>` : ''}
              </div>
              <div class="card-pred-sub">
                <span>原預測：${esc(instP?.ahPick || '—')}</span>
                ${pmTag ? `<span class="pred-mini-tag">${esc(pmTag)}</span>` : ''}
              </div>
            </div>`;
        } else if (initP && instP) {
          const alignLabel = isFlip ? '臨場轉向' : instP.alignmentTone === 'boost' ? '初即共振' : '初盤一致';
          predictionBarHtml = `
            <div class="card-prediction-bar">
              <div class="card-pred-main">
                <span class="card-pred-pick">主推：${esc(instP.ahPick)}</span>
                <span class="card-pred-conf">${esc(instP.tier || 'B')}級 · 信心 ${instP.confidence}%</span>
              </div>
              <div class="card-pred-sub">
                <div class="card-pred-pills">
                  <span class="pred-mini-tag">${esc(instP.ouPick)}</span>
                  ${htA && htA.isStrongHtOver ? `<span class="pred-mini-tag is-ht">半大 ${htA.confidence}%</span>` : ''}
                  <span class="pred-mini-tag ${isFlip ? 'is-flip' : ''}">${esc(alignLabel)}（初:${esc(initP.pickTeam)}）</span>
                </div>
              </div>
            </div>`;
        }

        const dispNames = getDisplayNames(m);
        return `
          <article class="match-card ios-glass tabular ${isSelected ? 'is-selected' : ''}" id="match-card-${esc(m.id)}" data-mid="${esc(m.id)}">
            <div class="card-meta-row">
              <div class="meta-left">
                <span class="league-tag">
                  <span class="league-dot" style="background:${esc(m.leagueColor || '#0A84FF')}"></span>
                  <span>${esc(dispNames.league)}</span>
                </span>
                ${m.isHkjc ? `<span class="hkjc-pill">馬會 ${esc(m.hkjcCode || '')}</span>` : ''}
                ${instP?.tier ? `<span class="tier-pill is-${esc(instP.tier)}">${esc(instP.tier)}級</span>` : ''}
                ${surv?.hasReverseTrap ? `<span class="trap-mini-pill">反向誘盤</span>` : ''}
              </div>
              <div class="meta-right">
                <span class="book-coverage-pill">${m.activeBookmakerCount || 1}/13家</span>
                <span class="status-pill ${stCls}">${esc(stText)}</span>
              </div>
            </div>

            <div class="card-teams-row">
              <div class="team-side is-home">
                ${m.homeRed > 0 ? `<span class="card-badge-red">${m.homeRed}</span>` : ''}
                ${m.homeRank ? `<span class="rank-sup">[${esc(m.homeRank)}]</span>` : ''}
                <span class="team-name">${esc(dispNames.home)}</span>
              </div>
              <div class="score-center">
                <span class="score-digits ${isLive ? 'is-live-score' : ''}">
                  ${m.homeScore !== null && m.awayScore !== null ? `${m.homeScore} : ${m.awayScore}` : 'VS'}
                </span>
                ${m.htScore ? `<span class="ht-sub">半 ${esc(m.htScore)}</span>` : ''}
              </div>
              <div class="team-side is-away">
                <span class="team-name">${esc(dispNames.away)}</span>
                ${m.awayRank ? `<span class="rank-sup">[${esc(m.awayRank)}]</span>` : ''}
                ${m.awayRed > 0 ? `<span class="card-badge-red">${m.awayRed}</span>` : ''}
              </div>
            </div>

            <div class="card-odds-strip">
              <div class="odds-pair-group">
                <span class="odds-mini-tag">
                  ${isLive ? '滾亞' : '亞盤'} <strong>${esc(dispAhLine)}</strong>
                  <span class="${ahDirCls}">${fmtNum(dispAhH)}${ahArrow}</span>/${fmtNum(dispAhA)}
                </span>
                <span class="odds-mini-tag">大細 <strong>${esc(dispOuLine)}</strong> ${fmtNum(dispOuO)}</span>
              </div>
            </div>
            ${predictionBarHtml}
          </article>
        `;
      })
      .join('');
  }

  function renderInspector() {
    const root = document.getElementById('inspector-content-root');
    if (!root || !state.overview) return;
    const match = (state.overview.matches || []).find((m) => m.id === state.selectedMatchId);
    if (!match) {
      root.innerHTML = `<div class="empty-placeholder">請點選任一開盤賽事以檢視 13 家外圍水位、操盤手反向偵測、半大分析及雙階段預測。</div>`;
      return;
    }

    const mobCode = document.getElementById('mobile-inspector-code');
    if (mobCode) mobCode.textContent = `${match.leagueHk} ${match.isHkjc ? `· ${match.hkjcCode}` : ''}`;

    const detail = state.detailsById[match.id] || null;
    const isLoading = state.loadingDetailId === match.id;
    const isLive = match.status.group === 'live';
    const isFin = match.status.group === 'finished';

    const report =
      window.FootballTraderAgent && detail
        ? window.FootballTraderAgent.analyzeMatch(match, detail, state.overview?.dragonLearning || null)
        : match.agentReport;

    const statusBadge = isLive
      ? `<span class="status-pill is-live">● ${esc(match.status.label)} ${esc(match.status.minute ? `${match.status.minute}'` : '')}</span>`
      : isFin
      ? `<span class="status-pill is-finished">完場賽果 FT</span>`
      : `<span class="status-pill">${esc(match.dateMd)} ${esc(match.kickoff)} HKT</span>`;

    let tabBodyHtml = '';
    if (state.inspectorTab === 'agent') {
      tabBodyHtml = buildDualAgentTabHtml(match, detail, report);
    } else if (state.inspectorTab === 'odds13') {
      tabBodyHtml = buildBookmakers13TabHtml(match, detail, isLoading);
    } else if (state.inspectorTab === 'intel') {
      tabBodyHtml = buildPanluIntelTabHtml(match, detail, isLoading);
    } else if (state.inspectorTab === 'lineup') {
      tabBodyHtml = buildLineupInjuriesTabHtml(match, detail, isLoading);
    } else if (state.inspectorTab === 'stats') {
      tabBodyHtml = buildLiveAndTechStatsTabHtml(match, detail, isLoading);
    }

    const inspNames = getDisplayNames(match);
    const altHome = state.mode === 'hkjc' ? match.homeOuter : match.homeHkjc;
    const altAway = state.mode === 'hkjc' ? match.awayOuter : match.awayHkjc;

    root.innerHTML = `
      <div class="inspector-hero tabular">
        <div class="hero-top-meta">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <span class="league-tag">
              <span class="league-dot" style="background:${esc(match.leagueColor)}"></span>
              <span>${esc(inspNames.league)}</span>
            </span>
            ${match.isHkjc ? `<span class="hkjc-pill">香港馬會 ${esc(match.hkjcCode)}</span>` : `<span class="book-coverage-pill">外圍開盤</span>`}
            ${isLoading ? `<span style="color:var(--ios-blue);font-size:11px">同步情報中…</span>` : ''}
          </div>
          ${statusBadge}
        </div>

        <div class="hero-matchup">
          <div class="hero-team is-home">
            <div class="hero-team-name">${esc(inspNames.home)}</div>
            <div class="hero-team-sub">${altHome && altHome !== inspNames.home ? `${state.mode === 'hkjc' ? '外圍：' : '馬會：'}${esc(altHome)}` : (match.homeRank ? `排名 #${esc(match.homeRank)}` : '主場')}${match.homeRed ? ` · 紅牌 ${match.homeRed}` : ''}</div>
          </div>
          <div class="hero-score-box">
            <div class="hero-score-num" style="${isLive ? 'color:var(--ios-red)' : ''}">
              ${match.homeScore !== null && match.awayScore !== null ? `${match.homeScore} - ${match.awayScore}` : 'VS'}
            </div>
            <div style="font-size:11px;color:var(--text-muted)">
              ${match.htScore ? `半場 ${esc(match.htScore)}` : `${match.activeBookmakerCount}/13 家開盤`}
            </div>
          </div>
          <div class="hero-team is-away">
            <div class="hero-team-name">${esc(inspNames.away)}</div>
            <div class="hero-team-sub">${altAway && altAway !== inspNames.away ? `${state.mode === 'hkjc' ? '外圍：' : '馬會：'}${esc(altAway)}` : (match.awayRank ? `排名 #${esc(match.awayRank)}` : '客場')}${match.awayRed ? ` · 紅牌 ${match.awayRed}` : ''}</div>
          </div>
        </div>
      </div>

      <div class="inspector-tabs" role="tablist">
        <button type="button" id="insp-tab-agent" class="insp-tab-btn ${state.inspectorTab === 'agent' ? 'is-active' : ''}" data-insptab="agent">操盤與半大</button>
        <button type="button" id="insp-tab-odds13" class="insp-tab-btn ${state.inspectorTab === 'odds13' ? 'is-active' : ''}" data-insptab="odds13">13家水位</button>
        <button type="button" id="insp-tab-intel" class="insp-tab-btn ${state.inspectorTab === 'intel' ? 'is-active' : ''}" data-insptab="intel">往績盤路</button>
        <button type="button" id="insp-tab-lineup" class="insp-tab-btn ${state.inspectorTab === 'lineup' ? 'is-active' : ''}" data-insptab="lineup">陣容傷停</button>
        <button type="button" id="insp-tab-stats" class="insp-tab-btn ${state.inspectorTab === 'stats' ? 'is-active' : ''}" data-insptab="stats">滾球數據</button>
      </div>

      <div class="tabular">${tabBodyHtml}</div>
    `;
  }

  function buildDualAgentTabHtml(match, _detail, report) {
    if (!report) return `<div class="empty-placeholder">暫無代理人報告</div>`;
    const initP = report.initialPrediction;
    const instP = report.instantPrediction;
    const surv = report.traderSurveillance;
    const htA = report.halfTimeAnalysis;
    const alignCls =
      instP.alignmentTone === 'boost' ? 'is-boost' : instP.alignmentTone === 'flip' ? 'is-flip' : 'is-steady';

    const settleBanner = match.settlement
      ? `
      <div class="stage-box" style="margin-bottom:12px;border-color:rgba(48,209,88,0.35)">
        <div class="stage-head" style="margin-bottom:6px">
          <span class="stage-title" style="color:var(--ios-green)">完場盤路結算與代理人核對</span>
          <span class="hkjc-pill">${esc(match.settlement.hadResult)}</span>
        </div>
        <div style="font-size:12.5px;color:var(--text-secondary)">
          終盤讓球（${esc(match.settlement.ahLineHk)}）：<strong style="color:var(--text-primary)">${esc(match.settlement.ahOutcome?.label || '—')}</strong> ｜
          大小球（${esc(match.settlement.ouLineHk)}）：<strong style="color:var(--text-primary)">${esc(match.settlement.ouOutcome?.label || '—')}</strong> ｜
          即時預測：<strong style="color:${match.settlement.instantAgentHit === '命中' ? 'var(--ios-green)' : 'var(--text-secondary)'}">${esc(match.settlement.instantAgentHit || '—')}</strong>
        </div>
      </div>`
      : '';

    const pm = match.postMortem;
    const postMortemBanner = pm
      ? `
      <section class="stage-box postmortem-box" aria-label="龍帥自動背景覆盤診斷">
        <div class="stage-head" style="margin-bottom:6px">
          <div class="stage-title">
            <span class="dl-gen-pill">龍帥自動覆盤</span>
            <span>${esc(pm.rootCauseTag)}</span>
          </div>
          <span class="dl-pm-cause ${pm.ahStatus === '命中' ? 'is-hit' : pm.ahStatus === '未中' ? 'is-miss' : 'is-push'}">
            亞盤 ${esc(pm.ahStatus)} · 大細 ${esc(pm.ouStatus)} · 半大 ${esc(pm.htStatus)}
          </span>
        </div>
        <p class="stage-summary-text" style="margin-bottom:6px">${esc(pm.lessonNote)}</p>
        ${
          pm.weightAdjustments && pm.weightAdjustments.length
            ? `<div style="font-size:11.5px;color:var(--ios-amber)">權重自動微調：${esc(pm.weightAdjustments.join(' ｜ '))}</div>`
            : ''
        }
      </section>`
      : '';

    // Always-on 13-Bookmaker Trader Surveillance & Reverse-Manipulation Radar (Replaces manual Q&A!)
    const surveillanceHtml = surv
      ? `
      <section class="stage-box ${surv.hasReverseTrap ? 'is-radar-trap' : ''}" aria-label="13家操盤手暗戰解讀與反向誘盤雷達">
        <div class="stage-head">
          <div class="stage-title">
            <span class="${surv.hasReverseTrap ? 'trap-mini-pill' : 'hkjc-pill'}">同行水位監控</span>
            <span>${esc(surv.trapHeadline)}</span>
          </div>
        </div>
        <p class="stage-summary-text">${esc(surv.verdictSummary)}</p>
        <div class="camp-grid">
          ${(surv.campReadings || [])
            .map(
              (c) => `
            <div class="camp-cell ${c.tone === 'trap' ? 'is-trap' : ''}">
              <div class="camp-name">${esc(c.camp)} (${c.count})</div>
              <div class="camp-books">${esc(c.books)}</div>
              <div class="camp-action">${esc(c.action)}</div>
            </div>`
            )
            .join('')}
        </div>
        <div class="trap-compare-box">
          <div><strong style="color:var(--text-muted)">【大細表面信號】</strong> ${esc(surv.ouSurfaceSignal)}</div>
          <div><strong style="color:var(--ios-amber)">【大細真實意圖】</strong> ${esc(surv.ouTrueIntent)}</div>
          <div style="border-top:1px solid var(--border-hairline);padding-top:5px"><strong style="color:var(--text-muted)">【讓球表面信號】</strong> ${esc(surv.ahSurfaceSignal)}</div>
          <div><strong style="color:var(--ios-green)">【讓球真實意圖】</strong> ${esc(surv.ahTrueIntent)}</div>
        </div>
      </section>`
      : '';

    // Dedicated First-Half Over/Under Analysis (半大分析)
    const halfTimeHtml = htA
      ? `
      <section class="stage-box is-ht-stage" aria-label="半大分析">
        <div class="stage-head">
          <div class="stage-title">
            <span class="agent-chip-ht">半大分析</span>
            <span>上半場入球大細專項解讀</span>
          </div>
          <span class="conf-pill" style="background:var(--ios-teal-soft);color:var(--ios-teal)">信心 ${htA.confidence}%</span>
        </div>
        <div class="stage-picks-row">
          <div class="pick-cell">
            <span class="pick-cell-label">半場裁決</span>
            <span class="pick-cell-val" style="color:var(--ios-teal)">${esc(htA.verdict)}</span>
          </div>
          <div class="pick-cell">
            <span class="pick-cell-label">13家半場盤口 (初→即)</span>
            <span class="pick-cell-val">${esc(htA.htOpenLineHk)} → ${esc(htA.htLineHk)}</span>
          </div>
          <div class="pick-cell">
            <span class="pick-cell-label">上半場有波 / 2球+機率</span>
            <span class="pick-cell-val">${htA.pOver05}% / ${htA.pOver15}%</span>
          </div>
        </div>
        <p class="stage-summary-text">${esc(htA.summary)}</p>
        <div class="score-pills-row">
          <span>半場期望入球 ${htA.htXg} 球 · 熱門半場波膽：</span>
          ${(htA.htTopScores || [])
            .map((s) => `<span class="score-prob-tag">${esc(s.score)} (${s.prob}%)</span>`)
            .join('')}
        </div>
      </section>`
      : '';

    return `
      <div class="agent-persona-header">
        <div class="persona-id">
          <div class="persona-avatar">帥</div>
          <div>
            <div style="font-size:13.5px;font-weight:800">${esc(report.persona.name)}</div>
            <div style="font-size:11.5px;color:var(--text-secondary)">${esc(report.persona.title)}</div>
          </div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
          <span class="tier-pill is-${esc(instP.tier || 'B')}">${esc(instP.tierLabel || '')}</span>
          ${instP.learningGeneration ? `<span class="dl-gen-pill">v3.1 第 ${instP.learningGeneration} 代</span>` : ''}
          <span class="alignment-badge ${alignCls}">${esc(instP.alignmentStatus)}</span>
        </div>
      </div>

      <!-- Top Verdict Spotlight: Unmistakable Instant Picks at First Glance -->
      <section class="verdict-spotlight-card tabular" aria-label="龍帥終極心水總覽">
        <div class="verdict-spot-head">
          <strong style="font-size:13.5px;color:var(--text-primary)">龍帥終極心水結論（一眼睇清）</strong>
          <span style="font-size:11.5px;color:var(--text-secondary)">${esc(instP.agreeCount || 0)}/6 維共振 · ${esc(instP.traderSignalTag || '')}</span>
        </div>
        <div class="verdict-primary-box">
          <div>
            <div class="verdict-primary-label">首選亞盤重心（即時預測）</div>
            <div class="verdict-primary-pick">${esc(instP.ahPick)}</div>
          </div>
          <div class="verdict-conf-hero">
            <span class="verdict-conf-big">${instP.confidence}%</span>
            <span style="font-size:11px;color:var(--ios-amber);font-weight:700">${starsStr(instP.stars)}</span>
          </div>
        </div>
        <div class="verdict-sub-grid">
          <div class="verdict-sub-cell">
            <div class="verdict-primary-label">全場大小球重心</div>
            <div class="verdict-sub-val" style="color:var(--ios-blue)">${esc(instP.ouPick)}</div>
            <div style="font-size:11px;color:var(--text-muted);margin-top:2px">信心 ${instP.ouConfidence || 72}%</div>
          </div>
          <div class="verdict-sub-cell">
            <div class="verdict-primary-label">上半場半大重心</div>
            <div class="verdict-sub-val" style="color:var(--ios-teal)">${esc(htA ? htA.verdict : '—')}</div>
            <div style="font-size:11px;color:var(--text-muted);margin-top:2px">${htA ? `≥1球 ${htA.pOver05}% · 信心 ${htA.confidence}%` : ''}</div>
          </div>
        </div>
        <div class="verdict-compare-strip">
          <span><strong>初預測：</strong>${esc(initP.ahPick)} (${initP.confidence}%)</span>
          <span><strong>主客和：</strong>${esc(instP.hadPick)}</span>
          <span><strong>波膽：</strong>${(instP.topScores || []).slice(0, 2).map((s) => `${s.score}`).join(' / ')}</span>
        </div>
      </section>

      ${settleBanner}
      ${postMortemBanner}

      <div class="dual-stage-grid">
        <!-- Always-On 13-Bookmaker Trader Surveillance & Reverse Trap Radar -->
        ${surveillanceHtml}

        <!-- Analysis 2: 即時預測 (6-Dimension Cross-Verified) -->
        <section class="stage-box is-instant-stage" aria-label="即時預測分析">
          <div class="stage-head">
            <div class="stage-title">
              <span class="agent-chip-inst">即時預測</span>
              <span>${esc(instP.stageLabel)}</span>
            </div>
            <span class="conf-pill">${starsStr(instP.stars)} ${instP.confidence}%</span>
          </div>

          <div class="cross-check-grid">
            ${(instP.crossChecks || [])
              .map(
                (ck) => `<span class="check-pill ${ck.pass ? 'is-pass' : ''}">${ck.pass ? '✓' : '·'} ${esc(ck.label)}</span>`
              )
              .join('')}
          </div>

          <div class="stage-picks-row">
            <div class="pick-cell">
              <span class="pick-cell-label">即時／滾球讓球重心</span>
              <span class="pick-cell-val" style="color:var(--ios-amber)">${esc(instP.ahPick)}</span>
            </div>
            <div class="pick-cell">
              <span class="pick-cell-label">即時／滾球大細重心</span>
              <span class="pick-cell-val">${esc(instP.ouPick)}</span>
            </div>
            <div class="pick-cell">
              <span class="pick-cell-label">即時主客和裁決</span>
              <span class="pick-cell-val">${esc(instP.hadPick)}</span>
            </div>
          </div>

          <p class="stage-summary-text">${esc(instP.summary)}</p>
          <ul class="stage-bullets">
            ${(instP.bullets || []).map((b) => `<li>${esc(b)}</li>`).join('')}
          </ul>
          <div class="score-pills-row">
            <span>即時修正波膽 (xG ${instP.expectedGoals[0]}:${instP.expectedGoals[1]})：</span>
            ${(instP.topScores || []).map((s) => `<span class="score-prob-tag">${esc(s.score)} (${s.prob}%)</span>`).join('')}
          </div>
        </section>

        <!-- Dedicated First-Half Over/Under Analysis (半大分析) -->
        ${halfTimeHtml}

        <!-- Analysis 1: 初預測 -->
        <section class="stage-box" aria-label="初預測分析">
          <div class="stage-head">
            <div class="stage-title">
              <span class="agent-chip-init">初預測</span>
              <span>${esc(initP.stageLabel)}</span>
            </div>
            <span class="conf-pill" style="background:var(--ios-blue-soft);color:var(--ios-blue)">${starsStr(initP.stars)} ${initP.confidence}%</span>
          </div>

          <div class="stage-picks-row">
            <div class="pick-cell">
              <span class="pick-cell-label">初盤亞盤推薦</span>
              <span class="pick-cell-val">${esc(initP.ahPick)}</span>
            </div>
            <div class="pick-cell">
              <span class="pick-cell-label">初盤入球大細</span>
              <span class="pick-cell-val">${esc(initP.ouPick)}</span>
            </div>
            <div class="pick-cell">
              <span class="pick-cell-label">馬會／歐賠初選</span>
              <span class="pick-cell-val">${esc(initP.hadPick)}</span>
            </div>
          </div>

          <p class="stage-summary-text">${esc(initP.summary)}</p>
          <ul class="stage-bullets">
            ${(initP.bullets || []).map((b) => `<li>${esc(b)}</li>`).join('')}
          </ul>
          <div class="score-pills-row">
            <span>初盤泊松波膽 (xG ${initP.expectedGoals[0]}:${initP.expectedGoals[1]})：</span>
            ${(initP.topScores || []).map((s) => `<span class="score-prob-tag">${esc(s.score)} (${s.prob}%)</span>`).join('')}
          </div>
        </section>
      </div>
    `;
  }

  function buildBookmakers13TabHtml(match, detail, isLoading) {
    const bks = match.bookmakers13 || [];
    const mkt = state.odds13Market;

    let headCols = '';
    if (mkt === 'ah') {
      headCols = `<th>主流莊家 (13家)</th><th>初盤 (主 / 讓球 / 客)</th><th>即時盤 (主 / 讓球 / 客)</th><th>操盤變向</th>`;
    } else if (mkt === 'eu') {
      headCols = `<th>主流莊家 (13家)</th><th>初賠 (主 / 和 / 客)</th><th>即賠 (主 / 和 / 客)</th><th>返還率 / 凱利</th>`;
    } else {
      headCols = `<th>主流莊家 (13家)</th><th>初盤 (大 / 球數 / 細)</th><th>即時盤 (大 / 球數 / 細)</th><th>${mkt === 'htou' ? '半大變向' : '大細變向'}</th>`;
    }

    const rowsHtml = bks
      .map((b) => {
        const isHkjcRow = b.key === 'hkjc' ? 'is-hkjc-row' : '';
        const nameCell = `<td><div class="bk-name-cell"><span>${b.rank}. ${esc(b.nameHk)}</span><span class="bk-role-tag">${esc(b.badge)}</span></div></td>`;

        if (mkt === 'ah') {
          if (!b.ah || (b.ah.openHome === null && b.ah.liveHome === null)) {
            return `<tr class="${isHkjcRow}">${nameCell}<td colspan="3" style="color:var(--text-muted)">此莊家未開亞盤</td></tr>`;
          }
          const hCls = b.ah.homeTrend === 'down' ? 'water-down' : b.ah.homeTrend === 'up' ? 'water-up' : '';
          const aCls = b.ah.awayTrend === 'down' ? 'water-down' : b.ah.awayTrend === 'up' ? 'water-up' : '';
          const hArr = b.ah.homeTrend === 'down' ? '↓' : b.ah.homeTrend === 'up' ? '↑' : '';
          const aArr = b.ah.awayTrend === 'down' ? '↓' : b.ah.awayTrend === 'up' ? '↑' : '';
          const moveTag =
            b.ah.lineTrend === 'up'
              ? '<span class="water-down">升盤力挺</span>'
              : b.ah.lineTrend === 'down'
              ? '<span class="water-up">退盤看淡</span>'
              : b.ah.homeTrend === 'down'
              ? '<span class="water-down">降主水 ↓</span>'
              : b.ah.awayTrend === 'down'
              ? '<span class="water-down">降客水 ↓</span>'
              : '<span style="color:var(--text-muted)">水位平穩</span>';
          return `<tr class="${isHkjcRow}">${nameCell}<td>${fmtNum(b.ah.openHome)} / <strong>${esc(b.ah.openLineHk)}</strong> / ${fmtNum(b.ah.openAway)}</td><td><span class="${hCls}">${fmtNum(b.ah.liveHome)}${hArr}</span> / <strong>${esc(b.ah.liveLineHk)}</strong> / <span class="${aCls}">${fmtNum(b.ah.liveAway)}${aArr}</span></td><td>${moveTag}</td></tr>`;
        }

        if (mkt === 'eu') {
          if (!b.eu || !Array.isArray(b.eu.open)) {
            return `<tr class="${isHkjcRow}">${nameCell}<td colspan="3" style="color:var(--text-muted)">暫無標準歐賠</td></tr>`;
          }
          const o = b.eu.open;
          const l = b.eu.live || o;
          const c0 = l[0] < o[0] - 0.01 ? 'water-down' : l[0] > o[0] + 0.01 ? 'water-up' : '';
          const c2 = l[2] < o[2] - 0.01 ? 'water-down' : l[2] > o[2] + 0.01 ? 'water-up' : '';
          const retTxt = b.eu.returnRate ? `${fmtNum(b.eu.returnRate, 1)}%` : '—';
          return `<tr class="${isHkjcRow}">${nameCell}<td>${fmtNum(o[0])} / ${fmtNum(o[1])} / ${fmtNum(o[2])}</td><td><span class="${c0}">${fmtNum(l[0])}${c0 === 'water-down' ? '↓' : c0 === 'water-up' ? '↑' : ''}</span> / ${fmtNum(l[1])} / <span class="${c2}">${fmtNum(l[2])}${c2 === 'water-down' ? '↓' : c2 === 'water-up' ? '↑' : ''}</span></td><td style="color:var(--text-secondary)">${retTxt}</td></tr>`;
        }

        const targetOu = mkt === 'htou' ? b.htOu : b.ou;
        if (!targetOu || (targetOu.openOver === null && targetOu.liveOver === null)) {
          return `<tr class="${isHkjcRow}">${nameCell}<td colspan="3" style="color:var(--text-muted)">暫未開出${mkt === 'htou' ? '半場大細' : '全場大小'}盤</td></tr>`;
        }
        const oCls = targetOu.overTrend === 'down' ? 'water-down' : targetOu.overTrend === 'up' ? 'water-up' : '';
        const oArr = targetOu.overTrend === 'down' ? '↓' : targetOu.overTrend === 'up' ? '↑' : '';
        return `<tr class="${isHkjcRow}">${nameCell}<td>${fmtNum(targetOu.openOver)} / <strong>${esc(targetOu.openLineHk)}</strong> / ${fmtNum(targetOu.openUnder)}</td><td><span class="${oCls}">${fmtNum(targetOu.liveOver)}${oArr}</span> / <strong>${esc(targetOu.liveLineHk)}</strong> / ${fmtNum(targetOu.liveUnder)}</td><td>${targetOu.overTrend === 'down' ? '<span class="water-down">降大水 ↓</span>' : targetOu.overTrend === 'up' ? '<span class="water-up">升大水 ↑</span>' : '<span style="color:var(--text-muted)">平穩</span>'}</td></tr>`;
      })
      .join('');

    const timeline = (detail && detail.oddsTimeline) || [];
    const timelineHtml = timeline.length
      ? `
      <div style="margin-top:14px">
        <div style="font-size:12.5px;font-weight:700;margin-bottom:8px">皇冠亞盤初盤 → 臨場 → 滾球逐筆水位時間軸</div>
        <div class="table-scroll-wrap">
          <table class="ios-table">
            <thead><tr><th>階段</th><th>時間 / 分鐘</th><th>比數</th><th>主水</th><th>盤口</th><th>客水</th></tr></thead>
            <tbody>
              ${timeline
                .slice(0, 14)
                .map(
                  (t) => `<tr><td><span class="bk-role-tag">${esc(t.stage)}</span></td><td>${esc(t.minute !== '賽前' ? `${t.minute} (${t.time})` : t.time)}</td><td>${esc(t.score)}</td><td><strong>${fmtNum(t.homeWater)}</strong></td><td>${esc(t.lineHk)}</td><td><strong>${fmtNum(t.awayWater)}</strong></td></tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>`
      : isLoading
      ? `<div class="empty-placeholder">正在抓取逐筆變水時間軸…</div>`
      : '';

    return `
      <div class="market-sub-switch">
        <button type="button" id="mkt-btn-ah" class="filter-chip ${mkt === 'ah' ? 'is-active' : ''}" data-odds13mkt="ah">讓球亞盤</button>
        <button type="button" id="mkt-btn-eu" class="filter-chip ${mkt === 'eu' ? 'is-active' : ''}" data-odds13mkt="eu">標準歐賠</button>
        <button type="button" id="mkt-btn-ou" class="filter-chip ${mkt === 'ou' ? 'is-active' : ''}" data-odds13mkt="ou">全場大細</button>
        <button type="button" id="mkt-btn-htou" class="filter-chip ${mkt === 'htou' ? 'is-active' : ''}" data-odds13mkt="htou">半場大細 (半大)</button>
      </div>
      <div class="table-scroll-wrap">
        <table class="ios-table">
          <thead><tr>${headCols}</tr></thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
      ${timelineHtml}
    `;
  }

  function buildPanluIntelTabHtml(match, detail, isLoading) {
    if (!detail && isLoading) return `<div class="empty-placeholder">正在搜集對賽往績、主客近 10 場狀態及半場入球數據…</div>`;
    const panlu = (detail && detail.panlu) || {};
    const hSum = panlu.homeSummary || {};
    const aSum = panlu.awaySummary || {};
    const h2h = panlu.h2h || [];
    const hRec = panlu.homeRecent || [];
    const aRec = panlu.awayRecent || [];
    if (!h2h.length && !hRec.length && !aRec.length) {
      return `<div class="empty-placeholder">此場次暫無歷史交鋒與盤路明細紀錄。</div>`;
    }

    const renderRows = (rows) =>
      rows
        .slice(0, 6)
        .map(
          (r) => `<tr><td>${esc(r.date)}</td><td>${esc(r.league)}</td><td>${esc(r.home)} <strong>${esc(r.score)}</strong> ${esc(r.away)}</td><td>${esc(r.htScore || '—')}</td><td><span class="${r.panRes === '贏' ? 'water-down' : r.panRes === '輸' ? 'water-up' : ''}">${esc(r.panRes)}</span> · ${esc(r.ouRes)}</td></tr>`
        )
        .join('');

    return `
      <div class="two-col-intel" style="margin-bottom:12px">
        <div class="intel-panel">
          <h4>${esc(match.homeHk)} · 近 ${hSum.count || 0} 場</h4>
          <div style="font-size:12.5px;color:var(--text-secondary)">
            戰績：<strong>${hSum.wins || 0}勝 ${hSum.draws || 0}和 ${hSum.losses || 0}負</strong><br/>
            贏盤率：<strong style="color:var(--ios-green)">${hSum.coverRate ?? 50}%</strong> ｜ 大球率：<strong>${hSum.overRate ?? 50}%</strong><br/>
            半場有波率：<strong style="color:var(--ios-teal)">${hSum.htOver05Rate ?? 65}%</strong> ｜ 場均入/失：<strong>${hSum.avgGf ?? 0}/${hSum.avgGa ?? 0}</strong>
          </div>
        </div>
        <div class="intel-panel">
          <h4>${esc(match.awayHk)} · 近 ${aSum.count || 0} 場</h4>
          <div style="font-size:12.5px;color:var(--text-secondary)">
            戰績：<strong>${aSum.wins || 0}勝 ${aSum.draws || 0}和 ${aSum.losses || 0}負</strong><br/>
            贏盤率：<strong style="color:var(--ios-green)">${aSum.coverRate ?? 50}%</strong> ｜ 大球率：<strong>${aSum.overRate ?? 50}%</strong><br/>
            半場有波率：<strong style="color:var(--ios-teal)">${aSum.htOver05Rate ?? 65}%</strong> ｜ 場均入/失：<strong>${aSum.avgGf ?? 0}/${aSum.avgGa ?? 0}</strong>
          </div>
        </div>
      </div>
      ${h2h.length ? `<div style="font-size:12.5px;font-weight:700;margin-bottom:6px">雙方對賽往績 (${h2h.length} 場)</div><div class="table-scroll-wrap" style="margin-bottom:12px"><table class="ios-table"><thead><tr><th>日期</th><th>賽事</th><th>全場比數</th><th>半場</th><th>盤路/大細</th></tr></thead><tbody>${renderRows(h2h)}</tbody></table></div>` : ''}
      ${hRec.length ? `<div style="font-size:12.5px;font-weight:700;margin-bottom:6px">${esc(match.homeHk)} 近期戰績</div><div class="table-scroll-wrap" style="margin-bottom:12px"><table class="ios-table"><thead><tr><th>日期</th><th>賽事</th><th>全場比數</th><th>半場</th><th>盤路/大細</th></tr></thead><tbody>${renderRows(hRec)}</tbody></table></div>` : ''}
      ${aRec.length ? `<div style="font-size:12.5px;font-weight:700;margin-bottom:6px">${esc(match.awayHk)} 近期戰績</div><div class="table-scroll-wrap"><table class="ios-table"><thead><tr><th>日期</th><th>賽事</th><th>全場比數</th><th>半場</th><th>盤路/大細</th></tr></thead><tbody>${renderRows(aRec)}</tbody></table></div>` : ''}
    `;
  }

  function buildLineupInjuriesTabHtml(match, detail, isLoading) {
    if (!detail && isLoading) return `<div class="empty-placeholder">正在抓取首發／預計陣容、球員身價與傷停名單…</div>`;
    const lu = (detail && detail.lineup) || {};
    const inj = (detail && detail.injuries) || { home: [], away: [] };
    const flatHome = (lu.homeRows || []).flat();
    const flatAway = (lu.awayRows || []).flat();
    const hInj = inj.home || [];
    const aInj = inj.away || [];

    return `
      <div class="intel-panel" style="margin-bottom:12px">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
          <strong>${esc(lu.title || '陣容與身價情報')}</strong>
          <span style="font-size:12px;color:var(--text-secondary)">
            正選身價：主 <strong>${lu.homeValueWanEur ? `${(lu.homeValueWanEur / 100).toFixed(1)}M €` : '待更新'}</strong> vs 客 <strong>${lu.awayValueWanEur ? `${(lu.awayValueWanEur / 100).toFixed(1)}M €` : '待更新'}</strong>
          </span>
        </div>
      </div>
      <div class="two-col-intel" style="margin-bottom:12px">
        <div class="intel-panel">
          <h4>${esc(match.homeHk)} 傷停 (${hInj.length})</h4>
          ${hInj.length ? `<div class="player-chip-list">${hInj.map((p) => `<span class="player-chip is-injured">#${esc(p.number)} ${esc(p.name)}${p.reason ? ` (${esc(p.reason)})` : ''}</span>`).join('')}</div>` : `<div style="font-size:12px;color:var(--text-muted)">暫無主力傷停</div>`}
        </div>
        <div class="intel-panel">
          <h4>${esc(match.awayHk)} 傷停 (${aInj.length})</h4>
          ${aInj.length ? `<div class="player-chip-list">${aInj.map((p) => `<span class="player-chip is-injured">#${esc(p.number)} ${esc(p.name)}${p.reason ? ` (${esc(p.reason)})` : ''}</span>`).join('')}</div>` : `<div style="font-size:12px;color:var(--text-muted)">暫無主力傷停</div>`}
        </div>
      </div>
      <div class="two-col-intel">
        <div class="intel-panel">
          <h4>${esc(match.homeHk)} ${lu.homeFormation ? `(${esc(lu.homeFormation)})` : ''}</h4>
          ${flatHome.length ? `<div class="player-chip-list">${flatHome.map((p) => `<span class="player-chip">#${esc(p.number)} ${esc(p.name)}</span>`).join('')}</div>` : `<div style="font-size:12px;color:var(--text-muted)">官方首發將於賽前約 1 小時公佈</div>`}
        </div>
        <div class="intel-panel">
          <h4>${esc(match.awayHk)} ${lu.awayFormation ? `(${esc(lu.awayFormation)})` : ''}</h4>
          ${flatAway.length ? `<div class="player-chip-list">${flatAway.map((p) => `<span class="player-chip">#${esc(p.number)} ${esc(p.name)}</span>`).join('')}</div>` : `<div style="font-size:12px;color:var(--text-muted)">官方首發將於賽前約 1 小時公佈</div>`}
        </div>
      </div>
    `;
  }

  function buildLiveAndTechStatsTabHtml(match, detail, isLoading) {
    const liveStats = (detail && detail.liveStats) || match.liveStats || null;
    const techRows = (detail && detail.techStats && detail.techStats.rows) || [];
    const corners = match.odds?.corners || null;

    const cornerCard = corners
      ? `<div class="intel-panel" style="margin-bottom:12px"><h4>角球盤口（初盤 → 即時盤）</h4><div style="font-size:12.5px;color:var(--text-secondary)">讓角：初 ${corners.ahOpen ? `${fmtNum(corners.ahOpen[0])} [${corners.ahOpen[1]}] ${fmtNum(corners.ahOpen[2])}` : '—'} → 即 <strong>${corners.ahLive ? `${fmtNum(corners.ahLive[0])} [${corners.ahLive[1]}] ${fmtNum(corners.ahLive[2])}` : '—'}</strong><br/>角大細：初 ${corners.ouOpen ? `${fmtNum(corners.ouOpen[0])} [${corners.ouOpen[1]}球] ${fmtNum(corners.ouOpen[2])}` : '—'} → 即 <strong>${corners.ouLive ? `${fmtNum(corners.ouLive[0])} [${corners.ouLive[1]}球] ${fmtNum(corners.ouLive[2])}` : '—'}</strong></div></div>`
      : '';

    const liveBars =
      liveStats && Array.isArray(liveStats.items) && liveStats.items.length
        ? `<div class="intel-panel" style="margin-bottom:12px"><h4>即場／全場實時壓制力技術統計</h4><div class="stat-bar-list">${liveStats.items
            .map(
              (it) => `<div class="stat-bar-item"><div class="stat-bar-head"><span>${esc(it.homeVal)}</span><span style="color:var(--text-secondary)">${esc(it.label)}</span><span>${esc(it.awayVal)}</span></div><div class="stat-track"><div class="stat-fill-home" style="width:${it.homePct}%"></div><div class="stat-fill-away" style="width:${it.awayPct}%"></div></div></div>`
            )
            .join('')}</div></div>`
        : '';

    const preTechTable = techRows.length
      ? `<div style="font-size:12.5px;font-weight:700;margin-bottom:6px">雙方近 3 場 / 近 10 場場均技術指標</div><div class="table-scroll-wrap"><table class="ios-table"><thead><tr><th>主近3</th><th>主近10</th><th>項目</th><th>客近3</th><th>客近10</th></tr></thead><tbody>${techRows
          .map((r) => `<tr><td>${r.home3 ?? '—'}</td><td><strong>${r.home10 ?? '—'}</strong></td><td style="color:var(--text-secondary)">${esc(r.label)}</td><td>${r.away3 ?? '—'}</td><td><strong>${r.away10 ?? '—'}</strong></td></tr>`)
          .join('')}</tbody></table></div>`
      : '';

    if (!cornerCard && !liveBars && !preTechTable) {
      return `<div class="empty-placeholder">${isLoading ? '正在同步滾球與技術數據…' : '本場次將於開賽後實時更新滾球射門、危險進攻及實時 xG 壓制數據。'}</div>`;
    }
    return `${cornerCard}${liveBars}${preTechTable}`;
  }

  function setMode(newMode, subFilter = 'default') {
    state.mode = newMode;
    state.subFilter = subFilter;
    state.league = 'ALL';
    const list = getFilteredMatches();
    if (list.length && !list.some((m) => m.id === state.selectedMatchId)) {
      state.selectedMatchId = list[0].id;
    }
    renderAll();
    if (state.selectedMatchId) ensureMatchDetail(state.selectedMatchId, false);
  }

  function selectMatch(mid, openMobileSheet = true) {
    state.selectedMatchId = mid;
    renderMatchList();
    renderInspector();
    ensureMatchDetail(mid, false);
    if (openMobileSheet && window.innerWidth <= 960) {
      const pane = document.getElementById('match-inspector-pane');
      if (pane) pane.classList.add('is-mobile-open');
    }
  }

  function renderAll() {
    renderCountsAndNav();
    renderDynamicIsland();
    renderSubFiltersAndLeagues();
    renderMatchList();
    renderInspector();
  }

  function bindEvents() {
    document.addEventListener('click', (ev) => {
      const modeBtn = ev.target.closest('[data-mode]');
      if (modeBtn) {
        setMode(modeBtn.dataset.mode);
        const pane = document.getElementById('match-inspector-pane');
        if (pane) pane.classList.remove('is-mobile-open');
        return;
      }

      const jumpBtn = ev.target.closest('[data-jump-mode]');
      if (jumpBtn) {
        setMode(jumpBtn.dataset.jumpMode);
        return;
      }

      if (ev.target.closest('[data-jump-trap]')) {
        setMode('agent', 'agent_trap');
        return;
      }

      const tickerMid = ev.target.closest('[data-select-mid]');
      if (tickerMid) {
        selectMatch(tickerMid.dataset.selectMid, true);
        return;
      }

      const subChip = ev.target.closest('[data-subfilter]');
      if (subChip) {
        state.subFilter = subChip.dataset.subfilter;
        renderSubFiltersAndLeagues();
        renderMatchList();
        return;
      }

      const card = ev.target.closest('.match-card[data-mid]');
      if (card) {
        selectMatch(card.dataset.mid, true);
        return;
      }

      const inspTab = ev.target.closest('[data-insptab]');
      if (inspTab) {
        state.inspectorTab = inspTab.dataset.insptab;
        renderInspector();
        return;
      }

      const mktBtn = ev.target.closest('[data-odds13mkt]');
      if (mktBtn) {
        state.odds13Market = mktBtn.dataset.odds13mkt;
        renderInspector();
        return;
      }

      if (ev.target.closest('#btn-close-mobile-inspector')) {
        const pane = document.getElementById('match-inspector-pane');
        if (pane) pane.classList.remove('is-mobile-open');
        return;
      }

      if (ev.target.closest('#btn-auto-toggle')) {
        state.autoUpdateEnabled = !state.autoUpdateEnabled;
        localStorage.setItem('football_auto_update', state.autoUpdateEnabled ? '1' : '0');
        state.autoCountdown = AUTO_UPDATE_INTERVAL_SEC;
        updateAutoToggleUi();
        showAutoToast(state.autoUpdateEnabled ? '已開啟每 20 秒自動更新盤口與水位' : '已暫停自動更新');
        return;
      }

      if (ev.target.closest('#app-version-chip')) {
        checkAppVersion(true);
        return;
      }

      if (ev.target.closest('#btn-sync-now')) {
        fetchLiveOverview(true);
        return;
      }

      if (ev.target.closest('#btn-theme-toggle')) {
        applyTheme(state.theme === 'dark' ? 'light' : 'dark');
      }
    });

    const searchInp = document.getElementById('search-matches-input');
    if (searchInp) {
      searchInp.addEventListener('input', () => {
        state.search = searchInp.value.trim();
        renderMatchList();
      });
    }

    const leagueSel = document.getElementById('league-filter-select');
    if (leagueSel) {
      leagueSel.addEventListener('change', () => {
        state.league = leagueSel.value;
        renderMatchList();
      });
    }
  }

  applyTheme(state.theme);
  bindEvents();
  bootstrapSnapshot();
  fetchLiveOverview(false);
  connectSseStream();
  startAutoUpdateLoop();
})();
