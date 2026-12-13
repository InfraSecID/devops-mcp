/**
 * In-memory store for the latest scan results, exposed via the
 * `scan://latest/{tool}` MCP resource.
 */
export interface ScanRecord {
    tool: string;
    summary: string;
    findings: number;
    riskScore: number;
    payload: unknown;
    ts: string;
}
declare class ScanStore {
    private readonly records;
    set(tool: string, record: Omit<ScanRecord, 'tool' | 'ts'>): ScanRecord;
    get(tool: string): ScanRecord | undefined;
    list(): ScanRecord[];
    clear(): void;
}
export declare const scanStore: ScanStore;
export {};
