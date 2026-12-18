/**
 * Pure, dependency-free NDJSON parser for `agy --output-format stream-json`.
 *
 * @module dsh-agy-subagent/events
 */
/** Maximum accumulated partial text retained for output fallback (1 MiB). */
const MAX_PARTIAL_TEXT_CHARS = 1_048_576;
function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
/** Token counters retained from a child-authored usage object. */
const USAGE_KEYS = ['input_tokens', 'output_tokens', 'thinking_tokens', 'cache_read_tokens', 'total_tokens'];
/** Keep only numeric, finite token counters from untrusted child output. */
function sanitizeUsage(value) {
    if (!isPlainObject(value))
        return null;
    const clean = {};
    for (const key of USAGE_KEYS) {
        const entry = value[key];
        if (typeof entry === 'number' && Number.isFinite(entry) && entry >= 0)
            clean[key] = entry;
    }
    return Object.keys(clean).length > 0 ? clean : null;
}
function nonEmptyString(value) {
    return typeof value === 'string' && value.length > 0 ? value : null;
}
/**
 * Parse one NDJSON line emitted by `agy --output-format stream-json`.
 * Never throws; returns `null` for blank, malformed, or non-object lines.
 * @param {string} line
 * @returns {Record<string, unknown> | null}
 */
export function parseAgyLine(line) {
    if (typeof line !== 'string')
        return null;
    const trimmed = line.trim();
    if (trimmed.length === 0)
        return null;
    try {
        const parsed = JSON.parse(trimmed);
        return isPlainObject(parsed) ? parsed : null;
    }
    catch {
        return null;
    }
}
/**
 * Create a stateful collector over `agy --output-format stream-json` NDJSON lines.
 */
export function createAgyStreamCollector() {
    /** @type {'success' | 'failure' | 'none'} */
    let kind = 'none';
    let hasResult = false;
    /** @type {string | undefined} */
    let resultResponse;
    let accumulatedDelta = '';
    /** @type {Record<string, unknown> | null} */
    let usage = null;
    /** @type {string | null} */
    let status = null;
    /** @type {Array<string | Record<string, unknown>>} */
    let deniedActions = [];
    /** @type {string | null} */
    let conversationId = null;
    let malformedLines = 0;
    let finishedReason = null;
    let errorText = null;
    /**
     * Consume one NDJSON line (blank lines are ignored; malformed lines are counted).
     * @param {string} line
     */
    function push(line) {
        if (typeof line !== 'string') {
            malformedLines += 1;
            return;
        }
        if (line.trim().length === 0)
            return;
        const evt = parseAgyLine(line);
        if (evt === null) {
            malformedLines += 1;
            return;
        }
        const topConvId = nonEmptyString(evt.conversation_id);
        if (topConvId !== null)
            conversationId = topConvId;
        switch (evt.event) {
            case 'init': {
                if (isPlainObject(evt.init)) {
                    const initConvId = nonEmptyString(evt.init.conversation_id);
                    if (initConvId !== null)
                        conversationId = initConvId;
                }
                break;
            }
            case 'step_update': {
                if (isPlainObject(evt.step_update)) {
                    const step = evt.step_update;
                    const stepConvId = nonEmptyString(step.conversation_id);
                    if (stepConvId !== null)
                        conversationId = stepConvId;
                    if (step.step_type === 'agent_response' && typeof step.text_delta === 'string') {
                        if (accumulatedDelta.length < MAX_PARTIAL_TEXT_CHARS) {
                            accumulatedDelta += step.text_delta;
                            if (accumulatedDelta.length > MAX_PARTIAL_TEXT_CHARS) {
                                accumulatedDelta = accumulatedDelta.slice(0, MAX_PARTIAL_TEXT_CHARS);
                            }
                        }
                    }
                    if (!hasResult) {
                        const stepUsage = sanitizeUsage(step.usage);
                        if (stepUsage !== null)
                            usage = stepUsage;
                    }
                }
                break;
            }
            case 'result': {
                if (isPlainObject(evt.result)) {
                    const res = evt.result;
                    if (hasResult)
                        break; // a duplicate terminal result never overrides the first one
                    hasResult = true;
                    const resConvId = nonEmptyString(res.conversation_id);
                    if (resConvId !== null)
                        conversationId = resConvId;
                    status = nonEmptyString(res.status);
                    kind = status === 'SUCCESS' ? 'success' : 'failure';
                    resultResponse = typeof res.response === 'string' ? res.response : undefined;
                    const resUsage = sanitizeUsage(res.usage);
                    if (resUsage !== null)
                        usage = resUsage;
                    finishedReason = nonEmptyString(res.finished_reason);
                    errorText = nonEmptyString(res.error);
                    if (Array.isArray(res.denied_actions)) {
                        deniedActions = res.denied_actions
                            .filter((item) => typeof item === 'string' || isPlainObject(item))
                            .map((item) => (typeof item === 'string' ? item : { ...item }));
                    }
                    else {
                        deniedActions = [];
                    }
                }
                break;
            }
            default:
                break;
        }
    }
    /**
     * Snapshot the collected terminal/partial stream outcome.
     */
    function result() {
        const text = hasResult
            ? (typeof resultResponse === 'string' && resultResponse.length > 0
                ? resultResponse
                : accumulatedDelta)
            : accumulatedDelta;
        return {
            kind,
            text,
            usage: usage ? { ...usage } : null,
            status,
            deniedActions: deniedActions.map((item) => (typeof item === 'string' ? item : { ...item })),
            conversationId,
            malformedLines,
            finishedReason,
            errorText,
        };
    }
    /** Cheap terminal check without materializing snapshots. */
    function hasTerminal() {
        return kind !== 'none';
    }
    return { push, result, hasTerminal };
}
//# sourceMappingURL=events.js.map