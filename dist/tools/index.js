import { executeTool } from '../lib/tool.js';
import { devopsTools } from './devops/index.js';
import { devsecopsTools } from './devsecops/index.js';
import { bughunterTools } from './bughunter/index.js';
export const allTools = [...devopsTools, ...devsecopsTools, ...bughunterTools];
const byName = new Map(allTools.map((tool) => [tool.name, tool]));
/** Number of tools that must exist — asserted by the self-test. */
export const EXPECTED_TOOL_COUNT = 22;
export function getTool(name) {
    return byName.get(name);
}
export function toolNames() {
    return allTools.map((tool) => tool.name);
}
/** Duplicate tool names are a registration bug — fail fast at boot. */
export function assertRegistryIntegrity() {
    const seen = new Set();
    for (const tool of allTools) {
        if (seen.has(tool.name))
            throw new Error(`duplicate tool name registered: ${tool.name}`);
        seen.add(tool.name);
        if (!tool.description || tool.description.length < 10) {
            throw new Error(`tool ${tool.name} has an empty/too-short description`);
        }
        if (typeof tool.inputSchema?.safeParse !== 'function') {
            throw new Error(`tool ${tool.name} has an invalid input schema`);
        }
    }
    if (allTools.length !== EXPECTED_TOOL_COUNT) {
        throw new Error(`expected ${EXPECTED_TOOL_COUNT} tools, registry has ${allTools.length}`);
    }
}
/** Convenience used by tests: execute a tool by name with raw input. */
export async function callTool(name, input) {
    const tool = getTool(name);
    if (!tool)
        throw new Error(`unknown tool: ${name}`);
    return executeTool(tool, input);
}
export { devopsTools, devsecopsTools, bughunterTools };
//# sourceMappingURL=index.js.map