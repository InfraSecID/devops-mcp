/**
 * devsecops.sbom.generate — generate a CycloneDX 1.5 SBOM from a repository
 * (package.json based) or an image (requires syft). Read-only.
 */
import { defineTool } from '../../lib/tool.js';
import { ok, fail } from '../../lib/result.js';
import { z } from 'zod';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { runCommand } from '../../lib/exec.js';
import { resolveInsideRoot } from '../../lib/guard.js';
import { scanStore } from '../../lib/store.js';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** Deterministic UUIDv5-style id derived from an FNV-1a hash chain. */
function deterministicUuid(input) {
    const seeds = [0x811c9dc5, 0x01000193, 0x9e3779b9, 0x85ebca6b];
    const hashes = [...seeds];
    for (let i = 0; i < input.length; i += 1) {
        const code = input.charCodeAt(i);
        for (let j = 0; j < hashes.length; j += 1) {
            hashes[j] = Math.imul(hashes[j] ^ (code + j), 0x01000193 + j * 0x10001);
        }
    }
    const hex = hashes.map((n) => (n >>> 0).toString(16).padStart(8, '0')).join('');
    const uuid = [
        hex.slice(0, 8),
        hex.slice(8, 12),
        `4${hex.slice(12, 15)}`,
        `a${hex.slice(15, 18)}`,
        hex.slice(20, 32),
    ].join('-');
    return UUID_PATTERN.test(uuid) ? uuid : '00000000-0000-4000-8000-000000000000';
}
export const sbomGenerate = defineTool({
    name: 'devsecops.sbom.generate',
    description: 'Generate a CycloneDX SBOM for a repository (package.json) or a container image (syft).',
    inputSchema: z.object({
        path: z.string().min(1).max(1024).default('.'),
        image: z.string().max(300).optional(),
        format: z.enum(['cyclonedx-json']).default('cyclonedx-json'),
        includeDev: z.boolean().default(false),
    }),
    handler: async (input, ctx) => {
        if (input.image) {
            // Image SBOMs require syft — degrade with a structured error.
            const result = await runCommand('syft', ['--output', 'cyclonedx-json', input.image]);
            if (result.code !== 0) {
                return fail('devsecops.sbom.generate', {
                    code: 'COMMAND_FAILED',
                    message: `syft exited with code ${result.code}`,
                    hint: 'install syft (https://github.com/anchore/syft)',
                    details: { stderr: result.stderr.slice(0, 500) },
                });
            }
            const parsed = JSON.parse(result.stdout);
            return ok('devsecops.sbom.generate', { format: input.format, source: input.image, sbom: parsed });
        }
        const target = resolveInsideRoot(ctx.config.REPO_ROOT, input.path);
        const pkgPath = path.join(target, 'package.json');
        let raw;
        try {
            raw = await fs.readFile(pkgPath, 'utf8');
        }
        catch {
            return fail('devsecops.sbom.generate', {
                code: 'NOT_FOUND',
                message: `package.json not found at ${path.relative(ctx.config.REPO_ROOT, pkgPath) || '.'}`,
                hint: 'point "path" at a Node.js project root',
            });
        }
        let pkg;
        try {
            pkg = JSON.parse(raw);
        }
        catch {
            return fail('devsecops.sbom.generate', {
                code: 'COMMAND_FAILED',
                message: 'package.json is not valid JSON',
            });
        }
        const deps = { ...(pkg.dependencies ?? {}) };
        if (input.includeDev)
            Object.assign(deps, pkg.devDependencies ?? {});
        Object.assign(deps, pkg.optionalDependencies ?? {});
        const components = Object.entries(deps).map(([name, range]) => ({
            type: 'library',
            'bom-ref': `pkg:npm/${name}@${range.replace(/^[\^~]/, '')}`,
            name,
            version: range.replace(/^[\^~>=<\s]+/, ''),
            purl: `pkg:npm/${name}@${range.replace(/^[\^~]/, '')}`,
            scope: pkg.devDependencies?.[name] ? 'optional' : 'required',
        }));
        const sbom = {
            bomFormat: 'CycloneDX',
            specVersion: '1.5',
            version: 1,
            serialNumber: `urn:uuid:${deterministicUuid(`${pkg.name ?? 'unknown'}@${pkg.version ?? '0'}:${components.length}`)}`,
            metadata: {
                timestamp: new Date().toISOString(),
                tools: [{ vendor: 'devops-mcp', name: 'devsecops.sbom.generate', version: '0.1.0' }],
                component: {
                    type: 'application',
                    name: pkg.name ?? path.basename(target),
                    version: pkg.version ?? '0.0.0',
                    ...(pkg.license ? { licenses: [{ license: { id: pkg.license } }] } : {}),
                },
            },
            components,
        };
        const record = scanStore.set('devsecops.sbom.generate', {
            summary: `SBOM with ${components.length} component(s)`,
            findings: 0,
            riskScore: 0,
            payload: { serialNumber: sbom.serialNumber, components: components.length },
        });
        return ok('devsecops.sbom.generate', {
            format: input.format,
            source: path.relative(ctx.config.REPO_ROOT, target) || '.',
            componentCount: components.length,
            serialNumber: sbom.serialNumber,
            sbom,
            storedAs: record.tool,
        });
    },
});
export const sbomTools = [sbomGenerate];
//# sourceMappingURL=sbom.js.map