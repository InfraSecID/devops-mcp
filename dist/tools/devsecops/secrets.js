/**
 * devsecops.scan.secrets — walk a repository folder and detect leaked
 * credentials using pattern matching + Shannon entropy. Read-only.
 */
import { defineTool } from '../../lib/tool.js';
import { ok, fail } from '../../lib/result.js';
import { z } from 'zod';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { scanLine } from '../../lib/secrets.js';
import { resolveInsideRoot } from '../../lib/guard.js';
import { scanStore } from '../../lib/store.js';
const DEFAULT_EXCLUDES = [
    'node_modules',
    '.git',
    'dist',
    'build',
    'coverage',
    'vendor',
    '.venv',
    'venv',
    '__pycache__',
    '.next',
    'target',
];
const DEFAULT_MAX_FILE_BYTES = 1_048_576;
const MAX_FILES = 5_000;
function isProbablyBinary(buffer) {
    const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
    return sample.includes(0);
}
async function walk(dir, excludes, budget, out) {
    if (budget.files <= 0)
        return;
    let entries;
    try {
        entries = await fs.readdir(dir, { withFileTypes: true });
    }
    catch {
        return;
    }
    for (const entry of entries) {
        if (budget.files <= 0)
            return;
        if (excludes.includes(entry.name))
            continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            await walk(full, excludes, budget, out);
        }
        else if (entry.isFile()) {
            budget.files -= 1;
            out.push(full);
        }
    }
}
export const scanSecrets = defineTool({
    name: 'devsecops.scan.secrets',
    description: 'Scan a repository folder for leaked secrets (regex patterns + entropy). Read-only.',
    inputSchema: z.object({
        path: z.string().min(1).max(1024).default('.'),
        exclude: z.array(z.string().max(128)).max(50).optional(),
        maxFindings: z.number().int().min(1).max(1000).default(200),
        maxFileBytes: z.number().int().min(1024).max(DEFAULT_MAX_FILE_BYTES).default(DEFAULT_MAX_FILE_BYTES),
    }),
    handler: async (input, ctx) => {
        const root = ctx.config.REPO_ROOT;
        let target;
        try {
            target = resolveInsideRoot(root, input.path);
        }
        catch (err) {
            return fail('devsecops.scan.secrets', {
                code: 'FORBIDDEN',
                message: err instanceof Error ? err.message : 'invalid scan path',
                hint: `scan paths must stay inside ${root}`,
            });
        }
        const stat = await fs.stat(target).catch(() => null);
        if (!stat) {
            return fail('devsecops.scan.secrets', {
                code: 'NOT_FOUND',
                message: `path not found: ${input.path}`,
                hint: 'pass a directory that exists relative to REPO_ROOT',
            });
        }
        const excludes = [...DEFAULT_EXCLUDES, ...(input.exclude ?? [])];
        const files = [];
        if (stat.isDirectory()) {
            await walk(target, excludes, { files: MAX_FILES }, files);
        }
        else {
            files.push(target);
        }
        const findings = [];
        let scannedFiles = 0;
        let skippedFiles = 0;
        for (const file of files) {
            if (findings.length >= input.maxFindings)
                break;
            try {
                const statFile = await fs.stat(file);
                if (statFile.size > input.maxFileBytes) {
                    skippedFiles += 1;
                    continue;
                }
                const buffer = await fs.readFile(file);
                if (isProbablyBinary(buffer)) {
                    skippedFiles += 1;
                    continue;
                }
                scannedFiles += 1;
                const lines = buffer.toString('utf8').split('\n');
                const relative = path.relative(root, file);
                for (let i = 0; i < lines.length && findings.length < input.maxFindings; i += 1) {
                    const lineFindings = scanLine(lines[i], relative, i + 1);
                    findings.push(...lineFindings);
                }
            }
            catch {
                skippedFiles += 1;
            }
        }
        const bySeverity = {
            critical: findings.filter((f) => f.severity === 'critical').length,
            high: findings.filter((f) => f.severity === 'high').length,
            medium: findings.filter((f) => f.severity === 'medium').length,
        };
        const record = scanStore.set('devsecops.scan.secrets', {
            summary: `${findings.length} secret finding(s)`,
            findings: findings.length,
            riskScore: Math.min(100, bySeverity.critical * 40 + bySeverity.high * 20 + bySeverity.medium * 5),
            payload: { findings, bySeverity },
        });
        return ok('devsecops.scan.secrets', {
            root,
            scannedFiles,
            skippedFiles,
            truncated: findings.length >= input.maxFindings,
            findings,
            bySeverity,
            storedAs: record.tool,
        });
    },
});
export const secretsTools = [scanSecrets];
//# sourceMappingURL=secrets.js.map