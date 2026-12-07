export type BlockId = string;
export type DocumentId = string;

export type CopyGranularity = "document" | "section" | "block";

export type NoteBlockKind = "callout" | "blockquote";

export interface CopyModifierState {
    altKey: boolean;
}

export interface CopyTransformOptions {
    includeTitle: boolean;
    includeHeading: boolean;
    unwrapContainer: boolean;
}

export interface CopyTargetContext {
    granularity: CopyGranularity;
    blockId: BlockId;
    rootId: DocumentId;
    parentId?: BlockId;
    headingLevel?: number;
    title?: string;
    noteBlockKind?: NoteBlockKind;
}

export interface OverlayPosition {
    left: number;
    top: number;
}

export interface ActiveHoverTarget extends CopyTargetContext {
    position: OverlayPosition;
    placement: "right" | "top-right";
}

export type CopyButtonStatus = "idle" | "copying" | "copied" | "error";

export interface OverlayViewState {
    target: ActiveHoverTarget | null;
    status: CopyButtonStatus;
}

export interface ChildBlockSummary {
    id: BlockId;
    type: string;
    subType?: string;
    subtype?: string;
}

export interface BlockRecord {
    id: BlockId;
    parent_id?: BlockId;
    root_id?: DocumentId;
    type?: string;
    subtype?: string;
    content?: string;
}

export interface ExportMdResult {
    hPath?: string;
    content: string;
}

export interface KernelApi {
    exportMdContent(
        id: BlockId,
        options?: {
            refMode?: 2 | 3 | 4;
            embedMode?: 0 | 1;
            yfm?: boolean;
            addTitle?: boolean;
            adjustHeadingLevel?: boolean;
            headingNumber?: boolean;
        },
    ): Promise<ExportMdResult | null>;
    getBlockKramdown(id: BlockId): Promise<string | null>;
    getChildBlocks(id: BlockId): Promise<ChildBlockSummary[] | null>;
    getHeadingChildrenIDs(id: BlockId): Promise<BlockId[] | null>;
    getBlockById(id: BlockId): Promise<BlockRecord | null>;
}

export interface PluginI18n {
    pluginName: string;
    copyDocument: string;
    copyDocumentTip: string;
    copySection: string;
    copySectionTip: string;
    copyBlock: string;
    copyBlockTip: string;
    copied: string;
    copyEmpty: string;
    copyFailed: string;
    settingsTitle: string;
}

export interface ScmWindowSiyuan {
    config?: Record<string, unknown>;
    languages?: Record<string, string>;
}

declare global {
    interface Window {
        siyuan?: ScmWindowSiyuan;
    }
}
