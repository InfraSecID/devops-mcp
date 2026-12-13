/**
 * Minimal structured JSON logger.
 *
 * stdout is reserved for the MCP stdio transport, therefore every log line is
 * written to stderr. All payloads are redacted before being written.
 */
import { redact } from './redact.js';
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
let threshold = LEVELS.info;
export function setLogLevel(level) {
    threshold = LEVELS[level];
}
export function getLogLevel() {
    return Object.keys(LEVELS).find((k) => LEVELS[k] === threshold) ?? 'info';
}
function write(level, msg, fields) {
    if (LEVELS[level] < threshold)
        return;
    const line = {
        level,
        time: new Date().toISOString(),
        msg: redact(msg),
        ...(fields ? JSON.parse(redact(JSON.stringify(fields))) : {}),
    };
    process.stderr.write(`${JSON.stringify(line)}\n`);
}
export const logger = {
    debug: (msg, fields) => write('debug', msg, fields),
    info: (msg, fields) => write('info', msg, fields),
    warn: (msg, fields) => write('warn', msg, fields),
    error: (msg, fields) => write('error', msg, fields),
};
//# sourceMappingURL=logger.js.map