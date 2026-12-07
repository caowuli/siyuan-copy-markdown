import type {
    BlockId,
    ChildBlockSummary,
    CopyModifierState,
    CopyTargetContext,
    CopyTransformOptions,
    KernelApi,
} from "../types/index.d.ts";
import { cleanMarkdown, resolveCopyOptions } from "./cleaner.ts";

const MAX_BLOCK_CONCURRENCY = 6;

export interface SectionSelection {
    headingBlock: ChildBlockSummary;
    headingLevel: number;
    bodyBlocks: ChildBlockSummary[];
}

/**
 * Parse a SiYuan heading subtype (`h1`..`h6`) into numeric level 1..6.
 */
export function parseHeadingLevel(subtype?: string): number | null {
    if (!subtype) {
        return null;
    }
    const match = /^h([1-6])$/i.exec(subtype.trim());
    return match ? Number.parseInt(match[1], 10) : null;
}

export function isHeadingSummary(block: ChildBlockSummary): boolean {
    if (block.type === "h") {
        return true;
    }
    return parseHeadingLevel(block.subType ?? block.subtype) !== null;
}

/**
 * Given the ordered direct sibling list of a parent container (document root,
 * blockquote, callout, list item, or superblock), select the target heading and
 * all following siblings until the next heading with level <= targetLevel or
 * the end of the parent container.
 */
export function selectSectionBlocks(
    siblings: ChildBlockSummary[],
    headingId: BlockId,
    fallbackHeadingLevel?: number,
): SectionSelection | null {
    const startIndex = siblings.findIndex((item) => item.id === headingId);
    if (startIndex === -1) {
        return null;
    }

    const headingBlock = siblings[startIndex];
    const headingLevel =
        parseHeadingLevel(headingBlock.subType ?? headingBlock.subtype) ??
        fallbackHeadingLevel ??
        1;

    const bodyBlocks: ChildBlockSummary[] = [];
    for (let i = startIndex + 1; i < siblings.length; i += 1) {
        const sibling = siblings[i];
        if (isHeadingSummary(sibling)) {
            const siblingLevel = parseHeadingLevel(sibling.subType ?? sibling.subtype) ?? 6;
            if (siblingLevel <= headingLevel) {
                break;
            }
        }
        bodyBlocks.push(sibling);
    }

    return {
        headingBlock,
        headingLevel,
        bodyBlocks,
    };
}

function titleFromHPath(hPath?: string): string | undefined {
    if (!hPath) {
        return undefined;
    }
    const segments = hPath.split("/").filter((part) => part.trim().length > 0);
    return segments[segments.length - 1];
}

async function mapWithConcurrency<T, R>(
    items: T[],
    concurrency: number,
    worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
    const results = new Array<R>(items.length);
    let nextIndex = 0;

    const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
        while (nextIndex < items.length) {
            const current = nextIndex;
            nextIndex += 1;
            results[current] = await worker(items[current], current);
        }
    });

    await Promise.all(runners);
    return results;
}

async function fetchSingleBlockRawMarkdown(
    api: KernelApi,
    blockId: BlockId,
    isHeading: boolean,
): Promise<string> {
    // Headings only own inline text in SiYuan's AST; reading Kramdown guarantees
    // we get just the heading line and never duplicate sibling subtrees if
    // exportMdContent expands headings in a future/older kernel.
    if (isHeading) {
        const kramdown = await api.getBlockKramdown(blockId);
        if (kramdown !== null) {
            return kramdown;
        }
    }

    const exported = await api.exportMdContent(blockId, {
        refMode: 3,
        embedMode: 0,
        yfm: false,
        addTitle: false,
        adjustHeadingLevel: false,
        headingNumber: false,
    });
    if (exported && exported.content.length > 0) {
        return exported.content;
    }

    const fallbackKramdown = await api.getBlockKramdown(blockId);
    return fallbackKramdown ?? "";
}

async function resolveSectionSelection(
    api: KernelApi,
    target: CopyTargetContext,
): Promise<SectionSelection | null> {
    // 1. Prefer direct child list from the known parent container (or document root).
    const candidateParents: BlockId[] = [];
    if (target.parentId) {
        candidateParents.push(target.parentId);
    }
    if (target.rootId && !candidateParents.includes(target.rootId)) {
        candidateParents.push(target.rootId);
    }

    for (const parentId of candidateParents) {
        const siblings = await api.getChildBlocks(parentId);
        if (siblings) {
            const selection = selectSectionBlocks(siblings, target.blockId, target.headingLevel);
            if (selection) {
                return selection;
            }
        }
    }

    // 2. Fall back to querying block metadata from SQL to discover the exact parent_id.
    const record = await api.getBlockById(target.blockId);
    if (record?.parent_id && !candidateParents.includes(record.parent_id)) {
        const siblings = await api.getChildBlocks(record.parent_id);
        if (siblings) {
            const selection = selectSectionBlocks(
                siblings,
                target.blockId,
                parseHeadingLevel(record.subtype) ?? target.headingLevel,
            );
            if (selection) {
                return selection;
            }
        }
    }

    // 3. Final fallback: use getHeadingChildrenIDs when parent traversal is unavailable.
    const childIds = await api.getHeadingChildrenIDs(target.blockId);
    if (!childIds) {
        return null;
    }

    const headingLevel = parseHeadingLevel(record?.subtype) ?? target.headingLevel ?? 1;
    return {
        headingBlock: {
            id: target.blockId,
            type: "h",
            subType: `h${headingLevel}`,
        },
        headingLevel,
        bodyBlocks: childIds.map((id) => ({ id, type: "unknown" })),
    };
}

export async function extractDocumentMarkdown(
    api: KernelApi,
    target: CopyTargetContext,
    transform: CopyTransformOptions,
): Promise<string> {
    const exported = await api.exportMdContent(target.rootId, {
        refMode: 3,
        embedMode: 0,
        yfm: false,
        addTitle: false,
        adjustHeadingLevel: false,
        headingNumber: false,
    });

    if (!exported) {
        throw new Error("Failed to export document Markdown from SiYuan kernel");
    }

    let docTitle = target.title?.trim() || titleFromHPath(exported.hPath);
    if (!docTitle && transform.includeTitle) {
        const docRecord = await api.getBlockById(target.rootId);
        docTitle = docRecord?.content?.trim();
    }

    return cleanMarkdown(exported.content, {
        granularity: "document",
        title: docTitle,
        transform,
    });
}

export async function extractSectionMarkdown(
    api: KernelApi,
    target: CopyTargetContext,
    transform: CopyTransformOptions,
): Promise<string> {
    const selection = await resolveSectionSelection(api, target);
    if (!selection) {
        throw new Error("Failed to resolve heading section blocks from SiYuan kernel");
    }

    const blocksToFetch: ChildBlockSummary[] = transform.includeHeading
        ? [selection.headingBlock, ...selection.bodyBlocks]
        : [...selection.bodyBlocks];

    if (blocksToFetch.length === 0) {
        return "";
    }

    const parts = await mapWithConcurrency(
        blocksToFetch,
        MAX_BLOCK_CONCURRENCY,
        async (block) => {
            const raw = await fetchSingleBlockRawMarkdown(api, block.id, isHeadingSummary(block));
            return cleanMarkdown(raw, {
                granularity: "block",
                transform: {
                    unwrapContainer: false,
                },
            });
        },
    );

    const combined = parts.filter((part) => part.trim().length > 0).join("\n\n");
    if (!combined) {
        return "";
    }

    // `includeHeading` was already applied when selecting blocksToFetch; run
    // section-level whitespace consolidation on the full slice.
    return cleanMarkdown(combined, {
        granularity: "section",
        transform: {
            includeTitle: false,
            includeHeading: true,
            unwrapContainer: false,
        },
    });
}

export async function extractBlockMarkdown(
    api: KernelApi,
    target: CopyTargetContext,
    transform: CopyTransformOptions = resolveCopyOptions("block", {
        altKey: false,
    }),
): Promise<string> {
    const raw = await fetchSingleBlockRawMarkdown(api, target.blockId, false);
    if (!raw) {
        throw new Error("Failed to extract block Markdown from SiYuan kernel");
    }

    return cleanMarkdown(raw, {
        granularity: "block",
        transform,
    });
}

export async function extractMarkdownForTarget(
    api: KernelApi,
    target: CopyTargetContext,
    modifiers: CopyModifierState = { altKey: false },
): Promise<string> {
    const transform = resolveCopyOptions(target.granularity, modifiers);

    if (target.granularity === "document") {
        return extractDocumentMarkdown(api, target, transform);
    }

    if (target.granularity === "section") {
        return extractSectionMarkdown(api, target, transform);
    }

    return extractBlockMarkdown(api, target, transform);
}
