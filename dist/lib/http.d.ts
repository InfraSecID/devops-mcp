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
export declare function httpRequest(url: string, opts?: HttpOptions): Promise<HttpResponse>;
export declare function httpJson<T = unknown>(url: string, opts?: HttpOptions): Promise<T>;
