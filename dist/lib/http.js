/**
 * HTTP client with timeout + structured errors.
 * Uses global fetch (Node 20+) so tests can intercept it with msw.
 */
import { AppError } from './result.js';
import { redact } from './redact.js';
import { getConfig } from '../config/env.js';
export async function httpRequest(url, opts = {}) {
    const timeoutMs = opts.timeoutMs ?? getConfig().HTTP_TIMEOUT_MS;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetch(url, {
            method: opts.method ?? 'GET',
            headers: opts.headers,
            body: opts.body,
            signal: controller.signal,
            redirect: 'follow',
        });
        const text = await response.text();
        const headers = {};
        response.headers.forEach((value, key) => {
            headers[key] = value;
        });
        const result = {
            status: response.status,
            ok: response.ok,
            headers,
            body: text,
        };
        if (opts.throwOnStatus !== false && !response.ok) {
            throw new AppError('COMMAND_FAILED', `HTTP ${response.status} from ${url}`, {
                hint: 'check credentials / rate limits of the target API',
                details: { status: response.status, body: redact(text).slice(0, 2000) },
            });
        }
        return result;
    }
    catch (err) {
        if (err instanceof AppError)
            throw err;
        if (err.name === 'AbortError') {
            throw new AppError('TIMEOUT', `request to ${url} timed out after ${timeoutMs}ms`, {
                hint: 'increase HTTP_TIMEOUT_MS or check network connectivity',
            });
        }
        const message = err instanceof Error ? err.message : String(err);
        throw new AppError('COMMAND_FAILED', `request to ${url} failed: ${message}`, {
            hint: 'verify the URL, DNS resolution and TLS configuration',
        });
    }
    finally {
        clearTimeout(timer);
    }
}
export async function httpJson(url, opts = {}) {
    const response = await httpRequest(url, opts);
    try {
        return JSON.parse(response.body);
    }
    catch {
        throw new AppError('COMMAND_FAILED', `response from ${url} is not valid JSON`, {
            hint: 'the endpoint may have returned an error page',
            details: { body: redact(response.body).slice(0, 1000) },
        });
    }
}
//# sourceMappingURL=http.js.map