'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');
const { FootballCollector } = require('./src/collector');
const { askTraderAgent } = require('./src/agent');

const ROOT_DIR = __dirname;
const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
const POLL_INTERVAL_MS = Number(process.env.POLL_INTERVAL_MS) || 22000;

const collector = new FootballCollector();

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const ALLOWED_STATIC = new Set([
  '/index.html',
  '/styles.css',
  '/app.js',
  '/live_snapshot.js',
  '/src/agent.js',
]);

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 256 * 1024) {
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

// Hydrate initial memory state from live_snapshot.js if available so first request is instant (<10ms)
function hydrateFromSnapshotIfPresent() {
  const snapPath = path.join(ROOT_DIR, 'live_snapshot.js');
  if (!fs.existsSync(snapPath)) return;
  try {
    const raw = fs.readFileSync(snapPath, 'utf8');
    const eqIdx = raw.indexOf('=');
    if (eqIdx === -1) return;
    const jsonTxt = raw.slice(eqIdx + 1).trim().replace(/;\s*$/, '');
    const snap = JSON.parse(jsonTxt);
    const ov = snap.overview;
    if (ov && Array.isArray(ov.matches) && ov.matches.length) {
      collector.matchesById = new Map(ov.matches.map((m) => [m.id, m]));
      collector.matchOrder = ov.matches.map((m) => m.id);
      collector.lastSyncIso = ov.updatedAt || '';
      collector.rawScannedCount = ov.counts?.rawScanned || ov.matches.length;
      if (snap.details && typeof snap.details === 'object') {
        for (const [mid, det] of Object.entries(snap.details)) {
          collector.deepDetailCache.set(String(mid), {
            ts: Date.now(),
            matchSnapshot: collector.matchesById.get(String(mid)) || null,
            detail: det,
          });
        }
      }
    }
  } catch (_e) {
    // ignore snapshot bootstrap error; live sync will populate
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const parsedUrl = new URL(req.url, `http://localhost:${PORT}`);
    const pathname = parsedUrl.pathname;

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      return res.end();
    }

    if (pathname === '/api/health') {
      return sendJson(res, 200, {
        ok: true,
        updatedAt: collector.lastSyncIso,
        openMarketMatches: collector.matchOrder.length,
      });
    }

    if (pathname === '/api/overview' && req.method === 'GET') {
      if (!collector.matchOrder.length) {
        await collector.syncAllMatches();
      }
      return sendJson(res, 200, collector.getOverviewPayload());
    }

    if (pathname === '/api/refresh' && req.method === 'POST') {
      const ov = await collector.syncAllMatches({ forceDeepRefresh: true });
      return sendJson(res, 200, ov);
    }

    if (pathname.startsWith('/api/match/') && req.method === 'GET') {
      const mid = decodeURIComponent(pathname.slice('/api/match/'.length)).trim();
      if (!/^\d+$/.test(mid)) {
        return sendJson(res, 400, { error: 'Invalid match id' });
      }
      if (!collector.matchOrder.length) {
        await collector.syncAllMatches();
      }
      const detail = await collector.getMatchDeepDetail(mid);
      return sendJson(res, 200, detail);
    }

    if (pathname === '/api/agent/ask' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const mid = String(body.matchId || '').trim();
      const question = String(body.question || '').trim();
      if (!collector.matchOrder.length) {
        await collector.syncAllMatches();
      }
      const match = collector.matchesById.get(mid);
      if (!match) {
        return sendJson(res, 404, { error: '找不到指定場次資料' });
      }
      const detEntry = collector.deepDetailCache.get(mid);
      const det = detEntry ? detEntry.detail : (await collector.getMatchDeepDetail(mid));
      const answer = askTraderAgent(match, det, question);
      return sendJson(res, 200, {
        matchId: mid,
        question,
        answer,
        agentReport: match.agentReport,
      });
    }

    if (pathname === '/api/stream' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'Access-Control-Allow-Origin': '*',
      });
      res.write(`data: ${JSON.stringify({ type: 'connected', updatedAt: collector.lastSyncIso })}\n\n`);
      collector.addSseSubscriber(res);
      return;
    }

    // Static assets serving
    const targetRel = pathname === '/' ? '/index.html' : pathname;
    if (!ALLOWED_STATIC.has(targetRel)) {
      return sendJson(res, 404, { error: 'Not Found' });
    }

    const filePath = path.join(ROOT_DIR, targetRel.slice(1));
    if (!fs.existsSync(filePath)) {
      return sendJson(res, 404, { error: 'Asset not found' });
    }

    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' || targetRel === '/live_snapshot.js' ? 'no-cache' : 'public, max-age=300',
    });
    fs.createReadStream(filePath).pipe(res);
  } catch (err) {
    sendJson(res, 500, { error: err.message || 'Internal Server Error' });
  }
});

if (require.main === module) {
  hydrateFromSnapshotIfPresent();
  server.listen(PORT, HOST, () => {
    console.log(`Football Pro Live Server listening at http://localhost:${PORT}`);
    // Kick off live background sync immediately and then poll continuously
    collector.syncAllMatches().catch((err) => {
      console.error('Initial sync warning:', err.message);
    });
    setInterval(() => {
      collector.syncAllMatches().catch((err) => {
        console.error('Background poll warning:', err.message);
      });
    }, POLL_INTERVAL_MS).unref();
  });
}

module.exports = { server, collector };
