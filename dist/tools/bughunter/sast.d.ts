export interface StructuredFinding {
    rule: string;
    file: string;
    startLine: number;
    endLine: number;
    severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
    message: string;
    cwe: string[];
    owasp: string[];
    confidence: string;
    url?: string;
}
/** Parse a Semgrep JSON report (string or already-parsed object). */
export declare function parseSemgrepReport(raw: string): StructuredFinding[];
export declare const sastReport: import("../../lib/tool.js").AnyToolDef;
export declare const sastTools: import("../../lib/tool.js").AnyToolDef[];
