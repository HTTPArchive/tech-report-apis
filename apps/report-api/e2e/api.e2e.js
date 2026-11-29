import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

const APP_DIR = path.resolve(import.meta.dirname, '..');

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : null;
      server.close((err) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(port);
      });
    });
  });
}

async function waitForServer(baseUrl, childProcess, getLogs, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (childProcess.exitCode !== null) {
      throw new Error(
        `functions-framework exited early with code ${childProcess.exitCode}\n${getLogs()}`
      );
    }
    try {
      const res = await fetch(`${baseUrl}/`);
      if (res.status === 200) {
        return;
      }
    } catch {
      // Server not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out waiting for report-api at ${baseUrl}\n${getLogs()}`);
}

async function stopServer(childProcess) {
  if (!childProcess || childProcess.exitCode !== null) {
    return;
  }
  await new Promise((resolve) => {
    const forceKillTimer = setTimeout(() => {
      if (childProcess.exitCode === null) {
        childProcess.kill('SIGKILL');
      }
    }, 2000);
    forceKillTimer.unref();

    childProcess.once('exit', () => {
      clearTimeout(forceKillTimer);
      resolve();
    });

    childProcess.kill('SIGTERM');
  });
}

describe('Tech Report API E2E', () => {
  let baseUrl = process.env.API_BASE_URL?.replace(/\/$/, '') || '';
  let serverProcess = null;

  async function requestApi(pathname, options = {}) {
    const res = await fetch(`${baseUrl}${pathname}`, options);
    const rawText = await res.text();
    let body = null;
    if (rawText) {
      try {
        body = JSON.parse(rawText);
      } catch {
        body = rawText;
      }
    }
    return { status: res.status, headers: res.headers, body, rawText };
  }

  async function postMcp(payload) {
    const res = await fetch(`${baseUrl}/v1/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream'
      },
      body: JSON.stringify(payload)
    });
    const rawText = await res.text();
    const contentType = res.headers.get('content-type') || '';

    let messages = [];
    if (contentType.includes('text/event-stream')) {
      messages = rawText
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim())
        .filter(Boolean)
        .map((jsonLine) => JSON.parse(jsonLine));
    } else if (rawText) {
      const parsed = JSON.parse(rawText);
      messages = Array.isArray(parsed) ? parsed : [parsed];
    }

    return { status: res.status, headers: res.headers, messages, rawText };
  }

  before(async () => {
    if (baseUrl) {
      return;
    }

    const port = await getFreePort();
    baseUrl = `http://127.0.0.1:${port}`;

    let logs = '';
    const npxBin = process.platform === 'win32' ? 'npx.cmd' : 'npx';
    serverProcess = spawn(
      npxBin,
      ['--no-install', 'functions-framework', '--target=app', `--port=${port}`],
      {
        cwd: APP_DIR,
        env: {
          ...process.env,
          PROJECT: process.env.PROJECT || 'httparchive',
          DATABASE: process.env.DATABASE || 'tech-report-api-prod',
          IGNORED_ROUTES: '',
          PORT: String(port)
        },
        stdio: ['ignore', 'pipe', 'pipe']
      }
    );

    serverProcess.stdout.on('data', (chunk) => {
      logs += chunk.toString();
    });
    serverProcess.stderr.on('data', (chunk) => {
      logs += chunk.toString();
    });

    await waitForServer(baseUrl, serverProcess, () => logs);
  });

  after(async () => {
    await stopServer(serverProcess);
  });

  describe('Health, crawler probes & common headers', () => {
    it('GET / returns health status and standard CDN/CORS headers', async () => {
      const res = await requestApi('/');
      assert.equal(res.status, 200);
      assert.deepEqual(res.body, { status: 'ok' });
      assert.equal(res.headers.get('access-control-allow-origin'), '*');
      assert.equal(res.headers.get('cache-tag'), 'report-api');
      assert.match(res.headers.get('cache-control') || '', /s-maxage=86400/);
      assert.equal(res.headers.get('timing-allow-origin'), '*');
    });

    it('OPTIONS preflight returns 204 with CORS headers on / and /v1/technologies', async () => {
      for (const pathName of ['/', '/v1/technologies']) {
        const res = await requestApi(pathName, {
          method: 'OPTIONS',
          headers: {
            Origin: 'https://httparchive.org',
            'Access-Control-Request-Method': 'GET',
            'Access-Control-Request-Headers': 'Content-Type'
          }
        });
        assert.equal(res.status, 204);
        assert.equal(res.headers.get('access-control-allow-origin'), '*');
        assert.match(res.headers.get('access-control-allow-methods') || '', /GET/);
      }
    });

    it('GET /robots.txt returns plain text directives', async () => {
      const res = await requestApi('/robots.txt');
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') || '', /text\/plain/);
      assert.match(res.rawText, /User-agent: \*/);
    });

    it('GET /favicon.ico returns 204', async () => {
      const res = await requestApi('/favicon.ico');
      assert.equal(res.status, 204);
    });

    it('GET /.well-known/oauth-protected-resource returns 404 JSON', async () => {
      const res = await requestApi('/.well-known/oauth-protected-resource');
      assert.equal(res.status, 404);
      assert.deepEqual(res.body, { error: 'OAuth not configured' });
    });
  });

  describe('Metadata endpoints (Firestore)', () => {
    it('GET /v1/technologies returns technologies and supports filtering & field masks', async () => {
      const all = await requestApi('/v1/technologies');
      assert.equal(all.status, 200);
      assert.ok(Array.isArray(all.body) && all.body.length > 0);

      const wpFields = await requestApi('/v1/technologies?technology=WordPress&fields=technology,icon');
      assert.equal(wpFields.status, 200);
      assert.ok(Array.isArray(wpFields.body) && wpFields.body.length > 0);
      const wpEntry = wpFields.body.find((item) => item.technology === 'WordPress');
      assert.ok(wpEntry, 'Expected WordPress entry');
      assert.equal(typeof wpEntry.icon, 'string');

      const wpOnlyName = await requestApi('/v1/technologies?technology=WordPress&onlyname=true');
      assert.equal(wpOnlyName.status, 200);
      assert.deepEqual(wpOnlyName.body, ['WordPress']);

      const cms = await requestApi('/v1/technologies?category=CMS&onlyname=true');
      assert.equal(cms.status, 200);
      assert.ok(Array.isArray(cms.body) && cms.body.includes('WordPress'));
    });

    it('GET /v1/categories returns categories including CMS technologies array', async () => {
      const all = await requestApi('/v1/categories');
      assert.equal(all.status, 200);
      assert.ok(Array.isArray(all.body) && all.body.length > 0);

      const cms = await requestApi('/v1/categories?category=CMS');
      assert.equal(cms.status, 200);
      assert.ok(Array.isArray(cms.body) && cms.body.length > 0);
      assert.ok(Array.isArray(cms.body[0].technologies) && cms.body[0].technologies.length > 0);
    });

    it('GET /v1/ranks, /v1/geos, and /v1/versions return non-empty arrays', async () => {
      for (const endpoint of ['/v1/ranks', '/v1/geos', '/v1/versions?technology=WordPress']) {
        const res = await requestApi(endpoint);
        assert.equal(res.status, 200, `${endpoint} failed with ${res.status}`);
        assert.ok(Array.isArray(res.body) && res.body.length > 0, `${endpoint} returned empty`);
      }
    });

    it('GET /v1/dates and /v1/metric return crawl dates and metric config', async () => {
      const dates = await requestApi('/v1/dates');
      assert.equal(dates.status, 200);
      assert.ok(Array.isArray(dates.body?.dates) && dates.body.dates.length > 0);

      const metric = await requestApi('/v1/metric?id=bytesHtml');
      assert.equal(metric.status, 200);
      assert.ok(metric.body?.metric);
      assert.ok(metric.body?.latest);
    });
  });

  describe('Report endpoints (Firestore)', () => {
    it('GET /v1/adoption handles default ALL, single tech, geo/rank, and latest', async () => {
      const def = await requestApi('/v1/adoption');
      assert.equal(def.status, 200);
      assert.ok(Array.isArray(def.body) && def.body.length > 0);
      assert.ok(def.body.every((row) => row.technology === 'ALL'));

      const wp = await requestApi('/v1/adoption?technology=WordPress&start=latest');
      assert.equal(wp.status, 200);
      assert.ok(Array.isArray(wp.body) && wp.body.length > 0);
      assert.ok(wp.body.every((row) => row.technology === 'WordPress'));

      const filtered = await requestApi('/v1/adoption?technology=WordPress&geo=Mexico&rank=Top%201M');
      assert.equal(filtered.status, 200);
      assert.ok(Array.isArray(filtered.body) && filtered.body.length > 0);
      assert.ok(filtered.body.every((row) => row.technology === 'WordPress'));
    });

    it('GET /v1/cwv, /v1/lighthouse, /v1/page-weight, /v1/audits return WordPress series', async () => {
      const cwvDefault = await requestApi('/v1/cwv');
      assert.equal(cwvDefault.status, 200);
      assert.ok(Array.isArray(cwvDefault.body) && cwvDefault.body.length > 0);
      assert.ok(cwvDefault.body.every((row) => row.technology === 'ALL'));

      for (const endpoint of [
        '/v1/cwv?technology=WordPress&start=latest',
        '/v1/lighthouse?technology=WordPress&start=latest',
        '/v1/page-weight?technology=WordPress&start=latest',
        '/v1/audits?technology=WordPress&start=latest'
      ]) {
        const res = await requestApi(endpoint);
        assert.equal(res.status, 200, `${endpoint} failed with ${res.status}`);
        assert.ok(Array.isArray(res.body) && res.body.length > 0, `${endpoint} returned empty`);
      }
    });

    it('GET /v1/geo-breakdown returns geo rows for ALL and WordPress', async () => {
      const all = await requestApi('/v1/geo-breakdown');
      assert.equal(all.status, 200);
      assert.ok(Array.isArray(all.body) && all.body.length > 0);
      assert.ok(all.body.every((row) => row.technology === 'ALL' && 'geo' in row));

      const wp = await requestApi('/v1/geo-breakdown?technology=WordPress');
      assert.equal(wp.status, 200);
      assert.ok(Array.isArray(wp.body) && wp.body.length > 0);
      assert.ok(wp.body.every((row) => row.technology === 'WordPress' && 'geo' in row));
    });
  });

  describe('Dynamic BigQuery endpoint (/v1/cwv-distribution)', () => {
    it('returns histogram buckets for single technology and both clients', async () => {
      const res = await requestApi('/v1/cwv-distribution?technology=Wix&date=2026-02-01');
      assert.equal(res.status, 200);
      assert.ok(Array.isArray(res.body) && res.body.length > 0);
      assert.ok(
        res.body.every(
          (row) =>
            row.technology === 'Wix' &&
            row.geo === 'ALL' &&
            'loading_bucket' in row &&
            'lcp_origins' in row &&
            'inp_origins' in row &&
            'cls_origins' in row
        )
      );
      const clients = [...new Set(res.body.map((row) => row.client))].sort();
      assert.deepEqual(clients, ['desktop', 'mobile']);
    });

    it('filters by multiple technologies, rank, and specific geo', async () => {
      const res = await requestApi(
        '/v1/cwv-distribution?technology=Wix,WordPress&date=2026-02-01&rank=10000&geo=United%20States%20of%20America'
      );
      assert.equal(res.status, 200);
      assert.ok(Array.isArray(res.body) && res.body.length > 0);
      assert.ok(
        res.body.every(
          (row) =>
            (row.technology === 'Wix' || row.technology === 'WordPress') &&
            row.geo === 'United States of America'
        )
      );
    });

    it('returns 400 when required technology parameter is missing', async () => {
      const res = await requestApi('/v1/cwv-distribution');
      assert.equal(res.status, 400);
    });
  });

  describe('GCS static proxy (/v1/static/*)', () => {
    it('serves an icon with ETag and supports 304 conditional requests', async () => {
      const techRes = await requestApi('/v1/technologies?technology=WordPress&fields=icon');
      const iconName = techRes.body?.[0]?.icon || 'WordPress.png';

      const iconRes = await requestApi(`/v1/static/icons/${encodeURIComponent(iconName)}`);
      assert.equal(iconRes.status, 200);
      assert.equal(iconRes.headers.get('cache-tag'), 'bucket-proxy');
      const etag = iconRes.headers.get('etag');
      assert.ok(etag, 'Expected ETag header on static asset');

      const notModifiedRes = await requestApi(`/v1/static/icons/${encodeURIComponent(iconName)}`, {
        headers: { 'If-None-Match': etag }
      });
      assert.equal(notModifiedRes.status, 304);
    });

    it('blocks restricted crawls/ and results/ paths with 400', async () => {
      for (const blockedPath of ['/v1/static/crawls/test.json', '/v1/static/results/test.json']) {
        const res = await requestApi(blockedPath);
        assert.equal(res.status, 400);
      }
    });

    it('returns 404 for nonexistent static files', async () => {
      const res = await requestApi('/v1/static/icons/__nonexistent_e2e_test__.png');
      assert.equal(res.status, 404);
    });
  });

  describe('Streamable HTTP MCP endpoint (/v1/mcp)', () => {
    it('handles OPTIONS, HEAD, non-SSE GET, and rejects unsupported PUT', async () => {
      const optionsRes = await requestApi('/v1/mcp', { method: 'OPTIONS' });
      assert.equal(optionsRes.status, 204);
      assert.match(optionsRes.headers.get('access-control-allow-methods') || '', /POST/);

      const headRes = await requestApi('/v1/mcp', { method: 'HEAD' });
      assert.equal(headRes.status, 200);

      const getRes = await requestApi('/v1/mcp', {
        headers: { Accept: 'text/html' }
      });
      assert.equal(getRes.status, 200);
      assert.match(getRes.headers.get('content-type') || '', /text\/plain/);
      assert.match(getRes.rawText, /HTTP Archive MCP Server/);

      const putRes = await requestApi('/v1/mcp', { method: 'PUT' });
      assert.equal(putRes.status, 405);
      assert.ok(putRes.headers.get('allow'));
    });

    it('supports JSON-RPC initialize, tools/list, and tools/call (list_ranks)', async () => {
      const initRes = await postMcp({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'report-api-e2e', version: '1.0.0' }
        }
      });
      assert.equal(initRes.status, 200);
      const initMsg = initRes.messages.find((msg) => msg.id === 1);
      assert.ok(initMsg?.result?.serverInfo, `Unexpected initialize response: ${initRes.rawText}`);

      const listRes = await postMcp({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list',
        params: {}
      });
      assert.equal(listRes.status, 200);
      const listMsg = listRes.messages.find((msg) => msg.id === 2);
      const toolNames = (listMsg?.result?.tools || []).map((t) => t.name);
      for (const expectedTool of [
        'search_technologies',
        'get_cwv_metrics',
        'get_cwv_distribution',
        'list_ranks',
        'list_geos'
      ]) {
        assert.ok(toolNames.includes(expectedTool), `Missing MCP tool: ${expectedTool}`);
      }

      const callRes = await postMcp({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'list_ranks',
          arguments: {}
        }
      });
      assert.equal(callRes.status, 200);
      const callMsg = callRes.messages.find((msg) => msg.id === 3);
      assert.ok(Array.isArray(callMsg?.result?.content) && callMsg.result.content.length > 0);
    });
  });

  describe('Error handling', () => {
    it('returns 404 JSON for unknown routes', async () => {
      const res = await requestApi('/v1/does-not-exist');
      assert.equal(res.status, 404);
      assert.deepEqual(res.body, { error: 'Not Found' });
    });

    it('returns 400 JSON for malformed percent-encoded URLs', async () => {
      const res = await requestApi('/v1/static/%E0%A4%A');
      assert.equal(res.status, 400);
      assert.ok(Array.isArray(res.body?.errors) && res.body.errors.length > 0);
    });
  });
});
