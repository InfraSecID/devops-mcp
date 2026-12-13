export interface SecretPattern {
    id: string;
    description: string;
    severity: 'critical' | 'high' | 'medium';
    regex: RegExp;
}
export declare const SECRET_PATTERNS: SecretPattern[];
/** Shannon entropy (bits/char) of a string — used to spot random-looking secrets. */
export declare function shannonEntropy(input: string): number;
/** High-entropy base64-ish blobs (>= 32 chars, entropy >= 4.0) are treated as secrets. */
export declare function looksLikeHighEntropySecret(value: string): boolean;
export interface SecretFinding {
    file: string;
    line: number;
    column: number;
    ruleId: string;
    description: string;
    severity: 'critical' | 'high' | 'medium';
    /** Redacted evidence — never the raw secret. */
    evidence: string;
    entropy?: number;
}
/** Scan a single line of text for secrets. */
export declare function scanLine(line: string, file: string, lineNo: number): SecretFinding[];
