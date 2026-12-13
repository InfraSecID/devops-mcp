import { z } from 'zod';
declare const findingSchema: z.ZodObject<{
    id: z.ZodOptional<z.ZodString>;
    title: z.ZodString;
    rule: z.ZodOptional<z.ZodString>;
    file: z.ZodOptional<z.ZodString>;
    severity: z.ZodOptional<z.ZodEnum<{
        info: "info";
        critical: "critical";
        high: "high";
        medium: "medium";
        low: "low";
    }>>;
    confidence: z.ZodOptional<z.ZodString>;
    evidence: z.ZodOptional<z.ZodString>;
    endpoint: z.ZodOptional<z.ZodString>;
}, z.core.$strip>;
export type Verdict = 'true-positive' | 'false-positive' | 'needs-review';
export interface TriageResult {
    id: string;
    title: string;
    verdict: Verdict;
    confidence: number;
    score: number;
    reasons: string[];
}
/** Pure triage heuristic — exported for unit testing. */
export declare function triageFinding(finding: z.infer<typeof findingSchema>, index: number): TriageResult;
export declare const bughunterTriage: import("../../lib/tool.js").AnyToolDef;
export declare const triageTools: import("../../lib/tool.js").AnyToolDef[];
export {};
