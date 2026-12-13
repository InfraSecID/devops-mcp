import { secretsTools } from './secrets.js';
import { dependencyTools } from './dependencies.js';
import { containerTools } from './container.js';
import { iacTools } from './iac.js';
import { sbomTools } from './sbom.js';
import { policyTools } from './policy.js';
import { reportTools } from './report.js';
export const devsecopsTools = [
    ...secretsTools,
    ...dependencyTools,
    ...containerTools,
    ...iacTools,
    ...sbomTools,
    ...policyTools,
    ...reportTools,
];
//# sourceMappingURL=index.js.map