/**
 * Pure, dependency-free NDJSON parser for `agy --output-format stream-json`.
 *
 * @module dsh-agy-subagent/events
 */
/**
 * Parse one NDJSON line emitted by `agy --output-format stream-json`.
 * Never throws; returns `null` for blank, malformed, or non-object lines.
 * @param {string} line
 * @returns {Record<string, unknown> | null}
 */
export declare function parseAgyLine(line: string): Record<string, unknown> | null;
/**
 * Create a stateful collector over `agy --output-format stream-json` NDJSON lines.
 */
export declare function createAgyStreamCollector(): {
    push: (line: string) => void;
    result: () => {
        kind: "success" | "failure" | "none";
        text: string;
        usage: {
            [x: string]: unknown;
        } | null;
        status: string | null;
        deniedActions: (string | {
            [x: string]: unknown;
        })[];
        conversationId: string | null;
        malformedLines: number;
        finishedReason: string | null;
        errorText: string | null;
    };
    hasTerminal: () => boolean;
};
//# sourceMappingURL=events.d.ts.map