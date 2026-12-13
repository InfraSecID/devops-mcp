export interface DependencyFinding {
    package: string;
    severity: 'critical' | 'high' | 'moderate' | 'medium' | 'low' | 'info';
    title: string;
    url?: string;
    cwe?: string;
    installedVersion?: string;
    patchedIn?: string;
}
export declare const scanDependencies: import("../../lib/tool.js").AnyToolDef;
export declare const dependencyTools: import("../../lib/tool.js").AnyToolDef[];
