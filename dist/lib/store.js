/**
 * In-memory store for the latest scan results, exposed via the
 * `scan://latest/{tool}` MCP resource.
 */
class ScanStore {
    records = new Map();
    set(tool, record) {
        const stored = { tool, ...record, ts: new Date().toISOString() };
        this.records.set(tool, stored);
        return stored;
    }
    get(tool) {
        return this.records.get(tool);
    }
    list() {
        return [...this.records.values()].sort((a, b) => a.ts.localeCompare(b.ts));
    }
    clear() {
        this.records.clear();
    }
}
export const scanStore = new ScanStore();
//# sourceMappingURL=store.js.map