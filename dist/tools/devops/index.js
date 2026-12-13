import { k8sTools } from './k8s.js';
import { dockerTools } from './docker.js';
import { ciTools } from './ci.js';
import { deployTools } from './deploy.js';
export const devopsTools = [...k8sTools, ...dockerTools, ...ciTools, ...deployTools];
//# sourceMappingURL=index.js.map