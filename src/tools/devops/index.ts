import type { AnyToolDef } from '../../lib/tool.js';
import { k8sTools } from './k8s.js';
import { dockerTools } from './docker.js';
import { ciTools } from './ci.js';
import { deployTools } from './deploy.js';

export const devopsTools: AnyToolDef[] = [...k8sTools, ...dockerTools, ...ciTools, ...deployTools];
