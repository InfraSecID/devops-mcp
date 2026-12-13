/**
 * Secret redaction helpers.
 *
 * Anything that reaches logs or tool output must pass through here so that
 * AWS keys, JWTs, private keys, tokens and passwords are never printed in
 * clear text. Values are masked keeping only the last 4 characters.
 */
declare function mask(value: string): string;
/**
 * Redact secrets inside arbitrary text.
 * Only the last 4 characters of a matched secret are preserved.
 */
export declare function redact(text: string): string;
/** Deep-redact every string found inside a JSON-serialisable structure. */
export declare function redactDeep<T>(value: T): T;
export { mask as maskSecret };
