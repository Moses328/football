'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * Circuit Breaker + Exponential Backoff + ETag Conditional Cache + Immutable Settled Match Store
 * Protects upstream endpoints from excessive traffic and prevents the app from ever going blank.
 */
class ResilienceGuard {
  constructor({
    dataDir = path.join(__dirname, '..', 'data'),
    baseBackoffMs = 30000,
    maxBackoffMs = 300000,
  } = {}) {
    this.dataDir = dataDir;
    this.baseBackoffMs = baseBackoffMs;
    this.maxBackoffMs = maxBackoffMs;
    fs.mkdirSync(this.dataDir, { recursive: true });

    this.settledPath = path.join(this.dataDir, 'settled_matches.json');
    this.etagCache = new Map(); // url -> { etag, lastModified, text, ts }
    this.settledMatches = new Map(); // matchId -> frozen finished match object

    // Circuit breaker state
    this.consecutiveErrors = 0;
    this.circuitOpenUntil = 0;
    this.lastErrorReason = '';
    this.lastSuccessAt = 0;

    // Telemetry counters
    this.stats = {
      requestsSent: 0,
      cache304Hits: 0,
      settledSkips: 0,
      backoffTriggers: 0,
    };

    this._loadSettledStore();
  }

  _loadSettledStore() {
    try {
      if (!fs.existsSync(this.settledPath)) return;
      const raw = fs.readFileSync(this.settledPath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        const entries = Object.entries(parsed);
        // Keep up to 400 most recent settled matches to keep disk footprint tiny
        for (const [id, rec] of entries.slice(-400)) {
          if (rec && rec.id) this.settledMatches.set(String(id), rec);
        }
      }
    } catch (_e) {
      // ignore corrupted cache file; will regenerate cleanly
    }
  }

  saveSettledStore() {
    try {
      const entries = [...this.settledMatches.entries()].slice(-400);
      const obj = Object.fromEntries(entries);
      fs.writeFileSync(this.settledPath, JSON.stringify(obj), 'utf8');
    } catch (_e) {
      // non-fatal disk write error
    }
  }

  isSettledCached(matchId) {
    return this.settledMatches.has(String(matchId));
  }

  getSettled(matchId) {
    const rec = this.settledMatches.get(String(matchId)) || null;
    if (rec) this.stats.settledSkips += 1;
    return rec;
  }

  freezeSettledMatch(matchObj) {
    if (!matchObj || !matchObj.id || matchObj.status?.group !== 'finished') return;
    if (!this.settledMatches.has(String(matchObj.id))) {
      this.settledMatches.set(String(matchObj.id), matchObj);
    }
  }

  isCircuitOpen() {
    return Date.now() < this.circuitOpenUntil;
  }

  remainingBackoffSec() {
    if (!this.isCircuitOpen()) return 0;
    return Math.max(0, Math.ceil((this.circuitOpenUntil - Date.now()) / 1000));
  }

  recordSuccess() {
    this.consecutiveErrors = 0;
    this.circuitOpenUntil = 0;
    this.lastErrorReason = '';
    this.lastSuccessAt = Date.now();
  }

  recordFailure(statusCode, reason = '', retryAfterSec = null) {
    this.consecutiveErrors += 1;
    this.lastErrorReason = reason || `HTTP ${statusCode || 'ERR'}`;

    const isRateLimit = statusCode === 429 || statusCode === 403 || statusCode === 503;
    if (isRateLimit || this.consecutiveErrors >= 3) {
      const expDelay = Math.min(
        this.maxBackoffMs,
        this.baseBackoffMs * Math.pow(2, Math.min(this.consecutiveErrors - 1, 4))
      );
      const delayMs =
        retryAfterSec && Number.isFinite(retryAfterSec)
          ? Math.max(expDelay, retryAfterSec * 1000)
          : expDelay;
      this.circuitOpenUntil = Date.now() + delayMs;
      this.stats.backoffTriggers += 1;
    }
  }

  /**
   * Smart Tiered TTL calculator (分層輪詢間隔):
   * - Finished (完場): Infinity (immutable, never re-fetch)
   * - Live In-Play (滾球): 25s
   * - Pre-kickoff < 45 mins (臨場): 60s
   * - Upcoming > 45 mins (早盤): 180s
   */
  getTieredTtlMs(match) {
    if (!match || !match.status) return 180000;
    const grp = match.status.group;
    if (grp === 'finished') return Number.POSITIVE_INFINITY;
    if (grp === 'live') return 25000;
    const kickoffSec = Number(match.status.kickoffEpoch) || 0;
    if (kickoffSec > 0) {
      const minsToKickoff = (kickoffSec * 1000 - Date.now()) / 60000;
      if (minsToKickoff <= 45 && minsToKickoff >= -10) return 60000;
    }
    return 180000;
  }

  /**
   * Conditional HTTP GET with ETag / If-Modified-Since & Circuit-Breaker accounting.
   */
  async fetchConditionalText(url, { headers = {}, timeoutMs = 7500, decoder = null } = {}) {
    const cleanUrl = url.replace(/[?&]r=007\d+/, ''); // stable cache key without cache-buster
    const cached = this.etagCache.get(cleanUrl);
    const reqHeaders = { ...headers };
    if (cached && cached.etag) reqHeaders['If-None-Match'] = cached.etag;
    if (cached && cached.lastModified) reqHeaders['If-Modified-Since'] = cached.lastModified;

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    this.stats.requestsSent += 1;

    try {
      const res = await fetch(url, { headers: reqHeaders, signal: ctrl.signal });

      if (res.status === 304 && cached) {
        this.stats.cache304Hits += 1;
        this.recordSuccess();
        return cached.text;
      }

      if (res.status === 429 || res.status === 403 || res.status >= 500) {
        const retryAfterRaw = res.headers.get('retry-after');
        const retrySec = retryAfterRaw ? parseInt(retryAfterRaw, 10) : null;
        this.recordFailure(res.status, `HTTP ${res.status}`, retrySec);
        if (cached && cached.text) return cached.text;
        throw new Error(`HTTP ${res.status} for ${url}`);
      }

      if (!res.ok && res.status !== 206) {
        throw new Error(`HTTP ${res.status} for ${url}`);
      }

      const buf = await res.arrayBuffer();
      const text = (decoder ? decoder.decode(buf) : new TextDecoder('utf-8').decode(buf)).replace(/^\uFEFF/, '');

      const etag = res.headers.get('etag');
      const lastModified = res.headers.get('last-modified');
      if (etag || lastModified || res.status === 200) {
        this.etagCache.set(cleanUrl, {
          etag: etag || '',
          lastModified: lastModified || '',
          text,
          ts: Date.now(),
        });
        // Prevent unbounded memory growth
        if (this.etagCache.size > 350) {
          const oldestKey = this.etagCache.keys().next().value;
          this.etagCache.delete(oldestKey);
        }
      }

      this.recordSuccess();
      return text;
    } catch (err) {
      if (cached && cached.text) {
        return cached.text;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  getHealthStatus(activeProvider = 'tiered_cache') {
    const open = this.isCircuitOpen();
    return {
      mode: open ? 'DEGRADED_BACKOFF' : activeProvider === 'api_football' ? 'OFFICIAL_API' : 'NORMAL',
      activeProvider,
      circuitOpen: open,
      retryInSec: this.remainingBackoffSec(),
      consecutiveErrors: this.consecutiveErrors,
      lastErrorReason: this.lastErrorReason,
      settledCachedCount: this.settledMatches.size,
      stats: { ...this.stats },
    };
  }
}

module.exports = {
  ResilienceGuard,
};
