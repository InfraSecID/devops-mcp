/**
 * Kubernetes tools — all read operations are live, all mutating operations
 * default to dry-run and require `ALLOW_WRITE=true` + `confirm: true`.
 */
import { z } from 'zod';
import { defineTool } from '../../lib/tool.js';
import { ok, fail } from '../../lib/result.js';
import { runCommand, runCommandOk } from '../../lib/exec.js';
import { resolveWriteMode, resolveSafePath } from '../../lib/guard.js';
import { getConfig } from '../../config/env.js';
const namespaceSchema = z
    .string()
    .regex(/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/, 'invalid kubernetes namespace')
    .default('default');
/** Object names are strictly validated so no value can smuggle a CLI flag. */
const nameSchema = z
    .string()
    .regex(/^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/i, 'invalid resource name')
    .min(1)
    .max(253);
const labelSelectorSchema = z
    .string()
    .regex(/^[a-zA-Z0-9_.\-/]+=[a-zA-Z0-9_.\-/]+(,[a-zA-Z0-9_.\-/]+=[a-zA-Z0-9_.\-/]+)*$/, 'invalid label selector, expected key=value[,key=value]');
function age(createdAt) {
    if (!createdAt)
        return undefined;
    const ms = Date.now() - new Date(createdAt).getTime();
    if (!Number.isFinite(ms))
        return undefined;
    const minutes = Math.floor(ms / 60_000);
    if (minutes < 60)
        return `${minutes}m`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24)
        return `${hours}h`;
    return `${Math.floor(hours / 24)}d`;
}
export const k8sGetPods = defineTool({
    name: 'devops.k8s.get_pods',
    description: 'List pods in a Kubernetes namespace with optional label selector.',
    inputSchema: z.object({
        namespace: namespaceSchema,
        labelSelector: labelSelectorSchema.optional(),
        allNamespaces: z.boolean().default(false),
    }),
    handler: async (input) => {
        const args = ['get', 'pods', '-o', 'json'];
        if (input.allNamespaces)
            args.push('--all-namespaces');
        else
            args.push('-n', input.namespace);
        if (input.labelSelector)
            args.push('-l', input.labelSelector);
        const result = await runCommandOk('kubectl', args);
        let payload;
        try {
            payload = JSON.parse(result.stdout);
        }
        catch {
            return fail('devops.k8s.get_pods', {
                code: 'COMMAND_FAILED',
                message: 'kubectl returned a non-JSON payload',
                hint: 'check kubeconfig and cluster connectivity',
                details: { stdout: result.stdout.slice(0, 500) },
            }, { durationMs: result.durationMs });
        }
        const pods = (payload.items ?? []).map((raw) => {
            const item = raw;
            const containerStatuses = item.status?.containerStatuses ?? [];
            return {
                name: item.metadata?.name ?? 'unknown',
                phase: item.status?.phase ?? 'Unknown',
                ready: `${containerStatuses.filter((c) => c.ready).length}/${containerStatuses.length || 1}`,
                restarts: containerStatuses.reduce((sum, c) => sum + (c.restartCount ?? 0), 0),
                ...(item.spec?.nodeName ? { node: item.spec.nodeName } : {}),
                ...(item.metadata?.creationTimestamp ? { age: age(item.metadata.creationTimestamp) ?? '' } : {}),
                ...(item.metadata?.labels ? { labels: item.metadata.labels } : {}),
            };
        });
        return ok('devops.k8s.get_pods', { namespace: input.allNamespaces ? '*' : input.namespace, count: pods.length, pods }, { durationMs: result.durationMs });
    },
});
export const k8sDescribe = defineTool({
    name: 'devops.k8s.describe',
    description: 'Describe a Kubernetes resource (pod, deployment or service).',
    inputSchema: z.object({
        resource: z.enum(['pod', 'deployment', 'service', 'statefulset', 'daemonset', 'job']).default('pod'),
        name: nameSchema,
        namespace: namespaceSchema,
    }),
    handler: async (input) => {
        const result = await runCommandOk('kubectl', [
            'describe',
            input.resource,
            input.name,
            '-n',
            input.namespace,
        ]);
        return ok('devops.k8s.describe', { resource: input.resource, name: input.name, namespace: input.namespace, output: result.stdout }, { durationMs: result.durationMs });
    },
});
export const k8sLogs = defineTool({
    name: 'devops.k8s.logs',
    description: 'Fetch logs for a Kubernetes pod (supports tail, since and lines).',
    inputSchema: z.object({
        pod: nameSchema,
        namespace: namespaceSchema,
        container: nameSchema.optional(),
        tail: z.number().int().min(1).max(10_000).optional(),
        lines: z.number().int().min(1).max(10_000).optional(),
        since: z
            .string()
            .regex(/^\d+[smh]$/, 'since must look like 30s, 15m or 24h')
            .optional(),
        previous: z.boolean().default(false),
    }),
    handler: async (input) => {
        const args = ['logs', input.pod, '-n', input.namespace];
        if (input.container)
            args.push('-c', input.container);
        const tail = input.tail ?? input.lines;
        if (tail !== undefined)
            args.push(`--tail=${tail}`);
        if (input.since)
            args.push(`--since=${input.since}`);
        if (input.previous)
            args.push('--previous');
        const result = await runCommandOk('kubectl', args);
        return ok('devops.k8s.logs', {
            pod: input.pod,
            namespace: input.namespace,
            truncated: tail !== undefined,
            bytes: result.stdout.length,
            lines: result.stdout.split('\n').length,
            output: result.stdout,
        }, { durationMs: result.durationMs });
    },
});
export const k8sApply = defineTool({
    name: 'devops.k8s.apply',
    description: 'Apply a Kubernetes manifest. Defaults to dry-run: pass dryRun:false + confirm:true (and ALLOW_WRITE=true) for a real apply.',
    inputSchema: z.object({
        manifest: z.string().min(1).max(200_000).optional(),
        manifestPath: z.string().min(1).max(512).optional(),
        namespace: namespaceSchema.optional(),
        dryRun: z.boolean().default(true),
        confirm: z.boolean().default(false),
    }),
    handler: async (input) => {
        if (!input.manifest && !input.manifestPath) {
            return fail('devops.k8s.apply', {
                code: 'VALIDATION_ERROR',
                message: 'either "manifest" or "manifestPath" must be provided',
                hint: 'inline the YAML document or point manifestPath inside the repository root',
            });
        }
        const mode = resolveWriteMode(input, getConfig().ALLOW_WRITE);
        const config = getConfig();
        if (input.manifestPath && input.manifestPath.includes('\0')) {
            return fail('devops.k8s.apply', { code: 'FORBIDDEN', message: 'NUL byte in manifestPath' });
        }
        const args = ['apply'];
        if (input.namespace)
            args.push('-n', input.namespace);
        if (mode.mode === 'dry-run') {
            // Never executes anything: reports the exact command that would run.
            let safePath;
            if (input.manifestPath) {
                try {
                    safePath = resolveSafePath(config.REPO_ROOT, input.manifestPath);
                }
                catch (err) {
                    return fail('devops.k8s.apply', {
                        code: 'FORBIDDEN',
                        message: err instanceof Error ? err.message : 'invalid manifestPath',
                    });
                }
            }
            return ok('devops.k8s.apply', {
                dryRun: true,
                reason: mode.reason,
                plannedCommand: safePath ? [...args, '-f', safePath] : [...args, '-f', '-'],
                source: safePath ? 'file' : 'stdin',
                bytes: input.manifest?.length ?? 0,
            }, { durationMs: 0, dryRun: true });
        }
        // Real execution path (only reachable with dryRun:false + confirm:true + ALLOW_WRITE=true).
        let execResult;
        if (input.manifestPath) {
            let target;
            try {
                target = resolveSafePath(config.REPO_ROOT, input.manifestPath);
            }
            catch (err) {
                return fail('devops.k8s.apply', {
                    code: 'FORBIDDEN',
                    message: err instanceof Error ? err.message : 'invalid manifestPath',
                });
            }
            execResult = await runCommand('kubectl', [...args, '-f', target]);
        }
        else {
            execResult = await runCommand('kubectl', [...args, '-f', '-'], { input: input.manifest });
        }
        if (execResult.code !== 0) {
            return fail('devops.k8s.apply', {
                code: 'COMMAND_FAILED',
                message: `kubectl apply exited with code ${execResult.code}`,
                hint: 'validate the manifest with "kubectl apply --dry-run=client" first',
                details: { stderr: execResult.stderr.slice(0, 2000) },
            }, { durationMs: execResult.durationMs });
        }
        return ok('devops.k8s.apply', { dryRun: false, output: execResult.stdout, applied: true }, { durationMs: execResult.durationMs });
    },
});
export const k8sRolloutStatus = defineTool({
    name: 'devops.k8s.rollout_status',
    description: 'Check the rollout status of a Kubernetes deployment.',
    inputSchema: z.object({
        name: nameSchema,
        namespace: namespaceSchema,
        resource: z.enum(['deployment', 'statefulset', 'daemonset']).default('deployment'),
        timeout: z
            .string()
            .regex(/^\d+[smh]$/, 'timeout must look like 30s, 5m or 1h')
            .default('30s'),
    }),
    handler: async (input) => {
        const target = `${input.resource}/${input.name}`;
        const result = await runCommand('kubectl', [
            'rollout',
            'status',
            target,
            '-n',
            input.namespace,
            `--timeout=${input.timeout}`,
        ]);
        const output = result.stdout.trim();
        const complete = result.code === 0 && /successfully rolled out|rollout (is )?complete/i.test(output);
        if (result.code !== 0 && !output) {
            return fail('devops.k8s.rollout_status', {
                code: 'COMMAND_FAILED',
                message: `rollout status for ${target} failed (exit ${result.code})`,
                hint: 'check pod events with devops.k8s.describe',
                details: { stderr: result.stderr.slice(0, 1000) },
            }, { durationMs: result.durationMs });
        }
        return ok('devops.k8s.rollout_status', {
            target,
            namespace: input.namespace,
            complete,
            progressing: !complete,
            output,
        }, { durationMs: result.durationMs });
    },
});
export const k8sTools = [k8sGetPods, k8sDescribe, k8sLogs, k8sApply, k8sRolloutStatus];
//# sourceMappingURL=k8s.js.map