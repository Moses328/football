(function () {
  'use strict';

  const state = {
    mode: 'all',          // 'all' | 'hkjc' | 'live' | 'results' | 'agent'
    subFilter: 'default',
    league: 'ALL',
    search: '',
    selectedMatchId: null,
    inspectorTab: 'agent', // 'agent' | 'odds13' | 'intel' | 'lineup' | 'stats'
    odds13Market: 'ah',    // 'ah' | 'eu' | 'ou'
    overview: null,
    detailsById: {},
    loadingDetailId: null,
    copilotAnswerByMatch: {},
    isLiveServer: false,
    theme: localStorage.getItem('football_ios_theme') || 'dark',
  };

  const SUBFILTERS_BY_MODE = {
    all: [
      { id: 'default', label: '全部有開盤場次' },
      { id: 'upcoming', label: '未開賽早／即盤' },
      { id: 'focus', label: '一級焦點聯賽' },
      { id: 'drift', label: '13家大幅變水' },
      { id: 'live', label: '即場滾球中' },
      { id: 'finished', label: '已完場賽果' },
    ],
    hkjc: [
      { id: 'default', label: '全部馬會開盤', hkjc: true },
      { id: 'hkjc_boost', label: '初即共振重心', hkjc: true },
      { id: 'hkjc_focus', label: '馬會焦點大戰', hkjc: true },
      { id: 'hkjc_drift', label: '馬會／外圍異動', hkjc: true },
      { id: 'hkjc_live', label: '馬會即場滾球', hkjc: true },
      { id: 'hkjc_results', label: '馬會完場賽果', hkjc: true },
    ],
    live: [
      { id: 'default', label: '全部即場滾球' },
      { id: 'live_hkjc', label: '馬會滾球場次' },
      { id: 'live_high', label: '操盤手高信心狙擊' },
    ],
    results: [
      { id: 'default', label: '全部有開盤賽果' },
      { id: 'res_hkjc', label: '馬會完場賽果' },
      { id: 'res_hit', label: '長勝將軍命中場次' },
    ],
    agent: [
      { id: 'default', label: '長勝操盤手高信心榜' },
      { id: 'agent_boost', label: '初即同向共振強化' },
      { id: 'agent_flip', label: '臨場變水轉向警號' },
      { id: 'agent_hkjc', label: '馬會精選過關重心' },
    ],
  };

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

  function bootstrapSnapshot() {
    if (window.__FOOTBALL_SNAPSHOT__ && window.__FOOTBALL_SNAPSHOT__.overview) {
      state.overview = window.__FOOTBALL_SNAPSHOT__.overview;
      state.detailsById = window.__FOOTBALL_SNAPSHOT__.details || {};
      const first = (state.overview.matches || [])[0];
      if (first) state.selectedMatchId = first.id;
      renderAll();
    }
  }

  async function fetchLiveOverview(manual = false) {
    const btn = document.getElementById('btn-sync-now');
    const btnLbl = document.getElementById('btn-sync-label');
    if (manual && btn) {
      btn.classList.add('is-spinning');
      if (btnLbl) btnLbl.textContent = '同步中…';
    }
    try {
      const endpoint = manual ? '/api/refresh' : '/api/overview';
      const method = manual ? 'POST' : 'GET';
      const res = await fetch(endpoint, { method });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const ov = await res.json();
      if (ov && Array.isArray(ov.matches)) {
        state.overview = ov;
        state.isLiveServer = true;
        if (!state.selectedMatchId && ov.matches.length) {
          state.selectedMatchId = ov.matches[0].id;
        }
        renderAll();
        if (state.selectedMatchId) {
          ensureMatchDetail(state.selectedMatchId, manual);
        }
      }
    } catch (_err) {
      // Running as standalone static GitHub Pages / HTML preview
      updateSyncStatusLabel();
    } finally {
      if (btn) btn.classList.remove('is-spinning');
      if (btnLbl) btnLbl.textContent = '即時更新';
    }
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
          } else if (msg.type === 'sync') {
            fetchLiveOverview(false);
          }
        } catch (_e) {
          // ignore malformed SSE packet
        }
      };
      es.onerror = () => {
        es.close();
      };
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
      const res = await fetch(`/api/match/${encodeURIComponent(matchId)}`);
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
      // fallback to snapshot / client computation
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
    if (state.isLiveServer) {
      el.textContent = `實時串流連線 · ${state.overview.updatedAt || ''} · 共 ${c.openMarketTotal || 0} 場開盤`;
      if (dot) dot.classList.toggle('is-live-red', (c.liveTotal || 0) > 0);
    } else {
      el.textContent = `實盤快照 · ${state.overview.updatedAt || ''} · 共 ${c.openMarketTotal || 0} 場開盤`;
    }
  }

  function getFilteredMatches() {
    if (!state.overview || !Array.isArray(state.overview.matches)) return [];
    let list = [...state.overview.matches];

    // 1. Primary mode filter
    if (state.mode === 'hkjc') {
      list = list.filter((m) => m.isHkjc);
    } else if (state.mode === 'live') {
      list = list.filter((m) => m.status.group === 'live');
    } else if (state.mode === 'results') {
      list = list.filter((m) => m.status.group === 'finished');
    } else if (state.mode === 'agent') {
      list = list.filter((m) => m.status.group !== 'finished');
    }

    // 2. Sub-filter
    const sf = state.subFilter;
    if (sf === 'upcoming') list = list.filter((m) => m.status.group === 'upcoming');
    else if (sf === 'focus' || sf === 'hkjc_focus') list = list.filter((m) => m.isFocusLeague);
    else if (sf === 'live' || sf === 'hkjc_live') list = list.filter((m) => m.status.group === 'live');
    else if (sf === 'finished' || sf === 'hkjc_results') list = list.filter((m) => m.status.group === 'finished');
    else if (sf === 'drift' || sf === 'hkjc_drift') {
      list = list.filter((m) => {
        const ds = m.agentReport?.instantPrediction?.driftStats || {};
        return (
          (ds.homeWaterDropCount || 0) >= 3 ||
          (ds.awayWaterDropCount || 0) >= 3 ||
          (ds.lineUpCount || 0) + (ds.lineDownCount || 0) >= 2 ||
          m.agentReport?.instantPrediction?.alignmentTone === 'flip'
        );
      });
    } else if (sf === 'hkjc_boost' || sf === 'agent_boost') {
      list = list.filter((m) => m.agentReport?.instantPrediction?.alignmentTone === 'boost');
    } else if (sf === 'live_hkjc' || sf === 'res_hkjc' || sf === 'agent_hkjc') {
      list = list.filter((m) => m.isHkjc);
    } else if (sf === 'live_high') {
      list = list.filter((m) => (m.agentReport?.instantPrediction?.confidence || 0) >= 75);
    } else if (sf === 'res_hit') {
      list = list.filter(
        (m) =>
          m.settlement?.instantAgentHit === '命中' || m.settlement?.initialAgentHit === '命中'
      );
    } else if (sf === 'agent_flip') {
      list = list.filter((m) => m.agentReport?.instantPrediction?.alignmentTone === 'flip');
    }

    if (state.mode === 'agent') {
      list.sort(
        (a, b) =>
          (b.agentReport?.instantPrediction?.confidence || 0) -
          (a.agentReport?.instantPrediction?.confidence || 0)
      );
    }

    // 3. League selector
    if (state.league !== 'ALL') {
      list = list.filter((m) => m.leagueHk === state.league);
    }

    // 4. Search query
    if (state.search) {
      const q = state.search.toLowerCase();
      list = list.filter(
        (m) =>
          (m.homeHk || '').toLowerCase().includes(q) ||
          (m.awayHk || '').toLowerCase().includes(q) ||
          (m.leagueHk || '').toLowerCase().includes(q) ||
          (m.hkjcCode || '').toLowerCase().includes(q) ||
          (m.homeEn || '').toLowerCase().includes(q) ||
          (m.awayEn || '').toLowerCase().includes(q)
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
    const hkjcList = matches.filter((m) => m.isHkjc && m.status.group !== 'finished');
    const flashes = state.overview.recentFlashes || [];

    const pills = [];
    pills.push(
      `<button type="button" class="island-pill is-live-tag" data-jump-mode="live">` +
        `● 滾球直擊 ${liveList.length} 場` +
      `</button>`
    );
    pills.push(
      `<button type="button" class="island-pill is-hkjc-tag" data-jump-mode="hkjc">` +
        `香港馬會開盤 ${hkjcList.length} 場` +
      `</button>`
    );

    for (const lm of liveList.slice(0, 6)) {
      const minTxt = lm.status.minute ? `${lm.status.minute}'` : lm.status.label;
      const runLine = lm.odds?.ah?.runLineHk && lm.odds.ah.runLineHk !== '未開盤'
        ? lm.odds.ah.runLineHk
        : lm.odds?.ah?.liveLineHk || '';
      pills.push(
        `<button type="button" class="island-pill" data-select-mid="${esc(lm.id)}">` +
          `<span style="color:var(--ios-red);font-weight:800">${esc(minTxt)}</span> ` +
          `<span>${esc(lm.homeHk)} ${lm.homeScore ?? 0}-${lm.awayScore ?? 0} ${esc(lm.awayHk)}</span>` +
          (runLine ? ` <span style="color:var(--text-muted)">${esc(runLine)}</span>` : '') +
        `</button>`
      );
    }

    for (const fl of flashes.slice(0, 4)) {
      const cls = fl.dir === 'down' ? 'water-down' : 'water-up';
      const arrow = fl.dir === 'down' ? '↓' : '↑';
      pills.push(
        `<button type="button" class="island-pill" data-select-mid="${esc(fl.matchId)}">` +
          `<span>${esc(fl.match)}</span> ` +
          `<span class="${cls}">${esc(fl.market)} ${fmtNum(fl.oldVal)}→${fmtNum(fl.newVal)}${arrow}</span>` +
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
          const hkCls = f.hkjc ? 'is-hkjc-chip' : '';
          return `<button type="button" id="subchip-${esc(f.id)}" class="filter-chip ${hkCls} ${active}" data-subfilter="${esc(f.id)}">${esc(f.label)}</button>`;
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
          `<option value="${esc(lg.name)}" ${current === lg.name ? 'selected' : ''}>` +
            `${esc(lg.name)} (${cnt})` +
          `</option>`
        );
      }
      sel.innerHTML = opts.join('');
    }
  }

  function renderModeSummaryBanner(filteredList) {
    const box = document.getElementById('mode-summary-banner');
    if (!box || !state.overview) return;
    const c = state.overview.counts || {};
    const allMatches = state.overview.matches || [];

    if (state.mode === 'hkjc') {
      const hkList = allMatches.filter((m) => m.isHkjc);
      const boostCnt = hkList.filter((m) => m.agentReport?.instantPrediction?.alignmentTone === 'boost').length;
      const liveHk = hkList.filter((m) => m.status.group === 'live').length;
      box.innerHTML = `
        <div>
          <div style="font-size:13.5px;font-weight:800;color:var(--ios-green)">香港賽馬會（足智彩）獨立開盤專區</div>
          <div style="font-size:12px;color:var(--text-secondary)">已完整匯聚馬會主客和／讓球／入球大細初即水位、13家外圍交叉對照、往績盤路及首發傷停情報</div>
        </div>
        <div class="summary-metrics">
          <div class="metric-block"><span class="metric-label">馬會開盤</span><span class="metric-val">${hkList.length} 場</span></div>
          <div class="metric-block"><span class="metric-label">初即共振重心</span><span class="metric-val" style="color:var(--ios-amber)">${boostCnt} 場</span></div>
          <div class="metric-block"><span class="metric-label">馬會滾球中</span><span class="metric-val" style="color:var(--ios-red)">${liveHk} 場</span></div>
        </div>
      `;
      return;
    }

    if (state.mode === 'live') {
      const liveList = allMatches.filter((m) => m.status.group === 'live');
      box.innerHTML = `
        <div>
          <div style="font-size:13.5px;font-weight:800;color:var(--ios-red)">即場滾球操盤直擊中心</div>
          <div style="font-size:12px;color:var(--text-secondary)">同步追蹤滾球讓球線、滾球入球大細水位、即時危險進攻與實時 xG 壓制力</div>
        </div>
        <div class="summary-metrics">
          <div class="metric-block"><span class="metric-label">進行中滾球</span><span class="metric-val" style="color:var(--ios-red)">${liveList.length} 場</span></div>
          <div class="metric-block"><span class="metric-label">當前篩選</span><span class="metric-val">${filteredList.length} 場</span></div>
        </div>
      `;
      return;
    }

    if (state.mode === 'results') {
      const fin = allMatches.filter((m) => m.status.group === 'finished' && m.settlement);
      const instHits = fin.filter((m) => m.settlement.instantAgentHit === '命中').length;
      const instDecided = fin.filter((m) => m.settlement.instantAgentHit === '命中' || m.settlement.instantAgentHit === '未中').length;
      const overCnt = fin.filter((m) => m.settlement.ouOutcome?.code?.startsWith('OVER')).length;
      const hitPct = instDecided ? Math.round((instHits * 100) / instDecided) : 0;
      box.innerHTML = `
        <div>
          <div style="font-size:13.5px;font-weight:800">完場賽果 · 終盤盤路結算與代理人復盤</div>
          <div style="font-size:12px;color:var(--text-secondary)">自動結算終盤讓球贏輸盤、入球大細結果，並核對長勝將軍初／即預測表現</div>
        </div>
        <div class="summary-metrics">
          <div class="metric-block"><span class="metric-label">已完場開盤</span><span class="metric-val">${fin.length} 場</span></div>
          <div class="metric-block"><span class="metric-label">即時預測贏盤率</span><span class="metric-val" style="color:var(--ios-green)">${instDecided ? `${hitPct}%` : '—'}</span></div>
          <div class="metric-block"><span class="metric-label">完場大球比例</span><span class="metric-val">${fin.length ? `${Math.round((overCnt * 100) / fin.length)}%` : '—'}</span></div>
        </div>
      `;
      return;
    }

    if (state.mode === 'agent') {
      const active = allMatches
        .filter((m) => m.status.group !== 'finished')
        .sort((a, b) => (b.agentReport?.instantPrediction?.confidence || 0) - (a.agentReport?.instantPrediction?.confidence || 0));
      const top2 = active.slice(0, 2);
      const parlayText = top2.length === 2
        ? `今日首推 2串1 重心：${top2[0].homeHk}場【${top2[0].agentReport.instantPrediction.ahPick}】 × ${top2[1].homeHk}場【${top2[1].agentReport.instantPrediction.ahPick}】`
        : '自動篩選 13 家外圍初即同向共振高信心場次';
      box.innerHTML = `
        <div>
          <div style="font-size:13.5px;font-weight:800;color:var(--ios-amber)">龍帥 · 足彩長勝將軍 × 首席足彩操盤手</div>
          <div style="font-size:12px;color:var(--text-secondary)">${esc(parlayText)}</div>
        </div>
        <div class="summary-metrics">
          <div class="metric-block"><span class="metric-label">高信心重心</span><span class="metric-val" style="color:var(--ios-amber)">${c.eliteTotal || 0} 場</span></div>
          <div class="metric-block"><span class="metric-label">主流莊家矩陣</span><span class="metric-val">13 家</span></div>
        </div>
      `;
      return;
    }

    box.innerHTML = `
      <div>
        <div style="font-size:13.5px;font-weight:800">全球有開盤足球賽事總覽</div>
        <div style="font-size:12px;color:var(--text-secondary)">已自動過濾無盤友誼賽，實時聚合主流 13 家外圍初盤水位、即時水位、滾球與完場賽果</div>
      </div>
      <div class="summary-metrics">
        <div class="metric-block"><span class="metric-label">有開盤總場次</span><span class="metric-val">${c.openMarketTotal || 0}</span></div>
        <div class="metric-block"><span class="metric-label">馬會開盤</span><span class="metric-val" style="color:var(--ios-green)">${c.hkjcTotal || 0}</span></div>
        <div class="metric-block"><span class="metric-label">滾球中</span><span class="metric-val" style="color:var(--ios-red)">${c.liveTotal || 0}</span></div>
        <div class="metric-block"><span class="metric-label">完場賽果</span><span class="metric-val">${c.finishedTotal || 0}</span></div>
      </div>
    `;
  }

  function renderMatchList() {
    const container = document.getElementById('matches-list-container');
    if (!container) return;
    const list = getFilteredMatches();
    renderModeSummaryBanner(list);

    if (!list.length) {
      container.innerHTML = `<div class="ios-glass empty-placeholder" style="border-radius:20px">當前篩選條件下暫無符合的開盤場次，請切換上方篩選標籤或搜尋其他關鍵字。</div>`;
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
        const isFlip = instP?.alignmentTone === 'flip';

        let rightChipsHtml = '';
        if (isFin && m.settlement) {
          const ahOut = m.settlement.ahOutcome?.label || '完場';
          const ouOut = m.settlement.ouOutcome?.label || '';
          const hit = m.settlement.instantAgentHit;
          rightChipsHtml =
            `<span class="settle-chip is-win">${esc(ahOut)}${ouOut ? ` · ${esc(ouOut)}` : ''}</span>` +
            (hit
              ? `<span class="settle-chip ${hit === '命中' ? 'is-win' : 'is-loss'}">代理人${esc(hit)}</span>`
              : '');
        } else if (initP && instP) {
          rightChipsHtml =
            `<span class="agent-chip-init" title="初預測">初: ${esc(initP.pickTeam)}</span>` +
            `<span class="agent-chip-inst ${isFlip ? 'agent-chip-flip' : ''}" title="即時預測">` +
              `即: ${esc(instP.pickTeam)} ${instP.confidence}%` +
            `</span>`;
        }

        const hkjcEu = m.hkjcOdds?.eu?.live;
        const hkjcMini =
          m.isHkjc && Array.isArray(hkjcEu)
            ? `<span class="odds-mini-tag" style="color:var(--ios-green)">馬會HAD <strong>${hkjcEu.map((x) => fmtNum(x)).join('/')}</strong></span>`
            : '';

        return `
          <article class="match-card ios-glass tabular ${isSelected ? 'is-selected' : ''}" id="match-card-${esc(m.id)}" data-mid="${esc(m.id)}">
            <div class="card-meta-row">
              <div class="meta-left">
                <span class="league-tag">
                  <span class="league-dot" style="background:${esc(m.leagueColor || '#0A84FF')}"></span>
                  <span>${esc(m.leagueHk)}</span>
                </span>
                ${m.isHkjc ? `<span class="hkjc-pill">馬會 ${esc(m.hkjcCode || '開盤')}</span>` : ''}
                <span class="book-coverage-pill">${m.activeBookmakerCount || 1}/13家開盤</span>
              </div>
              <div class="meta-right">
                ${m.homeCorner !== null ? `<span class="book-coverage-pill">角 ${m.homeCorner}-${m.awayCorner}</span>` : ''}
                <span class="status-pill ${stCls}">${esc(stText)}</span>
              </div>
            </div>

            <div class="card-teams-row">
              <div class="team-side is-home">
                ${m.homeRed > 0 ? `<span class="card-badge-red">${m.homeRed}</span>` : ''}
                ${m.homeRank ? `<span class="rank-sup">[${esc(m.homeRank)}]</span>` : ''}
                <span class="team-name">${esc(m.homeHk)}</span>
              </div>
              <div class="score-center">
                <span class="score-digits ${isLive ? 'is-live-score' : ''}">
                  ${m.homeScore !== null && m.awayScore !== null ? `${m.homeScore} : ${m.awayScore}` : 'VS'}
                </span>
                ${m.htScore ? `<span class="ht-sub">半 ${esc(m.htScore)}</span>` : ''}
              </div>
              <div class="team-side is-away">
                <span class="team-name">${esc(m.awayHk)}</span>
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
                <span class="odds-mini-tag">
                  大細 <strong>${esc(dispOuLine)}</strong> ${fmtNum(dispOuO)}
                </span>
                ${hkjcMini}
              </div>
              <div class="agent-dual-chips">${rightChipsHtml}</div>
            </div>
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
      root.innerHTML = `<div class="empty-placeholder">請點選任一開盤賽事以檢視主流 13 家外圍水位及雙階段操盤分析。</div>`;
      return;
    }

    const mobCode = document.getElementById('mobile-inspector-code');
    if (mobCode) {
      mobCode.textContent = `${match.leagueHk} ${match.isHkjc ? `· ${match.hkjcCode}` : ''}`;
    }

    const detail = state.detailsById[match.id] || null;
    const isLoading = state.loadingDetailId === match.id;
    const isLive = match.status.group === 'live';
    const isFin = match.status.group === 'finished';

    // Re-compute agent report locally if detail arrived and client engine exists
    const report =
      window.FootballTraderAgent && detail
        ? window.FootballTraderAgent.analyzeMatch(match, detail)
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

    root.innerHTML = `
      <div class="inspector-hero tabular">
        <div class="hero-top-meta">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <span class="league-tag">
              <span class="league-dot" style="background:${esc(match.leagueColor)}"></span>
              <span>${esc(match.leagueHk)}</span>
            </span>
            ${match.isHkjc ? `<span class="hkjc-pill">香港馬會 ${esc(match.hkjcCode)}</span>` : `<span class="book-coverage-pill">外圍開盤</span>`}
            ${isLoading ? `<span style="color:var(--ios-blue);font-size:11px">同步深度情報中…</span>` : ''}
          </div>
          ${statusBadge}
        </div>

        <div class="hero-matchup">
          <div class="hero-team is-home">
            <div class="hero-team-name">${esc(match.homeHk)}</div>
            <div class="hero-team-sub">
              ${match.homeRank ? `排名 #${esc(match.homeRank)}` : '主場'}
              ${match.homeRed ? ` · 紅牌 ${match.homeRed}` : ''}
              ${match.homeYellow ? ` · 黃牌 ${match.homeYellow}` : ''}
            </div>
          </div>

          <div class="hero-score-box">
            <div class="hero-score-num" style="${isLive ? 'color:var(--ios-red)' : ''}">
              ${match.homeScore !== null && match.awayScore !== null ? `${match.homeScore} - ${match.awayScore}` : 'VS'}
            </div>
            <div style="font-size:11px;color:var(--text-muted)">
              ${match.htScore ? `半場 ${esc(match.htScore)}` : `主流 ${match.activeBookmakerCount}/13 家`}
              ${match.homeCorner !== null ? ` · 角 ${match.homeCorner}-${match.awayCorner}` : ''}
            </div>
          </div>

          <div class="hero-team is-away">
            <div class="hero-team-name">${esc(match.awayHk)}</div>
            <div class="hero-team-sub">
              ${match.awayRank ? `排名 #${esc(match.awayRank)}` : '客場'}
              ${match.awayRed ? ` · 紅牌 ${match.awayRed}` : ''}
              ${match.awayYellow ? ` · 黃牌 ${match.awayYellow}` : ''}
            </div>
          </div>
        </div>
      </div>

      <div class="inspector-tabs" role="tablist">
        <button type="button" id="insp-tab-agent" class="insp-tab-btn ${state.inspectorTab === 'agent' ? 'is-active' : ''}" data-insptab="agent">雙階段預測</button>
        <button type="button" id="insp-tab-odds13" class="insp-tab-btn ${state.inspectorTab === 'odds13' ? 'is-active' : ''}" data-insptab="odds13">主流13家水位</button>
        <button type="button" id="insp-tab-intel" class="insp-tab-btn ${state.inspectorTab === 'intel' ? 'is-active' : ''}" data-insptab="intel">往績與近況</button>
        <button type="button" id="insp-tab-lineup" class="insp-tab-btn ${state.inspectorTab === 'lineup' ? 'is-active' : ''}" data-insptab="lineup">陣容與傷停</button>
        <button type="button" id="insp-tab-stats" class="insp-tab-btn ${state.inspectorTab === 'stats' ? 'is-active' : ''}" data-insptab="stats">滾球與數據</button>
      </div>

      <div class="tabular">${tabBodyHtml}</div>
    `;
  }

  function buildDualAgentTabHtml(match, detail, report) {
    if (!report) return `<div class="empty-placeholder">暫無代理人報告</div>`;
    const initP = report.initialPrediction;
    const instP = report.instantPrediction;
    const alignCls =
      instP.alignmentTone === 'boost'
        ? 'is-boost'
        : instP.alignmentTone === 'flip'
        ? 'is-flip'
        : 'is-steady';

    const savedAns =
      state.copilotAnswerByMatch[match.id] ||
      (window.FootballTraderAgent
        ? window.FootballTraderAgent.askTraderAgent(match, detail, '')
        : '');

    const settleBanner =
      match.settlement
        ? `
        <div class="stage-box" style="margin-bottom:12px;border-color:rgba(48,209,88,0.35)">
          <div class="stage-head" style="margin-bottom:6px">
            <span class="stage-title" style="color:var(--ios-green)">完場盤路結算與代理人核對</span>
            <span class="hkjc-pill">${esc(match.settlement.hadResult)}</span>
          </div>
          <div style="font-size:12.5px;color:var(--text-secondary)">
            終盤讓球（${esc(match.settlement.ahLineHk)}）：<strong style="color:var(--text-primary)">${esc(match.settlement.ahOutcome?.label || '—')}</strong> ｜
            大小球（${esc(match.settlement.ouLineHk)}）：<strong style="color:var(--text-primary)">${esc(match.settlement.ouOutcome?.label || '—')}</strong> ｜
            初預測：<strong style="color:${match.settlement.initialAgentHit === '命中' ? 'var(--ios-green)' : 'var(--text-secondary)'}">${esc(match.settlement.initialAgentHit || '—')}</strong> ｜
            即時預測：<strong style="color:${match.settlement.instantAgentHit === '命中' ? 'var(--ios-green)' : 'var(--text-secondary)'}">${esc(match.settlement.instantAgentHit || '—')}</strong>
          </div>
        </div>`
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
        <span class="alignment-badge ${alignCls}">${esc(instP.alignmentStatus)}</span>
      </div>

      ${settleBanner}

      <div class="dual-stage-grid">
        <!-- Analysis 1: 初預測 -->
        <section class="stage-box" aria-label="初預測分析">
          <div class="stage-head">
            <div class="stage-title">
              <span class="agent-chip-init">分析一</span>
              <span>${esc(initP.stageLabel)}</span>
            </div>
            <span class="conf-pill" style="background:var(--ios-blue-soft);color:var(--ios-blue)">
              ${starsStr(initP.stars)} ${initP.confidence}%
            </span>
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
            ${(initP.topScores || [])
              .map((s) => `<span class="score-prob-tag">${esc(s.score)} (${s.prob}%)</span>`)
              .join('')}
          </div>
        </section>

        <!-- Analysis 2: 即時預測 -->
        <section class="stage-box is-instant-stage" aria-label="即時預測分析">
          <div class="stage-head">
            <div class="stage-title">
              <span class="agent-chip-inst">分析二</span>
              <span>${esc(instP.stageLabel)}</span>
            </div>
            <span class="conf-pill">
              ${starsStr(instP.stars)} ${instP.confidence}%
            </span>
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
            ${(instP.topScores || [])
              .map((s) => `<span class="score-prob-tag">${esc(s.score)} (${s.prob}%)</span>`)
              .join('')}
          </div>
        </section>
      </div>

      <!-- Interactive Trader Agent Co-Pilot -->
      <section class="copilot-panel" aria-label="向操盤手代理人提問">
        <div style="font-size:12.5px;font-weight:700;margin-bottom:8px">向「龍帥 · 長勝操盤手」即時問盤</div>
        <div class="quick-prompts">
          <button type="button" class="prompt-pill" data-ask-q="13家外圍與馬會水位有咩背離玄機？">13家水位與馬會背離拆局</button>
          <button type="button" class="prompt-pill" data-ask-q="呢場滾球同入球大細點部署最穩？">滾球與大細切入時機</button>
          <button type="button" class="prompt-pill" data-ask-q="波膽同主客和點樣配搭防冷？">波膽與防冷組合</button>
        </div>
        <div class="copilot-input-row">
          <input type="text" id="copilot-question-input" placeholder="輸入操盤問題（如：皇冠同平博點睇？下半場追大好唔好？）" />
          <button type="button" class="copilot-send-btn" id="btn-ask-copilot">即時拆局</button>
        </div>
        ${savedAns ? `<div class="copilot-answer" id="copilot-answer-box">${esc(savedAns)}</div>` : ''}
      </section>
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
      headCols = `<th>主流莊家 (13家)</th><th>初盤 (大 / 球數 / 細)</th><th>即時盤 (大 / 球數 / 細)</th><th>大細變向</th>`;
    }

    const rowsHtml = bks
      .map((b) => {
        const isHkjcRow = b.key === 'hkjc' ? 'is-hkjc-row' : '';
        const nameCell = `
          <td>
            <div class="bk-name-cell">
              <span>${b.rank}. ${esc(b.nameHk)}</span>
              <span class="bk-role-tag">${esc(b.badge)}</span>
            </div>
          </td>
        `;

        if (mkt === 'ah') {
          if (!b.ah || (b.ah.openHome === null && b.ah.liveHome === null)) {
            return `<tr class="${isHkjcRow}">${nameCell}<td colspan="3" style="color:var(--text-muted)">此莊家未開亞盤（可切換歐賠檢視）</td></tr>`;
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

          return `
            <tr class="${isHkjcRow}">
              ${nameCell}
              <td>${fmtNum(b.ah.openHome)} / <strong>${esc(b.ah.openLineHk)}</strong> / ${fmtNum(b.ah.openAway)}</td>
              <td>
                <span class="${hCls}">${fmtNum(b.ah.liveHome)}${hArr}</span> /
                <strong>${esc(b.ah.liveLineHk)}</strong> /
                <span class="${aCls}">${fmtNum(b.ah.liveAway)}${aArr}</span>
              </td>
              <td>${moveTag}</td>
            </tr>
          `;
        }

        if (mkt === 'eu') {
          if (!b.eu || !Array.isArray(b.eu.open)) {
            return `<tr class="${isHkjcRow}">${nameCell}<td colspan="3" style="color:var(--text-muted)">此莊家暫無標準歐賠紀錄</td></tr>`;
          }
          const o = b.eu.open;
          const l = b.eu.live || o;
          const c0 = l[0] < o[0] - 0.01 ? 'water-down' : l[0] > o[0] + 0.01 ? 'water-up' : '';
          const c2 = l[2] < o[2] - 0.01 ? 'water-down' : l[2] > o[2] + 0.01 ? 'water-up' : '';
          const retTxt = b.eu.returnRate ? `${fmtNum(b.eu.returnRate, 1)}%` : '—';
          const kellyTxt =
            Array.isArray(b.eu.kelly) && b.eu.kelly[0]
              ? `${fmtNum(b.eu.kelly[0])}/${fmtNum(b.eu.kelly[2])}`
              : '';
          return `
            <tr class="${isHkjcRow}">
              ${nameCell}
              <td>${fmtNum(o[0])} / ${fmtNum(o[1])} / ${fmtNum(o[2])}</td>
              <td>
                <span class="${c0}">${fmtNum(l[0])}${c0 === 'water-down' ? '↓' : c0 === 'water-up' ? '↑' : ''}</span> /
                ${fmtNum(l[1])} /
                <span class="${c2}">${fmtNum(l[2])}${c2 === 'water-down' ? '↓' : c2 === 'water-up' ? '↑' : ''}</span>
              </td>
              <td style="color:var(--text-secondary)">${retTxt}${kellyTxt ? ` · K ${kellyTxt}` : ''}</td>
            </tr>
          `;
        }

        // Over/Under
        if (!b.ou || (b.ou.openOver === null && b.ou.liveOver === null)) {
          return `<tr class="${isHkjcRow}">${nameCell}<td colspan="3" style="color:var(--text-muted)">此莊家未開大小球盤</td></tr>`;
        }
        const oCls = b.ou.overTrend === 'down' ? 'water-down' : b.ou.overTrend === 'up' ? 'water-up' : '';
        const oArr = b.ou.overTrend === 'down' ? '↓' : b.ou.overTrend === 'up' ? '↑' : '';
        return `
          <tr class="${isHkjcRow}">
            ${nameCell}
            <td>${fmtNum(b.ou.openOver)} / <strong>${esc(b.ou.openLineHk)}</strong> / ${fmtNum(b.ou.openUnder)}</td>
            <td>
              <span class="${oCls}">${fmtNum(b.ou.liveOver)}${oArr}</span> /
              <strong>${esc(b.ou.liveLineHk)}</strong> /
              ${fmtNum(b.ou.liveUnder)}
            </td>
            <td>${b.ou.overTrend === 'down' ? '<span class="water-down">降大水 ↓</span>' : b.ou.overTrend === 'up' ? '<span class="water-up">升大水 ↑</span>' : '<span style="color:var(--text-muted)">平穩</span>'}</td>
          </tr>
        `;
      })
      .join('');

    const timeline = (detail && detail.oddsTimeline) || [];
    const timelineHtml = timeline.length
      ? `
        <div style="margin-top:14px">
          <div style="font-size:12.5px;font-weight:700;margin-bottom:8px">皇冠亞盤初盤 → 臨場 → 滾球逐筆水位時間軸</div>
          <div class="table-scroll-wrap">
            <table class="ios-table">
              <thead>
                <tr><th>階段</th><th>時間 / 分鐘</th><th>比數</th><th>主水</th><th>盤口</th><th>客水</th></tr>
              </thead>
              <tbody>
                ${timeline
                  .slice(0, 14)
                  .map(
                    (t) => `
                  <tr>
                    <td><span class="bk-role-tag">${esc(t.stage)}</span></td>
                    <td>${esc(t.minute !== '賽前' ? `${t.minute} (${t.time})` : t.time)}</td>
                    <td>${esc(t.score)}</td>
                    <td><strong>${fmtNum(t.homeWater)}</strong></td>
                    <td>${esc(t.lineHk)}</td>
                    <td><strong>${fmtNum(t.awayWater)}</strong></td>
                  </tr>`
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
        <button type="button" id="mkt-btn-ah" class="filter-chip ${mkt === 'ah' ? 'is-active' : ''}" data-odds13mkt="ah">讓球亞盤 (初/即水)</button>
        <button type="button" id="mkt-btn-eu" class="filter-chip ${mkt === 'eu' ? 'is-active' : ''}" data-odds13mkt="eu">標準歐賠 (初/即賠+凱利)</button>
        <button type="button" id="mkt-btn-ou" class="filter-chip ${mkt === 'ou' ? 'is-active' : ''}" data-odds13mkt="ou">入球大細 (初/即水)</button>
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
    if (!detail && isLoading) {
      return `<div class="empty-placeholder">正在搜集對賽往績、主客近 10 場狀態及贏盤率數據…</div>`;
    }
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
          (r) => `
        <tr>
          <td>${esc(r.date)}</td>
          <td>${esc(r.league)}</td>
          <td>${esc(r.home)} <strong>${esc(r.score)}</strong> ${esc(r.away)}</td>
          <td>${esc(r.lineHk)}</td>
          <td>
            <span class="${r.panRes === '贏' ? 'water-down' : r.panRes === '輸' ? 'water-up' : ''}">${esc(r.panRes)}</span>
            · ${esc(r.ouRes)}
          </td>
        </tr>`
        )
        .join('');

    return `
      <div class="two-col-intel" style="margin-bottom:12px">
        <div class="intel-panel">
          <h4>${esc(match.homeHk)} · 近 ${hSum.count || 0} 場盤路</h4>
          <div style="font-size:12.5px;color:var(--text-secondary)">
            戰績：<strong>${hSum.wins || 0}勝 ${hSum.draws || 0}和 ${hSum.losses || 0}負</strong><br/>
            贏盤率：<strong style="color:var(--ios-green)">${hSum.coverRate ?? 50}%</strong> ｜ 大球率：<strong>${hSum.overRate ?? 50}%</strong><br/>
            場均入球：<strong>${hSum.avgGf ?? 0}</strong> ｜ 場均失球：<strong>${hSum.avgGa ?? 0}</strong>
          </div>
        </div>
        <div class="intel-panel">
          <h4>${esc(match.awayHk)} · 近 ${aSum.count || 0} 場盤路</h4>
          <div style="font-size:12.5px;color:var(--text-secondary)">
            戰績：<strong>${aSum.wins || 0}勝 ${aSum.draws || 0}和 ${aSum.losses || 0}負</strong><br/>
            贏盤率：<strong style="color:var(--ios-green)">${aSum.coverRate ?? 50}%</strong> ｜ 大球率：<strong>${aSum.overRate ?? 50}%</strong><br/>
            場均入球：<strong>${aSum.avgGf ?? 0}</strong> ｜ 場均失球：<strong>${aSum.avgGa ?? 0}</strong>
          </div>
        </div>
      </div>

      ${
        h2h.length
          ? `<div style="font-size:12.5px;font-weight:700;margin-bottom:6px">雙方對賽往績 (${h2h.length} 場)</div>
             <div class="table-scroll-wrap" style="margin-bottom:12px">
               <table class="ios-table">
                 <thead><tr><th>日期</th><th>賽事</th><th>對賽比數</th><th>讓球盤</th><th>盤路/大細</th></tr></thead>
                 <tbody>${renderRows(h2h)}</tbody>
               </table>
             </div>`
          : ''
      }

      ${
        hRec.length
          ? `<div style="font-size:12.5px;font-weight:700;margin-bottom:6px">${esc(match.homeHk)} 近期戰績</div>
             <div class="table-scroll-wrap" style="margin-bottom:12px">
               <table class="ios-table">
                 <thead><tr><th>日期</th><th>賽事</th><th>對賽比數</th><th>讓球盤</th><th>盤路/大細</th></tr></thead>
                 <tbody>${renderRows(hRec)}</tbody>
               </table>
             </div>`
          : ''
      }

      ${
        aRec.length
          ? `<div style="font-size:12.5px;font-weight:700;margin-bottom:6px">${esc(match.awayHk)} 近期戰績</div>
             <div class="table-scroll-wrap">
               <table class="ios-table">
                 <thead><tr><th>日期</th><th>賽事</th><th>對賽比數</th><th>讓球盤</th><th>盤路/大細</th></tr></thead>
                 <tbody>${renderRows(aRec)}</tbody>
               </table>
             </div>`
          : ''
      }
    `;
  }

  function buildLineupInjuriesTabHtml(match, detail, isLoading) {
    if (!detail && isLoading) {
      return `<div class="empty-placeholder">正在抓取首發／預計陣容、球員身價與傷停名單…</div>`;
    }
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
            正選總身價：主 <strong>${lu.homeValueWanEur ? `${(lu.homeValueWanEur / 100).toFixed(1)}M €` : '待更新'}</strong>
            vs 客 <strong>${lu.awayValueWanEur ? `${(lu.awayValueWanEur / 100).toFixed(1)}M €` : '待更新'}</strong>
          </span>
        </div>
      </div>

      <div class="two-col-intel" style="margin-bottom:12px">
        <div class="intel-panel">
          <h4>${esc(match.homeHk)} 傷停／禁賽 (${hInj.length})</h4>
          ${
            hInj.length
              ? `<div class="player-chip-list">${hInj
                  .map(
                    (p) =>
                      `<span class="player-chip is-injured">#${esc(p.number)} ${esc(p.name)}${p.reason ? ` (${esc(p.reason)})` : ''}</span>`
                  )
                  .join('')}</div>`
              : `<div style="font-size:12px;color:var(--text-muted)">暫無主力傷停報告</div>`
          }
        </div>
        <div class="intel-panel">
          <h4>${esc(match.awayHk)} 傷停／禁賽 (${aInj.length})</h4>
          ${
            aInj.length
              ? `<div class="player-chip-list">${aInj
                  .map(
                    (p) =>
                      `<span class="player-chip is-injured">#${esc(p.number)} ${esc(p.name)}${p.reason ? ` (${esc(p.reason)})` : ''}</span>`
                  )
                  .join('')}</div>`
              : `<div style="font-size:12px;color:var(--text-muted)">暫無主力傷停報告</div>`
          }
        </div>
      </div>

      <div class="two-col-intel">
        <div class="intel-panel">
          <h4>${esc(match.homeHk)} ${lu.homeFormation ? `(${esc(lu.homeFormation)})` : ''} ${lu.homeCoach ? `· 主帥 ${esc(lu.homeCoach)}` : ''}</h4>
          ${
            flatHome.length
              ? `<div class="player-chip-list">${flatHome
                  .map(
                    (p) =>
                      `<span class="player-chip">#${esc(p.number)} ${esc(p.name)}${p.valueWanEur ? ` (${p.valueWanEur}萬€)` : ''}</span>`
                  )
                  .join('')}</div>`
              : `<div style="font-size:12px;color:var(--text-muted)">官方首發將於賽前約 1 小時公佈</div>`
          }
        </div>
        <div class="intel-panel">
          <h4>${esc(match.awayHk)} ${lu.awayFormation ? `(${esc(lu.awayFormation)})` : ''} ${lu.awayCoach ? `· 主帥 ${esc(lu.awayCoach)}` : ''}</h4>
          ${
            flatAway.length
              ? `<div class="player-chip-list">${flatAway
                  .map(
                    (p) =>
                      `<span class="player-chip">#${esc(p.number)} ${esc(p.name)}${p.valueWanEur ? ` (${p.valueWanEur}萬€)` : ''}</span>`
                  )
                  .join('')}</div>`
              : `<div style="font-size:12px;color:var(--text-muted)">官方首發將於賽前約 1 小時公佈</div>`
          }
        </div>
      </div>
    `;
  }

  function buildLiveAndTechStatsTabHtml(match, detail, isLoading) {
    const liveStats = (detail && detail.liveStats) || match.liveStats || null;
    const techRows = (detail && detail.techStats && detail.techStats.rows) || [];
    const corners = match.odds?.corners || null;

    const cornerCard = corners
      ? `
        <div class="intel-panel" style="margin-bottom:12px">
          <h4>角球盤口（初盤 → 即時盤）</h4>
          <div style="font-size:12.5px;color:var(--text-secondary)">
            讓角盤：初 ${corners.ahOpen ? `${fmtNum(corners.ahOpen[0])} [${corners.ahOpen[1]}] ${fmtNum(corners.ahOpen[2])}` : '—'}
            → 即 <strong>${corners.ahLive ? `${fmtNum(corners.ahLive[0])} [${corners.ahLive[1]}] ${fmtNum(corners.ahLive[2])}` : '—'}</strong><br/>
            角球大細：初 ${corners.ouOpen ? `${fmtNum(corners.ouOpen[0])} [${corners.ouOpen[1]}球] ${fmtNum(corners.ouOpen[2])}` : '—'}
            → 即 <strong>${corners.ouLive ? `${fmtNum(corners.ouLive[0])} [${corners.ouLive[1]}球] ${fmtNum(corners.ouLive[2])}` : '—'}</strong>
          </div>
        </div>`
      : '';

    const liveBars =
      liveStats && Array.isArray(liveStats.items) && liveStats.items.length
        ? `
          <div class="intel-panel" style="margin-bottom:12px">
            <h4>即場／全場實時壓制力技術統計</h4>
            <div class="stat-bar-list">
              ${liveStats.items
                .map(
                  (it) => `
                <div class="stat-bar-item">
                  <div class="stat-bar-head">
                    <span>${esc(it.homeVal)}</span>
                    <span style="color:var(--text-secondary)">${esc(it.label)}</span>
                    <span>${esc(it.awayVal)}</span>
                  </div>
                  <div class="stat-track">
                    <div class="stat-fill-home" style="width:${it.homePct}%"></div>
                    <div class="stat-fill-away" style="width:${it.awayPct}%"></div>
                  </div>
                </div>`
                )
                .join('')}
            </div>
          </div>`
        : '';

    const preTechTable = techRows.length
      ? `
        <div style="font-size:12.5px;font-weight:700;margin-bottom:6px">雙方近 3 場 / 近 10 場場均技術指標</div>
        <div class="table-scroll-wrap">
          <table class="ios-table">
            <thead>
              <tr><th>主近3</th><th>主近10</th><th>技術項目</th><th>客近3</th><th>客近10</th></tr>
            </thead>
            <tbody>
              ${techRows
                .map(
                  (r) => `
                <tr>
                  <td>${r.home3 ?? '—'}</td>
                  <td><strong>${r.home10 ?? '—'}</strong></td>
                  <td style="color:var(--text-secondary)">${esc(r.label)}</td>
                  <td>${r.away3 ?? '—'}</td>
                  <td><strong>${r.away10 ?? '—'}</strong></td>
                </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>`
      : '';

    if (!cornerCard && !liveBars && !preTechTable) {
      return `<div class="empty-placeholder">${isLoading ? '正在同步滾球與技術數據…' : '本場次將於開賽後實時更新滾球射門、危險進攻及實時 xG 壓制數據。'}</div>`;
    }
    return `${cornerCard}${liveBars}${preTechTable}`;
  }

  async function handleAskCopilot(questionText) {
    const match = (state.overview?.matches || []).find((m) => m.id === state.selectedMatchId);
    if (!match) return;
    const q = String(questionText || '').trim();
    const detail = state.detailsById[match.id] || null;

    if (state.isLiveServer) {
      try {
        const res = await fetch('/api/agent/ask', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ matchId: match.id, question: q }),
        });
        if (res.ok) {
          const data = await res.json();
          state.copilotAnswerByMatch[match.id] = data.answer;
          renderInspector();
          return;
        }
      } catch (_e) {
        // fallback to client agent below
      }
    }

    if (window.FootballTraderAgent) {
      state.copilotAnswerByMatch[match.id] = window.FootballTraderAgent.askTraderAgent(match, detail, q);
      renderInspector();
    }
  }

  function setMode(newMode) {
    state.mode = newMode;
    state.subFilter = 'default';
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

      const askPill = ev.target.closest('[data-ask-q]');
      if (askPill) {
        const inp = document.getElementById('copilot-question-input');
        if (inp) inp.value = askPill.dataset.askQ;
        handleAskCopilot(askPill.dataset.askQ);
        return;
      }

      if (ev.target.closest('#btn-ask-copilot')) {
        const inp = document.getElementById('copilot-question-input');
        handleAskCopilot(inp ? inp.value : '');
        return;
      }

      if (ev.target.closest('#btn-close-mobile-inspector')) {
        const pane = document.getElementById('match-inspector-pane');
        if (pane) pane.classList.remove('is-mobile-open');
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

    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && ev.target && ev.target.id === 'copilot-question-input') {
        handleAskCopilot(ev.target.value);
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
})();
