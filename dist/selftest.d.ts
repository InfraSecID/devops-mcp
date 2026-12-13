export interface SelfTestCheck {
    name: string;
    passed: boolean;
    detail: string;
}
export interface SelfTestReport {
    ok: boolean;
    checks: SelfTestCheck[];
    summary: {
        total: number;
        passed: number;
        failed: number;
        tools: number;
    };
}
export declare function runSelfTest(): Promise<SelfTestReport>;
