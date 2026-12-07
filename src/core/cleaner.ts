import type {
    CopyGranularity,
    CopyModifierState,
    CopyTransformOptions,
} from "../types/index.d.ts";

const ZERO_WIDTH_RE = /[\u200b\u200c\u200d\u2060\ufeff]/g;

// Standalone block IAL line, optionally prefixed by blockquote markers (`> {: id="..."}`).
const BLOCK_IAL_LINE_RE = /^((?:[ \t]*>[ \t]*)*)\{:[ \t]*[^}\n]*\}[ \t]*$/;

// Inline Kramdown IAL attributes such as `{: id="2026..." updated="..."}` or `{: style="color:red"}`.
const INLINE_IAL_RE =
    /[ \t]*\{:[ \t]*(?:(?:[.#]?[a-zA-Z_][\w-]*(?:=(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s}]+))?)[ \t]*)+\}/g;

// SiYuan block reference syntax: ((20260101120000-abcdefg "Anchor")) or ((... 'Anchor')).
const BLOCK_REF_RE =
    /\(\(\d{14}-[a-z0-9]{7}[ \t]+(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)')\)\)/g;

// Callout header line: `> [!note] Optional title` (supports nested blockquotes).
const CALLOUT_HEADER_RE = /^((?:[ \t]*>[ \t]*)*>[ \t]*)\[!([a-zA-Z]+)\]([ \t]+.*)?$/;

// Outermost Callout header line (exact quote depth 1), used when unwrapping a Callout block.
const OUTER_CALLOUT_HEADER_RE = /^[ \t]*>[ \t]*\[!([a-zA-Z][a-zA-Z0-9_-]*)\](?:[ \t]+.*)?$/;

// Single outer blockquote marker (`>` plus at most one optional space per CommonMark).
const OUTER_QUOTE_PREFIX_RE = /^[ \t]*> ?/;

// Default icons automatically injected by SiYuan's Callout exporter for standard types.
const SIYUAN_DEFAULT_CALLOUT_ICON_RE = /^[ \t]+(?:✏️|✏|💡|❗|⚠️|⚠|🚨|ℹ️|ℹ)(?=[ \t]|$)/;

// Standard ATX heading line (outside fenced code blocks).
const ATX_HEADING_RE = /^(#{1,6})([ \t]+.*?)([ \t]+#+)?[ \t]*$/;

// Fenced code delimiter, optionally prefixed by blockquote markers.
const CODE_FENCE_RE = /^((?:[ \t]*>[ \t]*)*)[ \t]*(`{3,}|~{3,})/;

export interface CleanMarkdownInputOptions {
    granularity: CopyGranularity;
    title?: string;
    transform?: Partial<CopyTransformOptions>;
}

/**
 * Map click modifier keys to orthogonal copy transform options.
 * - Document: default copies body only; Alt prepends `# Title`.
 * - Section: default copies body under heading only; Alt includes the heading line.
 * - Block (Callout / Blockquote): default unwraps outer container & compacts heading spacing; Alt preserves outer container syntax.
 */
export function resolveCopyOptions(
    granularity: CopyGranularity,
    modifiers: CopyModifierState,
): CopyTransformOptions {
    if (granularity === "document") {
        return {
            includeTitle: modifiers.altKey,
            includeHeading: true,
            unwrapContainer: false,
        };
    }

    if (granularity === "section") {
        return {
            includeTitle: false,
            includeHeading: modifiers.altKey,
            unwrapContainer: false,
        };
    }

    return {
        includeTitle: false,
        includeHeading: true,
        unwrapContainer: !modifiers.altKey,
    };
}

/**
 * Execute the full pure-function Markdown cleaning and transformation pipeline.
 */
export function cleanMarkdown(raw: string, options: CleanMarkdownInputOptions): string {
    const transform: CopyTransformOptions = {
        includeTitle: options.transform?.includeTitle ?? false,
        includeHeading: options.transform?.includeHeading ?? false,
        unwrapContainer: options.transform?.unwrapContainer ?? (options.granularity === "block"),
    };

    let text = normalizeLineEndings(raw).replace(ZERO_WIDTH_RE, "");
    text = stripYamlFrontmatter(text);
    text = cleanSyntaxOutsideCodeFences(text);
    text = normalizeWhitespaceOutsideCodeFences(text);

    if (options.granularity === "block") {
        if (transform.unwrapContainer) {
            const unwrapped = unwrapOuterNoteContainer(text);
            if (unwrapped.didUnwrap) {
                text = normalizeWhitespaceOutsideCodeFences(unwrapped.text);
                text = compactBlankLineAfterHeadings(text);
            }
        }
    } else if (options.granularity === "section") {
        if (!transform.includeHeading) {
            text = stripLeadingHeading(text);
        }
        text = normalizeWhitespaceOutsideCodeFences(text);
    } else if (options.granularity === "document") {
        if (transform.includeTitle && options.title) {
            text = prependDocumentTitle(text, options.title);
        }
    }

    return text;
}

export function normalizeLineEndings(input: string): string {
    return input.replace(/\r\n?/g, "\n");
}

/**
 * Strip a leading YAML frontmatter block (`---\n...\n---`) if present.
 * Leaves ordinary horizontal rules (`---`) untouched.
 */
export function stripYamlFrontmatter(input: string): string {
    const lines = input.split("\n");
    if (lines.length < 3 || lines[0].trim() !== "---") {
        return input;
    }

    let closingIndex = -1;
    let hasYamlKey = false;
    for (let i = 1; i < lines.length; i += 1) {
        const line = lines[i];
        const trimmed = line.trim();
        if (trimmed === "---" || trimmed === "...") {
            closingIndex = i;
            break;
        }
        if (/^[a-zA-Z0-9_-]+[ \t]*:/.test(trimmed)) {
            hasYamlKey = true;
        }
    }

    if (closingIndex === -1 || !hasYamlKey) {
        return input;
    }

    return lines.slice(closingIndex + 1).join("\n").replace(/^\n+/, "");
}

interface FenceState {
    char: "`" | "~";
    length: number;
    quoteDepth: number;
}

function countQuoteDepth(prefix: string): number {
    let depth = 0;
    for (const ch of prefix) {
        if (ch === ">") {
            depth += 1;
        }
    }
    return depth;
}

function updateFenceState(line: string, current: FenceState | null): {
    inFence: boolean;
    nextState: FenceState | null;
} {
    const match = CODE_FENCE_RE.exec(line);
    if (!current) {
        if (!match) {
            return { inFence: false, nextState: null };
        }
        const quotePrefix = match[1] ?? "";
        const marker = match[2];
        const fenceChar = marker[0] as "`" | "~";
        // Backtick info strings cannot contain backticks in CommonMark.
        const rest = line.slice(match[0].length);
        if (fenceChar === "`" && rest.includes("`")) {
            return { inFence: false, nextState: null };
        }
        return {
            inFence: true,
            nextState: {
                char: fenceChar,
                length: marker.length,
                quoteDepth: countQuoteDepth(quotePrefix),
            },
        };
    }

    // Check whether this line closes the open fence.
    if (match) {
        const quotePrefix = match[1] ?? "";
        const marker = match[2];
        const rest = line.slice(match[0].length);
        if (
            countQuoteDepth(quotePrefix) === current.quoteDepth &&
            marker[0] === current.char &&
            marker.length >= current.length &&
            rest.trim() === ""
        ) {
            return { inFence: true, nextState: null };
        }
    }

    return { inFence: true, nextState: current };
}

/**
 * Apply transform to segments outside inline backtick code spans.
 */
function transformOutsideInlineCode(line: string, fn: (segment: string) => string): string {
    let result = "";
    let cursor = 0;

    while (cursor < line.length) {
        const tickStart = line.indexOf("`", cursor);
        if (tickStart === -1) {
            result += fn(line.slice(cursor));
            break;
        }

        if (tickStart > cursor) {
            result += fn(line.slice(cursor, tickStart));
        }

        let tickEnd = tickStart;
        while (tickEnd < line.length && line[tickEnd] === "`") {
            tickEnd += 1;
        }
        const delimiter = line.slice(tickStart, tickEnd);
        const closeIndex = line.indexOf(delimiter, tickEnd);

        if (closeIndex === -1) {
            // Unmatched backticks: treat remaining text as normal text.
            result += delimiter + fn(line.slice(tickEnd));
            break;
        }

        const spanEnd = closeIndex + delimiter.length;
        result += line.slice(tickStart, spanEnd);
        cursor = spanEnd;
    }

    return result;
}

function unescapeBlockRefAnchor(anchor: string): string {
    return anchor.replace(/\\(["'\\])/g, "$1");
}

function cleanLineOutsideCode(line: string): string {
    // 1. Normalize Callout header `[!note]` -> `[!NOTE]` while stripping SiYuan's
    // auto-injected default Callout icon (e.g. `✏️`, `💡`) and keeping custom title text.
    let cleaned = line.replace(
        CALLOUT_HEADER_RE,
        (_full, prefix: string, type: string, rest?: string) => {
            const normalizedPrefix = prefix.replace(/[ \t]+$/, " ");
            let normalizedRest = rest ?? "";
            if (normalizedRest) {
                normalizedRest = normalizedRest.replace(SIYUAN_DEFAULT_CALLOUT_ICON_RE, "");
                normalizedRest = normalizedRest.trim().length > 0 ? ` ${normalizedRest.trim()}` : "";
            }
            return `${normalizedPrefix}[!${type.toUpperCase()}]${normalizedRest}`;
        },
    );

    // 2. Replace SiYuan block references and inline IAL outside inline code spans.
    cleaned = transformOutsideInlineCode(cleaned, (segment) => {
        let out = segment.replace(
            BLOCK_REF_RE,
            (_full, doubleQuoted?: string, singleQuoted?: string) => {
                const rawAnchor = doubleQuoted ?? singleQuoted ?? "";
                return unescapeBlockRefAnchor(rawAnchor);
            },
        );
        out = out.replace(INLINE_IAL_RE, "");
        return out;
    });

    return cleaned;
}

function cleanSyntaxOutsideCodeFences(input: string): string {
    const lines = input.split("\n");
    const output: string[] = [];
    let fence: FenceState | null = null;

    for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        const { inFence, nextState } = updateFenceState(line, fence);
        fence = nextState;

        if (inFence) {
            output.push(line);
            continue;
        }

        // Remove standalone IAL lines (including `> {: ...}` inside blockquotes/callouts).
        const ialMatch = BLOCK_IAL_LINE_RE.exec(line);
        if (ialMatch) {
            // If an IAL line sat right after a dangling empty blockquote spacer (`>`),
            // and the next line isn't continuing the same blockquote, trim the dangling spacer.
            const quotePrefix = (ialMatch[1] ?? "").trim();
            if (quotePrefix.length > 0 && output.length > 0) {
                const prev = output[output.length - 1];
                const next = lines[i + 1] ?? "";
                if (prev.trim() === quotePrefix && !next.trimStart().startsWith(">")) {
                    output.pop();
                }
            }
            continue;
        }

        output.push(cleanLineOutsideCode(line));
    }

    return output.join("\n");
}

/**
 * Strip the first leading ATX heading line of a section (for `includeHeading: false`).
 */
export function stripLeadingHeading(input: string): string {
    const lines = input.split("\n");
    let firstNonEmpty = 0;
    while (firstNonEmpty < lines.length && lines[firstNonEmpty].trim() === "") {
        firstNonEmpty += 1;
    }

    if (firstNonEmpty >= lines.length) {
        return "";
    }

    const firstLine = lines[firstNonEmpty];
    if (!ATX_HEADING_RE.test(firstLine) || CODE_FENCE_RE.test(firstLine)) {
        return input;
    }

    let nextIndex = firstNonEmpty + 1;
    while (nextIndex < lines.length && lines[nextIndex].trim() === "") {
        nextIndex += 1;
    }

    return lines.slice(nextIndex).join("\n");
}

function normalizeHeadingTitleText(text: string): string {
    return text.replace(ZERO_WIDTH_RE, "").replace(/\s+/g, " ").trim();
}

/**
 * Prepend `# <title>` to document body unless the body already begins with a matching H1.
 */
export function prependDocumentTitle(body: string, rawTitle: string): string {
    const title = normalizeHeadingTitleText(rawTitle);
    if (!title) {
        return body;
    }

    const trimmedBody = body.trim();
    if (!trimmedBody) {
        return `# ${title}`;
    }

    const firstLine = trimmedBody.split("\n", 1)[0];
    const h1Match = /^#[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/.exec(firstLine);
    if (h1Match && normalizeHeadingTitleText(h1Match[1]) === title) {
        return trimmedBody;
    }

    return `# ${title}\n\n${trimmedBody}`;
}

/**
 * Collapse consecutive blank lines (> 2 newlines -> 2 newlines) outside fenced code blocks
 * and trim leading/trailing blank lines without altering code fence internals.
 */
function normalizeWhitespaceOutsideCodeFences(input: string): string {
    const lines = input.split("\n");
    const output: string[] = [];
    let fence: FenceState | null = null;
    let consecutiveBlank = 0;

    for (const line of lines) {
        const { inFence, nextState } = updateFenceState(line, fence);
        fence = nextState;

        if (inFence) {
            consecutiveBlank = 0;
            output.push(line);
            continue;
        }

        const trimmedRight = line.replace(/[ \t]+$/, "");
        if (trimmedRight === "") {
            consecutiveBlank += 1;
            if (consecutiveBlank <= 1) {
                output.push("");
            }
        } else {
            consecutiveBlank = 0;
            output.push(trimmedRight);
        }
    }

    // Trim leading and trailing blank lines.
    while (output.length > 0 && output[0] === "") {
        output.shift();
    }
    while (output.length > 0 && output[output.length - 1] === "") {
        output.pop();
    }

    return output.join("\n");
}

function isSingleOuterQuoteContainer(lines: string[]): boolean {
    if (lines.length === 0) {
        return false;
    }

    let fence: FenceState | null = null;
    for (const line of lines) {
        const { inFence, nextState } = updateFenceState(line, fence);
        fence = nextState;
        if (inFence) {
            if (line.trim() !== "" && !OUTER_QUOTE_PREFIX_RE.test(line)) {
                return false;
            }
            continue;
        }

        if (!OUTER_QUOTE_PREFIX_RE.test(line)) {
            return false;
        }
    }

    return true;
}

/**
 * Unwrap a single outer Callout or Blockquote container by stripping any
 * outermost Callout header line (`> [!TYPE] ...`) and one layer of outer
 * blockquote markers (`> ` / `>`), leaving nested quotes and code blocks intact.
 */
export function unwrapOuterNoteContainer(input: string): {
    text: string;
    didUnwrap: boolean;
} {
    if (!input) {
        return { text: input, didUnwrap: false };
    }

    const lines = input.split("\n");
    if (!isSingleOuterQuoteContainer(lines)) {
        return { text: input, didUnwrap: false };
    }

    const startIndex = OUTER_CALLOUT_HEADER_RE.test(lines[0]) ? 1 : 0;
    const unwrappedLines = lines
        .slice(startIndex)
        .map((line) => line.replace(OUTER_QUOTE_PREFIX_RE, ""));

    return {
        text: unwrappedLines.join("\n"),
        didUnwrap: true,
    };
}

/**
 * Remove a single blank line immediately following an ATX heading outside
 * fenced code blocks, while preserving blank lines before headings and between
 * ordinary paragraphs.
 */
export function compactBlankLineAfterHeadings(input: string): string {
    if (!input) {
        return input;
    }

    const lines = input.split("\n");
    const output: string[] = [];
    let fence: FenceState | null = null;
    let skipNextBlank = false;

    for (const line of lines) {
        const { inFence, nextState } = updateFenceState(line, fence);
        fence = nextState;

        if (inFence) {
            skipNextBlank = false;
            output.push(line);
            continue;
        }

        if (skipNextBlank && line.trim() === "") {
            skipNextBlank = false;
            continue;
        }

        skipNextBlank = ATX_HEADING_RE.test(line);
        output.push(line);
    }

    return output.join("\n");
}
