/**
 * HTTP client with timeout + structured errors.
 * Uses global fetch (Node 20+) so tests can intercept it with msw.
 */
import { AppError } from './result.js';
import { redact } from './redact.js';
import { getConfig } from '../config/env.js';

export interface HttpResponse {
  status: number;
  ok: boolean;
  headers: Record<string, string>;
  body: string;
}

export interface HttpOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  /** When false, non-2xx responses are returned instead of throwing. */
  throwOnStatus?: boolean;
}

export async function httpRequest(url: string, opts: HttpOptions = {}): Promise<HttpResponse> {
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
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headers[key] = value;
    });
    const result: HttpResponse = {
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
  } catch (err) {
    if (err instanceof AppError) throw err;
    if ((err as Error).name === 'AbortError') {
      throw new AppError('TIMEOUT', `request to ${url} timed out after ${timeoutMs}ms`, {
        hint: 'increase HTTP_TIMEOUT_MS or check network connectivity',
      });
    }
    const message = err instanceof Error ? err.message : String(err);
    throw new AppError('COMMAND_FAILED', `request to ${url} failed: ${message}`, {
      hint: 'verify the URL, DNS resolution and TLS configuration',
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function httpJson<T = unknown>(url: string, opts: HttpOptions = {}): Promise<T> {
  const response = await httpRequest(url, opts);
  try {
    return JSON.parse(response.body) as T;
  } catch {
    throw new AppError('COMMAND_FAILED', `response from ${url} is not valid JSON`, {
      hint: 'the endpoint may have returned an error page',
      details: { body: redact(response.body).slice(0, 1000) },
    });
  }
}
