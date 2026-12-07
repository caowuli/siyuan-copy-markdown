import { fetchSyncPost } from "siyuan";
import type { IWebSocketData } from "siyuan";
import type {
    BlockId,
    BlockRecord,
    ChildBlockSummary,
    ExportMdResult,
    KernelApi,
} from "../types/index.d.ts";

interface ApiResponse<T> {
    ok: boolean;
    data: T | null;
    raw: IWebSocketData;
}

async function postKernel<T>(url: string, payload: Record<string, unknown>): Promise<ApiResponse<T>> {
    try {
        const raw = await fetchSyncPost(url, payload);
        const ok = raw?.code === 0;
        return {
            ok,
            data: ok ? (raw.data as T) : null,
            raw,
        };
    } catch {
        return {
            ok: false,
            data: null,
            raw: { code: -1, msg: "Kernel request failed", data: null } as IWebSocketData,
        };
    }
}

function escapeSqlLiteral(value: string): string {
    return value.replace(/'/g, "''");
}

export async function exportMdContent(
    id: BlockId,
    options?: {
        refMode?: 2 | 3 | 4;
        embedMode?: 0 | 1;
        yfm?: boolean;
        addTitle?: boolean;
        adjustHeadingLevel?: boolean;
        headingNumber?: boolean;
    },
): Promise<ExportMdResult | null> {
    const res = await postKernel<ExportMdResult | string>("/api/export/exportMdContent", {
        id,
        refMode: options?.refMode ?? 3,
        embedMode: options?.embedMode ?? 0,
        yfm: options?.yfm ?? false,
        addTitle: options?.addTitle ?? false,
        adjustHeadingLevel: options?.adjustHeadingLevel ?? false,
        headingNumber: options?.headingNumber ?? false,
    });

    if (!res.ok || res.data == null) {
        return null;
    }

    if (typeof res.data === "string") {
        return { content: res.data };
    }

    if (typeof res.data.content === "string") {
        return {
            hPath: res.data.hPath,
            content: res.data.content,
        };
    }

    return null;
}

export async function getBlockKramdown(id: BlockId): Promise<string | null> {
    const res = await postKernel<{ id: string; kramdown: string }>("/api/block/getBlockKramdown", {
        id,
    });

    if (!res.ok || !res.data || typeof res.data.kramdown !== "string") {
        return null;
    }

    return res.data.kramdown;
}

export async function getChildBlocks(id: BlockId): Promise<ChildBlockSummary[] | null> {
    const res = await postKernel<ChildBlockSummary[]>("/api/block/getChildBlocks", {
        id,
    });

    if (!res.ok || !Array.isArray(res.data)) {
        return null;
    }

    return res.data;
}

export async function getHeadingChildrenIDs(id: BlockId): Promise<BlockId[] | null> {
    const res = await postKernel<BlockId[]>("/api/block/getHeadingChildrenIDs", {
        id,
    });

    if (!res.ok || !Array.isArray(res.data)) {
        return null;
    }

    return res.data;
}

export async function getBlockById(id: BlockId): Promise<BlockRecord | null> {
    const safeId = escapeSqlLiteral(id);
    const res = await postKernel<BlockRecord[]>("/api/query/sql", {
        stmt: `SELECT id, parent_id, root_id, type, subtype, content FROM blocks WHERE id = '${safeId}' LIMIT 1`,
    });

    if (!res.ok || !Array.isArray(res.data) || res.data.length === 0) {
        return null;
    }

    return res.data[0] ?? null;
}

export const siyuanKernelApi: KernelApi = {
    exportMdContent,
    getBlockKramdown,
    getChildBlocks,
    getHeadingChildrenIDs,
    getBlockById,
};
