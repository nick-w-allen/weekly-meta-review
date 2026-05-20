import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { config, publicStatus } from './server/config.js';
import {
  createMetaOAuthSession,
  getMetaConnectionSummary,
  handleMetaOAuthCallback,
  listMetaAdAccounts,
} from './server/meta.js';
import { deleteProfile, readProfiles, resolveProfile, upsertProfile } from './server/storage.js';
import { runWeeklyReview } from './server/report.js';

const distDir = path.join(config.repoRoot, 'dist');

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload, null, 2));
}

function sendHtml(res, statusCode, html) {
  res.writeHead(statusCode, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(html);
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }

  if (!chunks.length) {
    return {};
  }

  const text = Buffer.concat(chunks).toString('utf8');
  try {
    return JSON.parse(text);
  } catch {
    const error = new Error('Request body must be valid JSON.');
    error.statusCode = 400;
    throw error;
  }
}

function contentTypeFor(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.html':
      return 'text/html; charset=utf-8';
    case '.js':
      return 'text/javascript; charset=utf-8';
    case '.css':
      return 'text/css; charset=utf-8';
    case '.svg':
      return 'image/svg+xml';
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.json':
      return 'application/json; charset=utf-8';
    default:
      return 'application/octet-stream';
  }
}

function serveStatic(url, res) {
  if (!fs.existsSync(distDir)) {
    sendHtml(
      res,
      200,
      `<!doctype html><html><head><title>Weekly Meta Review</title></head><body style="font-family:Arial,sans-serif;max-width:720px;margin:48px auto;line-height:1.5"><h1>Weekly Meta Review</h1><p>The app shell has not been built yet.</p><pre>npm install\nnpm run build\nnpm start</pre></body></html>`
    );
    return;
  }

  const pathname = decodeURIComponent(url.pathname);
  const requestedPath = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.normalize(path.join(distDir, requestedPath));

  if (!filePath.startsWith(distDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    const indexPath = path.join(distDir, 'index.html');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(fs.readFileSync(indexPath));
    return;
  }

  res.writeHead(200, {
    'Content-Type': contentTypeFor(filePath),
    'Cache-Control': filePath.endsWith('index.html') ? 'no-store' : 'public, max-age=31536000',
  });
  fs.createReadStream(filePath).pipe(res);
}

function renderMetaOAuthComplete(token) {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Meta OAuth Complete</title>
    <style>
      body { font-family: Arial, sans-serif; max-width: 760px; margin: 48px auto; line-height: 1.5; }
      pre { background: #f3f4f6; padding: 14px; overflow: auto; border-radius: 8px; }
    </style>
  </head>
  <body>
    <h1>Meta OAuth Complete</h1>
    <p>The long-lived Meta access token has been saved locally for Weekly Meta Review.</p>
    <pre>${JSON.stringify(
      {
        tokenType: token.tokenType,
        issuedAt: token.issuedAt,
        expiresAt: token.expiresAt,
        userId: token.userId,
        scope: token.scope,
      },
      null,
      2
    )}</pre>
    <p><a href="http://localhost:${config.port}/#accounts">Return to Weekly Meta Review</a></p>
  </body>
</html>`;
}

function renderMetaOAuthMissingCallback() {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Meta OAuth Not Started</title>
    <style>
      body { font-family: Arial, sans-serif; max-width: 760px; margin: 48px auto; line-height: 1.5; color: #17202a; }
      a { color: #0f8b8d; font-weight: 700; }
      .box { border: 1px solid #f1c2c2; background: #fff0f0; color: #9d2d2d; border-radius: 8px; padding: 16px; }
    </style>
  </head>
  <body>
    <h1>Meta OAuth was not started from the app</h1>
    <div class="box">
      This callback URL is only valid after Meta redirects back with a code and state.
    </div>
    <p>Open Weekly Meta Review, then click <strong>Reconnect Meta</strong> or <strong>Meta OAuth</strong>.</p>
    <p><a href="http://localhost:${config.port}/#accounts">Return to Weekly Meta Review</a></p>
  </body>
</html>`;
}

async function handleApi(req, res, url) {
  const method = req.method || 'GET';

  if (method === 'GET' && url.pathname === '/api/status') {
    sendJson(res, 200, publicStatus());
    return true;
  }

  if (method === 'GET' && url.pathname === '/api/meta/connection') {
    sendJson(res, 200, getMetaConnectionSummary());
    return true;
  }

  if (method === 'GET' && url.pathname === '/api/meta/oauth/start') {
    sendJson(res, 200, createMetaOAuthSession());
    return true;
  }

  if (method === 'GET' && url.pathname === '/api/meta/oauth/callback') {
    const callbackQuery = Object.fromEntries(url.searchParams.entries());
    if (!callbackQuery.code || !callbackQuery.state) {
      sendHtml(res, 400, renderMetaOAuthMissingCallback());
      return true;
    }

    const token = await handleMetaOAuthCallback(callbackQuery);
    sendHtml(res, 200, renderMetaOAuthComplete(token));
    return true;
  }

  if (method === 'GET' && url.pathname === '/api/meta/accounts') {
    sendJson(res, 200, await listMetaAdAccounts());
    return true;
  }

  if (method === 'GET' && url.pathname === '/api/profiles') {
    sendJson(res, 200, { profiles: readProfiles() });
    return true;
  }

  if (method === 'POST' && url.pathname === '/api/profiles') {
    const payload = await readJsonBody(req);
    sendJson(res, 201, { profile: upsertProfile(payload), profiles: readProfiles() });
    return true;
  }

  const deleteProfileMatch = url.pathname.match(/^\/api\/profiles\/([^/]+)$/u);
  if (method === 'DELETE' && deleteProfileMatch) {
    sendJson(res, 200, deleteProfile(decodeURIComponent(deleteProfileMatch[1])));
    return true;
  }

  if (method === 'POST' && url.pathname === '/api/review') {
    const payload = await readJsonBody(req);
    const profile = resolveProfile({
      profileId: payload.profileId,
      adAccountId: payload.adAccountId,
    });
    const report = await runWeeklyReview({
      profile,
      start: payload.start,
      end: payload.end,
      compareStart: payload.compareStart,
      compareEnd: payload.compareEnd,
      monthlyBudget: payload.monthlyBudget,
    });
    sendJson(res, 200, report);
    return true;
  }

  return false;
}

async function requestHandler(req, res) {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    if (url.pathname.startsWith('/api/')) {
      const handled = await handleApi(req, res, url);
      if (!handled) {
        sendJson(res, 404, { error: 'Not found' });
      }
      return;
    }

    serveStatic(url, res);
  } catch (error) {
    const statusCode = error.statusCode || 500;
    sendJson(res, statusCode, {
      error: error.message || 'Unexpected server error.',
      details: error.details || undefined,
    });
  }
};

function getRedirectPort() {
  try {
    const redirectUrl = new URL(config.meta.redirectUri);
    const port = Number(redirectUrl.port || (redirectUrl.protocol === 'https:' ? 443 : 80));
    const host = redirectUrl.hostname;
    if ((host === 'localhost' || host === '127.0.0.1') && port !== config.port) {
      return port;
    }
  } catch {
    return null;
  }
  return null;
}

const server = http.createServer(requestHandler);

server.listen(config.port, () => {
  console.log(`Weekly Meta Review listening on http://localhost:${config.port}`);
});

const redirectPort = getRedirectPort();
if (redirectPort) {
  const redirectServer = http.createServer(requestHandler);
  redirectServer.listen(redirectPort, () => {
    console.log(`Weekly Meta Review OAuth callback listening on http://localhost:${redirectPort}`);
  });
}
