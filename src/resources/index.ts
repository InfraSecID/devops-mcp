/**
 * MCP Resources.
 *
 *  - repo://{path}         read-only files from the configured repository root
 *  - config://env          non-secret environment configuration (whitelist)
 *  - scan://latest/{tool}  latest stored scan result per tool
 */
import { ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { getConfig, ENV_WHITELIST } from '../config/env.js';
import { resolveSafePath } from '../lib/guard.js';
import { scanStore } from '../lib/store.js';
import { redact } from '../lib/redact.js';

const MAX_RESOURCE_BYTES = 1_048_576;

function textContent(uri: string, text: string, mimeType: string) {
  return { contents: [{ uri, mimeType, text }] };
}

function guessMimeType(file: string): string {
  const ext = path.extname(file).toLowerCase();
  const map: Record<string, string> = {
    '.ts': 'text/plain',
    '.js': 'text/javascript',
    '.mjs': 'text/javascript',
    '.json': 'application/json',
    '.md': 'text/markdown',
    '.yml': 'text/yaml',
    '.yaml': 'text/yaml',
    '.toml': 'text/plain',
    '.txt': 'text/plain',
    '.sh': 'text/x-shellscript',
    '.tf': 'text/plain',
  };
  return map[ext] ?? 'text/plain';
}

export function registerResources(server: McpServer): void {
  // 1. Repository files -----------------------------------------------------
  // `{+path}` (RFC 6570 reserved expansion) is required so that multi-segment
  // paths such as `repo://src/lib/util.ts` match the template.
  const repoTemplate = new ResourceTemplate('repo://{+path}', { list: undefined });
  server.registerResource(
    'repo-file',
    repoTemplate,
    {
      title: 'Repository file',
      description: 'Read a file inside the configured repository root (path traversal is blocked).',
      mimeType: 'text/plain',
    },
    async (uri, variables) => {
      const config = getConfig();
      const rawPath = String(variables.path ?? '');
      if (!rawPath) {
        throw new Error('repo:// resource requires a path, e.g. repo://src/index.ts');
      }
      // resolveSafePath rejects `..`, absolute escapes and NUL bytes.
      const target = resolveSafePath(config.REPO_ROOT, decodeURIComponent(rawPath));

      let stat;
      try {
        stat = await fs.stat(target);
      } catch {
        throw new Error(`file not found: ${rawPath}`);
      }
      if (stat.isDirectory()) {
        throw new Error(`path is a directory: ${rawPath} (list files explicitly)`);
      }
      if (stat.size > MAX_RESOURCE_BYTES) {
        throw new Error(`file too large (${stat.size} bytes > ${MAX_RESOURCE_BYTES})`);
      }

      const text = redact(await fs.readFile(target, 'utf8'));
      return textContent(uri.toString(), text, guessMimeType(target));
    },
  );

  // 2. Non-secret environment ---------------------------------------------
  server.registerResource(
    'config-env',
    'config://env',
    {
      title: 'Server configuration',
      description: 'Whitelisted (non-secret) environment variables used by devops-mcp.',
      mimeType: 'application/json',
    },
    async (uri) => {
      const env = process.env;
      const visible: Record<string, string> = {};
      for (const key of ENV_WHITELIST) {
        const value = env[key];
        if (value !== undefined && value !== '') visible[key] = value;
      }
      const config = getConfig();
      return textContent(
        uri.toString(),
        JSON.stringify(
          {
            config: visible,
            derived: {
              REPO_ROOT: config.REPO_ROOT,
              TARGET_ALLOWLIST: config.TARGET_ALLOWLIST,
              ALLOW_WRITE: config.ALLOW_WRITE,
              CI_PROVIDER: config.CI_PROVIDER,
            },
            note: 'secret-bearing keys (GITHUB_TOKEN, DEPLOY_APPROVAL_TOKEN, ...) are never exposed',
          },
          null,
          2,
        ),
        'application/json',
      );
    },
  );

  // 3. Latest scan results --------------------------------------------------
  const scanTemplate = new ResourceTemplate('scan://latest/{tool}', {
    list: async () => ({
      resources: scanStore.list().map((record) => ({
        uri: `scan://latest/${record.tool}`,
        name: `Latest ${record.tool} result`,
        mimeType: 'application/json',
        description: record.summary,
      })),
    }),
  });

  server.registerResource(
    'latest-scan',
    scanTemplate,
    {
      title: 'Latest scan result',
      description: 'Most recent result produced by a scanning tool.',
      mimeType: 'application/json',
    },
    async (uri, variables) => {
      const tool = String(variables.tool ?? '');
      const record = scanStore.get(tool);
      if (!record) {
        throw new Error(`no scan stored for "${tool}" — run the tool first`);
      }
      return textContent(uri.toString(), JSON.stringify(record, null, 2), 'application/json');
    },
  );
}
