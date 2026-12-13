import { staticTools } from './static.js';
import { sastTools } from './sast.js';
import { depsTools } from './deps.js';
import { fuzzTools } from './fuzz.js';
import { reproTools } from './repro.js';
import { triageTools } from './triage.js';
export const bughunterTools = [
    ...staticTools,
    ...sastTools,
    ...depsTools,
    ...fuzzTools,
    ...reproTools,
    ...triageTools,
];
//# sourceMappingURL=index.js.map