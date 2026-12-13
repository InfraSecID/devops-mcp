/**
 * Secret redaction helpers.
 *
 * Anything that reaches logs or tool output must pass through here so that
 * AWS keys, JWTs, private keys, tokens and passwords are never printed in
 * clear text. Values are masked keeping only the last 4 characters.
 */
const KEEP_TAIL = 4;
function mask(value) {
    if (value.length <= KEEP_TAIL)
        return '*'.repeat(Math.max(value.length, 4));
    return `${'*'.repeat(Math.min(value.length - KEEP_TAIL, 12))}${value.slice(-KEEP_TAIL)}`;
}
/** Patterns that must never appear verbatim in output. */
const SECRET_PATTERNS = [
    // AWS access key id
    /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    // AWS secret access key (40 base64-ish chars following the id key)
    /(?:aws_secret_access_key|aws_secret_key|secret_access_key)\s*[:=]\s*["']?([A-Za-z0-9/+=]{30,})["']?/gi,
    // GitHub tokens
    /\b(?:gh[pousr]|github_pat)_[A-Za-z0-9_]{20,}\b/g,
    // Slack tokens
    /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
    // JWT
    /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    // PEM private key blocks
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
    // Generic `key = "value"` assignments for secret-ish names
    /((?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|authorization)\s*[:=]\s*["']?)([^\s"',;]{6,})/gi,
    // Bearer tokens
    /\b(Bearer\s+)([A-Za-z0-9._~+/=-]{12,})/g,
];
/**
 * Redact secrets inside arbitrary text.
 * Only the last 4 characters of a matched secret are preserved.
 */
export function redact(text) {
    let out = text;
    for (const pattern of SECRET_PATTERNS) {
        out = out.replace(pattern, (match, ...rest) => {
            // Callback args are [...captureGroups, offset, inputString] (no named
            // groups are used here), so the last two entries are not captures.
            const captures = rest.slice(0, -2).filter((group) => typeof group === 'string');
            if (captures.length > 0) {
                // Pattern with a leading group (e.g. `key: ` prefix) — mask only the value.
                const secret = captures[captures.length - 1];
                return match.replace(secret, mask(secret));
            }
            return mask(match);
        });
    }
    return out;
}
/** Deep-redact every string found inside a JSON-serialisable structure. */
export function redactDeep(value) {
    if (typeof value === 'string')
        return redact(value);
    if (Array.isArray(value))
        return value.map((item) => redactDeep(item));
    if (value !== null && typeof value === 'object') {
        const out = {};
        for (const [key, item] of Object.entries(value)) {
            out[key] = redactDeep(item);
        }
        return out;
    }
    return value;
}
export { mask as maskSecret };
//# sourceMappingURL=redact.js.map