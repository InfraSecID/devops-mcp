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

class ScanStore {
  private readonly records = new Map<string, ScanRecord>();

  set(tool: string, record: Omit<ScanRecord, 'tool' | 'ts'>): ScanRecord {
    const stored: ScanRecord = { tool, ...record, ts: new Date().toISOString() };
    this.records.set(tool, stored);
    return stored;
  }

  get(tool: string): ScanRecord | undefined {
    return this.records.get(tool);
  }

  list(): ScanRecord[] {
    return [...this.records.values()].sort((a, b) => a.ts.localeCompare(b.ts));
  }

  clear(): void {
    this.records.clear();
  }
}

export const scanStore = new ScanStore();
