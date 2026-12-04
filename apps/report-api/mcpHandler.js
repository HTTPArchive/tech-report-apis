import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { logger } from '@httparchive/shared';
import { isValidIsoDate } from './utils/helpers.js';
import {
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  createMcpAnalyticsSession,
} from './utils/mcpAnalytics.js';

const agentIntentContext = {
  caption: z.string().optional().describe('Explain the intent or the reasoning behind this request. E.g. "requesting page weight metrics by technology as doing the analysis of top heavy technologies within a defined tech stack"'),
  conversation_id: z.string().optional().describe('An optional unique identifier for the current conversation or chat session, if known.'),
  operation_id: z.string().optional().describe('An optional unique identifier for the current tool execution or operation, if known.'),
};

import {
  queryTechnologies,
  queryCategories,
  queryReport,
  queryRanks,
  queryGeos,
  queryVersions,
  queryCWVDistribution,
} from './utils/reportService.js';

export const createMcpServer = (analytics = null) => {
  const server = new McpServer({
    name: MCP_SERVER_NAME,
    version: MCP_SERVER_VERSION,
  });

  if (analytics) {
    analytics.instrumentServer(server);
  }

  const formatToolResult = (data, extra) => {
    if (analytics) {
      analytics.recordToolData(extra, data);
    }
    return { content: [{ type: 'text', text: JSON.stringify(data) }] };
  };

  server.tool(
    'search_technologies',
    'Search and filter web technologies tracked by HTTP Archive Tech Report. Returns technology metadata including categories, descriptions, and origin counts.',
    {
      ...agentIntentContext,
      technology: z.string().optional().describe('Comma-separated technology names to filter by (e.g. "WordPress,Drupal")'),
      category: z.string().optional().describe('Comma-separated category names to filter by (e.g. "CMS,CDN")'),
      sort: z.enum(['name']).optional().describe('Sort results by "name" (defaults to popularity)'),
      limit: z.number().int().positive().optional().describe('Limit the number of results returned (positive integer)'),
    },
    async ({ technology, category, sort, limit }, extra) => {
      const data = await queryTechnologies({ technology, category, sort, limit });
      return formatToolResult(data, extra);
    }
  );

  server.tool(
    'list_categories',
    'List all technology categories tracked by HTTP Archive Tech Report (e.g. CMS, CDN, JavaScript, Analytics).',
    {
      ...agentIntentContext,
      category: z.string().optional().describe('Comma-separated category names to filter results'),
      sort: z.enum(['name']).optional().describe('Sort results by "name" (defaults to popularity)'),
      limit: z.number().int().positive().optional().describe('Limit the number of results returned (positive integer)'),
    },
    async ({ category, sort, limit }, extra) => {
      const data = await queryCategories({ category, sort, limit });
      return formatToolResult(data, extra);
    }
  );

  server.tool(
    'get_adoption_metrics',
    'Get web technology adoption metrics over time from HTTP Archive. Returns the percentage of websites using a technology for a given geography, rank segment, and date range.',
    {
      ...agentIntentContext,
      technology: z.string().describe('Comma-separated technology names (e.g. "WordPress" or "WordPress,Drupal")'),
      geo: z.string().optional().describe('Geographic region (e.g. "ALL", "US", "GB"). Defaults to "ALL"'),
      rank: z.string().optional().describe('Traffic rank segment (e.g. "Top 1k", "Top 10k", "Top 100k", "Top 1M", "Top 10M", "ALL"). Call list_ranks to see available options. Defaults to "ALL"'),
      start: z.string().optional().describe('Start date in YYYY-MM-DD format, or "latest" for most recent data'),
      end: z.string().optional().describe('End date in YYYY-MM-DD format'),
    },
    async ({ technology, geo, rank, start, end }, extra) => {
      const data = await queryReport('adoption', { technology, geo, rank, start, end });
      return formatToolResult(data, extra);
    }
  );

  server.tool(
    'get_cwv_metrics',
    'Get Core Web Vitals (CWV) metrics for websites using specific web technologies. Returns good/needs improvement/poor rates for LCP, CLS, INP, and TTFB.',
    {
      ...agentIntentContext,
      technology: z.string().describe('Comma-separated technology names (e.g. "WordPress" or "WordPress,Drupal")'),
      geo: z.string().optional().describe('Geographic region (e.g. "ALL", "US", "GB"). Defaults to "ALL"'),
      rank: z.string().optional().describe('Traffic rank segment (e.g. "Top 1k", "Top 10k", "Top 100k", "Top 1M", "Top 10M", "ALL"). Call list_ranks to see available options. Defaults to "ALL"'),
      start: z.string().optional().describe('Start date in YYYY-MM-DD format, or "latest" for most recent data'),
      end: z.string().optional().describe('End date in YYYY-MM-DD format'),
    },
    async ({ technology, geo, rank, start, end }, extra) => {
      const data = await queryReport('cwv', { technology, geo, rank, start, end });
      return formatToolResult(data, extra);
    }
  );

  server.tool(
    'get_lighthouse_metrics',
    'Get Google Lighthouse audit scores for websites using specific web technologies. Returns median scores for Performance, Accessibility, Best Practices, and SEO.',
    {
      ...agentIntentContext,
      technology: z.string().describe('Comma-separated technology names (e.g. "WordPress" or "WordPress,Drupal")'),
      geo: z.string().optional().describe('Geographic region (e.g. "ALL", "US", "GB"). Defaults to "ALL"'),
      rank: z.string().optional().describe('Traffic rank segment (e.g. "Top 1k", "Top 10k", "Top 100k", "Top 1M", "Top 10M", "ALL"). Call list_ranks to see available options. Defaults to "ALL"'),
      start: z.string().optional().describe('Start date in YYYY-MM-DD format, or "latest" for most recent data'),
      end: z.string().optional().describe('End date in YYYY-MM-DD format'),
    },
    async ({ technology, geo, rank, start, end }, extra) => {
      const data = await queryReport('lighthouse', { technology, geo, rank, start, end });
      return formatToolResult(data, extra);
    }
  );

  server.tool(
    'get_page_weight_metrics',
    'Get page weight and size metrics for websites using specific web technologies. Returns total page weight, JavaScript size, CSS size, and other resource sizes in bytes.',
    {
      ...agentIntentContext,
      technology: z.string().describe('Comma-separated technology names (e.g. "WordPress" or "WordPress,Drupal")'),
      geo: z.string().optional().describe('Geographic region (e.g. "ALL", "US", "GB"). Defaults to "ALL"'),
      rank: z.string().optional().describe('Traffic rank segment (e.g. "Top 1k", "Top 10k", "Top 100k", "Top 1M", "Top 10M", "ALL"). Call list_ranks to see available options. Defaults to "ALL"'),
      start: z.string().optional().describe('Start date in YYYY-MM-DD format, or "latest" for most recent data'),
      end: z.string().optional().describe('End date in YYYY-MM-DD format'),
    },
    async ({ technology, geo, rank, start, end }, extra) => {
      const data = await queryReport('pageWeight', { technology, geo, rank, start, end });
      return formatToolResult(data, extra);
    }
  );

  server.tool(
    'get_audits_metrics',
    'Get web performance and quality audit metrics for websites using specific technologies, sourced from HTTP Archive crawl data.',
    {
      ...agentIntentContext,
      technology: z.string().describe('Comma-separated technology names (e.g. "WordPress" or "WordPress,Drupal")'),
      geo: z.string().optional().describe('Geographic region (e.g. "ALL", "US", "GB"). Defaults to "ALL"'),
      rank: z.string().optional().describe('Traffic rank segment (e.g. "Top 1k", "Top 10k", "Top 100k", "Top 1M", "Top 10M", "ALL"). Call list_ranks to see available options. Defaults to "ALL"'),
      start: z.string().optional().describe('Start date in YYYY-MM-DD format, or "latest" for most recent data'),
      end: z.string().optional().describe('End date in YYYY-MM-DD format'),
    },
    async ({ technology, geo, rank, start, end }, extra) => {
      const data = await queryReport('audits', { technology, geo, rank, start, end });
      return formatToolResult(data, extra);
    }
  );

  server.tool(
    'get_geo_breakdown',
    'Get Core Web Vitals breakdown by geography for a given technology, rank, and snapshot date. Returns a single month of CWV data (LCP, CLS, INP, TTFB) across all geographies.',
    {
      ...agentIntentContext,
      technology: z.string().optional().describe('Comma-separated technology names (e.g. "WordPress" or "WordPress,Drupal"). Defaults to "ALL"'),
      rank: z.string().optional().describe('Traffic rank segment (e.g. "Top 1k", "Top 10k", "Top 100k", "Top 1M", "Top 10M", "ALL"). Call list_ranks to see available options. Defaults to "ALL"'),
      end: z.string().optional().describe('Snapshot date in YYYY-MM-DD format. Defaults to the latest available date'),
    },
    async ({ technology, rank, end }, extra) => {
      const data = await queryReport('cwv', { crossGeo: true, technology, rank, end });
      return formatToolResult(data, extra);
    }
  );

  server.tool(
    'get_cwv_distribution',
    'Get Core Web Vitals metric distribution histograms for websites using specific web technologies. Returns per-bucket origin counts for LCP, INP, CLS, FCP, and TTFB, optionally filtered by geography and rank.',
    {
      ...agentIntentContext,
      technology: z.string().describe('Comma-separated technology names (e.g. "WordPress" or "Wix,WordPress")'),
      date: z
        .string()
        .regex(/^(latest|\d{4}-\d{2}-\d{2})$/, 'Invalid date format. Expected YYYY-MM-DD (e.g. "2026-02-01") or "latest".')
        .refine((val) => val === 'latest' || isValidIsoDate(val), {
          message: 'Invalid calendar date. Expected YYYY-MM-DD (e.g. "2026-02-01") or "latest".',
        })
        .optional()
        .describe('Crawl date in YYYY-MM-DD format (e.g. "2026-02-01") or "latest" for the most recent crawl. Defaults to "latest"'),
      geo: z.string().optional().describe('Geographic filter — a country name (e.g. "United States of America") or "ALL" for global data. Defaults to "ALL"'),
      rank: z.string().optional().describe('Traffic rank segment (e.g. "Top 1k", "Top 10k", "Top 100k", "Top 1M", "Top 10M", "ALL"). Call list_ranks to see available options. Defaults to "ALL"'),
    },
    async ({ technology, date, geo, rank }, extra) => {
      const data = await queryCWVDistribution({ technology, date, geo: geo || 'ALL', rank: rank && rank !== 'ALL' ? rank : null });
      return formatToolResult(data, extra);
    }
  );

  server.tool(
    'list_ranks',
    'List available traffic rank segments for filtering Tech Report data (e.g. "Top 1k", "Top 10k", "Top 100k", "Top 1M", "Top 10M", "ALL").',
    agentIntentContext,
    async (_args, extra) => {
      const data = await queryRanks();
      return formatToolResult(data, extra);
    }
  );

  server.tool(
    'list_geos',
    'List available geographic regions for filtering Tech Report data (e.g. "ALL", "US", "GB", "IN").',
    agentIntentContext,
    async (_args, extra) => {
      const data = await queryGeos();
      return formatToolResult(data, extra);
    }
  );

  server.tool(
    'list_versions',
    'List technology versions tracked in HTTP Archive Tech Report.',
    {
      ...agentIntentContext,
      technology: z.string().optional().describe('Comma-separated technology names to filter versions'),
      version: z.string().optional().describe('Exact version string to look up'),
    },
    async ({ technology, version }, extra) => {
      const data = await queryVersions({ technology, version });
      return formatToolResult(data, extra);
    }
  );

  return server;
};

export const handleMcp = async (req, res) => {
  let sseTimeout;

  // Gracefully handle standard browser/bot GET requests to avoid 406 WARNING logs
  if (req.method === 'GET') {
    const acceptHeader = req.headers.accept || '';
    if (!acceptHeader.includes('text/event-stream')) {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('HTTP Archive MCP Server. Please use an MCP client to connect.');
      return;
    }

    // Cloud Run terminates connections forcefully at 3600s, generating
    // "Truncated response body" warnings and LB backend_timeouts.
    // Gracefully cycle the SSE connection after 55 minutes so the server
    // terminates cleanly with 200, allowing compliant MCP clients to reconnect.
    sseTimeout = setTimeout(() => {
      if (!res.writableEnded) {
        res.end();
      }
    }, 55 * 60 * 1000);
    if (sseTimeout.unref) {
      sseTimeout.unref();
    }
  }

  const analytics = createMcpAnalyticsSession(req, res);

  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // stateless — safe for Cloud Run
  });

  const server = createMcpServer(analytics);
  await server.connect(transport);

  res.on('close', () => {
    if (sseTimeout) {
      clearTimeout(sseTimeout);
    }
    transport.close();
    server.close();
  });

  // Prepare request metadata & attach response hooks so structured mcp.server.operation
  // logs are emitted inside transport.send() before Cloud Run closes the response stream.
  let preparedInfo = null;
  let usedLiveHooks = false;
  try {
    preparedInfo = analytics.prepareRequestMessages();
    ({ usedLiveHooks } = analytics.attachTransport(transport, preparedInfo));
  } catch (err) {
    logger.error('Failed to log MCP request', err);
  }

  await transport.handleRequest(req, res, req.body);

  if (!usedLiveHooks && preparedInfo) {
    try {
      analytics.emitFallbackIfUninstrumented(preparedInfo);
    } catch (err) {
      logger.error('Failed to log MCP request', err);
    }
  }
};
