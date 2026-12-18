#!/usr/bin/env node
// Salvage MCP server (stdio). Starts the localhost dashboard alongside.
// stdout is MCP only; logs go to stderr (ids, counts, timings, codes).

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { createApp } from './app/state.js';
import { registerTools } from './tools/index.js';
import { startDashboard } from '../dashboard/server.js';
import { log } from './log.js';
import { pickCrm } from './crm/connectors.js';

const VERSION = '0.1.5';

// Every file Salvage makes is for this user only (Spec: Security, data folder 0700, files 0600).
if (process.platform !== 'win32') process.umask(0o077);

/** Claude Desktop passes "${user_config.x}" untouched when a field is blank: treat that as unset. */
const env = (/** @type {string} */ k) => {
  const v = process.env[k]?.trim();
  return v && !v.startsWith('${') ? v : null;
};

const dataDir = env('SALVAGE_DATA_DIR');
// One CRM per install: the first with a key set (Pipedrive, HubSpot, Attio, Close).
const crm = pickCrm(env);
if (crm.also.length) log('crm.extra_keys_ignored', { using: crm.kind, ignored: crm.also.join(',') });
const app = await createApp({
  dataDir: dataDir === ':memory:' ? null : dataDir,
  crm,
  appVersion: VERSION,
  // v2 write-back stays off in M1. On only when this is set (sandbox testing).
  writes: env('SALVAGE_V2_WRITES') === '1',
  // Fractional leaders: the folder that holds one data folder per client, for the clients overview.
  clientsDir: env('SALVAGE_CLIENTS_DIR'),
});
log('app.start', { engine: app.real.engine, token: app.hasToken, crm: app.crmKind });

/** @returns {{ salvage: string, engine: string, node: string, platform: string, arch: string, versions: Record<string, string>, dashboard_url: string }} */
const status = () => ({
  salvage: VERSION,
  engine: app.real.engine,
  node: process.versions.node,
  platform: process.platform,
  arch: process.arch,
  versions: /** @type {Record<string, string>} */ ({ ...process.versions }),
  dashboard_url: dashboard.link(),
});

const dashboard = await startDashboard({ app });

const server = new McpServer({ name: 'salvage', version: VERSION });

server.registerTool(
  'ping',
  {
    title: 'Ping Salvage',
    description: 'Check Salvage is running. Returns the Node version, the database engine in use and a dashboard link.',
    inputSchema: z.object({}).strict(),
    outputSchema: {
      salvage: z.string(),
      engine: z.string(),
      node: z.string(),
      platform: z.string(),
      arch: z.string(),
      versions: z.record(z.string(), z.string()),
      dashboard_url: z.string(),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async () => {
    const s = status();
    log('tool.ping', { engine: s.engine });
    return {
      content: [{ type: 'text', text: `Salvage ${s.salvage} is running. engine: ${s.engine}. Node ${s.node} on ${s.platform}. Dashboard: ${s.dashboard_url}` }],
      structuredContent: s,
    };
  },
);

registerTools(server, app, dashboard);

await server.connect(new StdioServerTransport());
log('mcp.ready');

const shutdown = async () => {
  await dashboard.close();
  await app.close();
  process.exit(0);
};
process.stdin.on('close', shutdown);
process.on('SIGTERM', shutdown);
