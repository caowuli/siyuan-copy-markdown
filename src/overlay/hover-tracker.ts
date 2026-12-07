import type { IProtyle } from "siyuan";
import type {
    ActiveHoverTarget,
    CopyTargetContext,
    NoteBlockKind,
    OverlayPosition,
} from "../types/index.d.ts";
import { parseHeadingLevel } from "../core/extractor.ts";
import {
    computeRightRailProjectionX,
    computeVerticalButtonTop,
    isPointInBridgeCorridor,
    isPointInSafeTriangle,
    type Point,
    type RectBox,
    type VerticalAnchorSpan,
} from "./geometry.ts";

const BUTTON_SIZE = 24;
const OUTER_RIGHT_GAP = 6;
const VIEWPORT_EDGE_PAD = 6;

const OVERLAY_SELECTOR = '.scm-overlay-root[data-scm-plugin="siyuan-copy-markdown"]';

// Native SiYuan controls that must never be obstructed or shadowed by hover triggers.
const EXCLUDED_NATIVE_SELECTORS = [
    ".protyle-gutters",
    ".protyle-action",
    ".protyle-toolbar",
    ".protyle-hint",
    ".protyle-icons",
    ".protyle-title__icon",
    ".protyle-breadcrumb",
    ".protyle-scroll",
    ".b3-menu",
].join(", ");

const TARGET_BLOCK_SELECTOR = [
    '[data-type="NodeHeading"][data-node-id]',
    '[data-type="NodeCallout"][data-node-id]',
    '[data-type="NodeBlockquote"][data-node-id]',
].join(", ");

interface TrackedMatch {
    element: HTMLElement;
    protyleElement: HTMLElement;
    context: CopyTargetContext;
    placement: "right" | "top-right";
}

interface ContentBounds {
    contentLeft: number;
    contentRight: number;
    clipRight: number;
}

export interface HoverTrackerOptions {
    onTargetChange: (target: ActiveHoverTarget | null) => void;
}

export class HoverTracker {
    private readonly onTargetChange: (target: ActiveHoverTarget | null) => void;
    private readonly protyleRootIds = new WeakMap<HTMLElement, string>();

    private currentMatch: TrackedMatch | null = null;
    private currentTarget: ActiveHoverTarget | null = null;
    private pointerOverOverlay = false;
    private lastTargetPoint: Point | null = null;
    private prevPointerPoint: Point | null = null;
    private lastMoveSample: { target: EventTarget | null; x: number; y: number } | null = null;
    private positionRafId: number | null = null;
    private disposed = false;

    constructor(options: HoverTrackerOptions) {
        this.onTargetChange = options.onTargetChange;

        document.addEventListener("pointerover", this.handlePointerOver, { passive: true });
        document.addEventListener("pointermove", this.handlePointerMove, { passive: true });
        document.addEventListener("pointerleave", this.handleDocumentLeave, { passive: true });
        document.addEventListener("scroll", this.handleViewportChange, {
            capture: true,
            passive: true,
        });
        window.addEventListener("resize", this.handleViewportChange, { passive: true });
        window.addEventListener("blur", this.handleWindowBlur);
    }

    registerProtyle(protyle?: IProtyle): void {
        if (!protyle?.element) {
            return;
        }
        if (protyle.block?.rootID) {
            this.protyleRootIds.set(protyle.element, protyle.block.rootID);
        }
        this.schedulePositionRefresh();
    }

    unregisterProtyle(protyle?: IProtyle): void {
        if (!protyle?.element) {
            return;
        }
        this.protyleRootIds.delete(protyle.element);
        if (this.currentMatch?.protyleElement === protyle.element) {
            this.clearTargetImmediately();
        }
    }

    notifyOverlayPointerEnter(event?: PointerEvent): void {
        this.pointerOverOverlay = true;
        // Once the pointer has reached the floating button, clear the target-to-button
        // safe triangle anchor so leaving the button in any non-target direction hides at 0ms.
        this.lastTargetPoint = null;
        if (event) {
            this.prevPointerPoint = { x: event.clientX, y: event.clientY };
        }
    }

    notifyOverlayPointerLeave(event?: PointerEvent): void {
        this.pointerOverOverlay = false;
        if (this.disposed) {
            return;
        }
        if (!event) {
            this.clearTargetImmediately();
            return;
        }
        const point: Point = { x: event.clientX, y: event.clientY };
        const nextTarget =
            event.relatedTarget instanceof Element
                ? event.relatedTarget
                : document.elementFromPoint(point.x, point.y);
        this.evaluatePointer(nextTarget, point);
    }

    clearTargetImmediately(): void {
        this.currentMatch = null;
        this.lastTargetPoint = null;
        if (this.currentTarget !== null) {
            this.currentTarget = null;
            this.onTargetChange(null);
        }
    }

    dispose(): void {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        if (this.positionRafId !== null) {
            cancelAnimationFrame(this.positionRafId);
            this.positionRafId = null;
        }
        document.removeEventListener("pointerover", this.handlePointerOver);
        document.removeEventListener("pointermove", this.handlePointerMove);
        document.removeEventListener("pointerleave", this.handleDocumentLeave);
        document.removeEventListener("scroll", this.handleViewportChange, true);
        window.removeEventListener("resize", this.handleViewportChange);
        window.removeEventListener("blur", this.handleWindowBlur);
        this.currentMatch = null;
        this.currentTarget = null;
        this.lastTargetPoint = null;
        this.prevPointerPoint = null;
        this.lastMoveSample = null;
    }

    private readonly handlePointerOver = (event: PointerEvent): void => {
        if (this.disposed) {
            return;
        }
        const point: Point = { x: event.clientX, y: event.clientY };
        this.lastMoveSample = { target: event.target, x: point.x, y: point.y };
        this.evaluatePointer(event.target, point);
    };

    private readonly handlePointerMove = (event: PointerEvent): void => {
        if (this.disposed) {
            return;
        }
        const point: Point = { x: event.clientX, y: event.clientY };

        // Skip sub-pixel duplicate move samples on the same element.
        if (
            this.lastMoveSample &&
            this.lastMoveSample.target === event.target &&
            Math.abs(this.lastMoveSample.x - point.x) < 1 &&
            Math.abs(this.lastMoveSample.y - point.y) < 1
        ) {
            return;
        }
        this.lastMoveSample = { target: event.target, x: point.x, y: point.y };

        // Fast path: while pointer is inside the currently matched target element,
        // just refresh the safe-triangle anchor without re-running full DOM resolution.
        if (
            this.currentMatch &&
            event.target instanceof Element &&
            this.currentMatch.element.contains(event.target) &&
            !event.target.closest(EXCLUDED_NATIVE_SELECTORS)
        ) {
            // Re-evaluate only if moving inside a container (Callout/Blockquote) where an inner
            // Heading could be entered, which pointerover already catches synchronously.
            if (this.currentMatch.placement !== "top-right") {
                this.lastTargetPoint = point;
                this.prevPointerPoint = point;
                return;
            }
        }

        this.evaluatePointer(event.target, point);
    };

    private readonly handleDocumentLeave = (): void => {
        if (this.disposed) {
            return;
        }
        this.pointerOverOverlay = false;
        this.clearTargetImmediately();
    };

    private readonly handleWindowBlur = (): void => {
        if (this.disposed) {
            return;
        }
        this.pointerOverOverlay = false;
        this.clearTargetImmediately();
    };

    private readonly handleViewportChange = (): void => {
        if (this.disposed || !this.currentMatch) {
            return;
        }
        this.schedulePositionRefresh();
    };

    private schedulePositionRefresh(): void {
        if (this.positionRafId !== null) {
            return;
        }
        this.positionRafId = requestAnimationFrame(() => {
            this.positionRafId = null;
            if (this.disposed) {
                return;
            }
            this.refreshCurrentPosition();
        });
    }

    private evaluatePointer(rawTarget: EventTarget | null, point: Point): void {
        const prevPoint = this.prevPointerPoint;
        this.prevPointerPoint = point;

        if (!(rawTarget instanceof Element)) {
            this.clearTargetImmediately();
            return;
        }

        // Keep button alive while hovering the floating overlay button itself.
        if (rawTarget.closest(OVERLAY_SELECTOR)) {
            this.pointerOverOverlay = true;
            this.lastTargetPoint = null;
            return;
        }

        this.pointerOverOverlay = false;

        // Immediately yield to native gutters, codeblock actions, toolbars, and menus.
        if (rawTarget.closest(EXCLUDED_NATIVE_SELECTORS)) {
            this.clearTargetImmediately();
            return;
        }

        // 1. Direct DOM hit inside Protyle.
        let match = this.resolveElementMatch(rawTarget);

        // 2. Right outer-rail O(1) horizontal projection via elementFromPoint(clampedX, clientY),
        // enabling seamless vertical sliding along the right margin across headings and blocks.
        if (!match) {
            match = this.resolveByRightRailProjection(rawTarget, point);
        }

        if (match) {
            const position = this.computePosition(match);
            if (!position) {
                this.clearTargetImmediately();
                return;
            }
            this.currentMatch = match;
            this.lastTargetPoint = point;
            this.emitTarget({
                ...match.context,
                placement: match.placement,
                position,
            });
            return;
        }

        // 3. No target directly under cursor or projected on right rail:
        // keep current target alive ONLY if pointer is inside the narrow bridge corridor
        // or actively moving toward the floating button inside the Safe Triangle.
        if (this.shouldKeepViaIntentGeometry(point, prevPoint)) {
            return;
        }

        // 4. Otherwise hide at 0ms — zero lag, zero lingering tail.
        this.clearTargetImmediately();
    }

    private shouldKeepViaIntentGeometry(point: Point, prevPoint: Point | null): boolean {
        if (
            this.pointerOverOverlay ||
            !this.currentMatch ||
            !this.currentTarget ||
            !this.currentMatch.element.isConnected
        ) {
            return false;
        }

        const domRect = this.currentMatch.element.getBoundingClientRect();
        if (domRect.width <= 0 || domRect.height <= 0) {
            return false;
        }

        const targetRect: RectBox = {
            left: domRect.left,
            top: domRect.top,
            right: domRect.right,
            bottom: domRect.bottom,
        };
        const buttonRect: RectBox = {
            left: this.currentTarget.position.left,
            top: this.currentTarget.position.top,
            right: this.currentTarget.position.left + BUTTON_SIZE,
            bottom: this.currentTarget.position.top + BUTTON_SIZE,
        };

        if (isPointInBridgeCorridor(point, targetRect, buttonRect)) {
            return true;
        }

        if (
            this.lastTargetPoint &&
            isPointInSafeTriangle(point, this.lastTargetPoint, buttonRect, prevPoint)
        ) {
            return true;
        }

        return false;
    }

    private resolveByRightRailProjection(element: Element, point: Point): TrackedMatch | null {
        const protyleElement = element.closest<HTMLElement>(
            '.protyle:not([data-protyle-lite="true"])',
        );
        if (!protyleElement) {
            return null;
        }

        const bounds = this.getProtyleContentBounds(protyleElement);
        if (!bounds) {
            return null;
        }

        const projectedX = computeRightRailProjectionX({
            clientX: point.x,
            contentLeft: bounds.contentLeft,
            contentRight: bounds.contentRight,
            clipRight: bounds.clipRight,
            buttonSize: BUTTON_SIZE,
            outerRightGap: OUTER_RIGHT_GAP,
        });
        if (projectedX === null) {
            return null;
        }

        const projectedElement = document.elementFromPoint(projectedX, point.y);
        if (
            !projectedElement ||
            projectedElement.closest(OVERLAY_SELECTOR) ||
            projectedElement.closest(EXCLUDED_NATIVE_SELECTORS)
        ) {
            return null;
        }

        const match = this.resolveElementMatch(projectedElement);
        if (!match || match.protyleElement !== protyleElement) {
            return null;
        }

        return match;
    }

    private getProtyleContentBounds(protyleElement: HTMLElement): ContentBounds | null {
        const container =
            protyleElement.querySelector<HTMLElement>(".protyle-content") ?? protyleElement;
        const clipRect = container.getBoundingClientRect();
        if (clipRect.width <= 0 || clipRect.height <= 0) {
            return null;
        }

        const wysiwyg =
            container.querySelector<HTMLElement>(":scope > .protyle-wysiwyg") ??
            protyleElement.querySelector<HTMLElement>(".protyle-content > .protyle-wysiwyg");
        if (wysiwyg) {
            const rect = wysiwyg.getBoundingClientRect();
            const style = getComputedStyle(wysiwyg);
            const padLeft = Number.parseFloat(style.paddingLeft) || 0;
            const padRight = Number.parseFloat(style.paddingRight) || 0;
            const contentLeft = rect.left + padLeft;
            const contentRight = rect.right - padRight;
            if (contentRight > contentLeft + 8) {
                return {
                    contentLeft,
                    contentRight,
                    clipRight: clipRect.right,
                };
            }
        }

        const titleEl = protyleElement.querySelector<HTMLElement>(".protyle-title");
        if (titleEl) {
            const rect = titleEl.getBoundingClientRect();
            if (rect.width > 8) {
                return {
                    contentLeft: rect.left,
                    contentRight: rect.right,
                    clipRight: clipRect.right,
                };
            }
        }

        return null;
    }

    private refreshCurrentPosition(): void {
        if (!this.currentMatch) {
            return;
        }
        if (!this.currentMatch.element.isConnected) {
            this.clearTargetImmediately();
            return;
        }

        const position = this.computePosition(this.currentMatch);
        if (!position) {
            this.clearTargetImmediately();
            return;
        }

        this.emitTarget({
            ...this.currentMatch.context,
            placement: this.currentMatch.placement,
            position,
        });
    }

    private resolveElementMatch(element: Element): TrackedMatch | null {
        const protyleElement = element.closest<HTMLElement>(
            '.protyle:not([data-protyle-lite="true"])',
        );
        if (!protyleElement) {
            return null;
        }

        // 1. Document title row (.protyle-title) — note that in SiYuan v3.8+,
        // `.protyle-title__rich` is an embedded lite Protyle (`data-protyle-lite="true"`).
        const titleElement = element.closest<HTMLElement>(".protyle-title");
        if (titleElement && protyleElement.contains(titleElement)) {
            const rootId =
                titleElement.dataset.nodeId || this.resolveRootIdFromProtyle(protyleElement);
            if (!rootId) {
                return null;
            }
            const titleText =
                titleElement
                    .querySelector<HTMLElement>(
                        ".protyle-title__input, .protyle-title__rich .protyle-wysiwyg, .protyle-title__rich [contenteditable]",
                    )
                    ?.textContent?.trim() ?? "";

            return {
                element: titleElement,
                protyleElement,
                placement: "right",
                context: {
                    granularity: "document",
                    blockId: rootId,
                    rootId,
                    title: titleText,
                },
            };
        }

        // 2. Innermost matching Heading or NoteBlock (Callout / Blockquote only).
        const blockElement = element.closest<HTMLElement>(TARGET_BLOCK_SELECTOR);
        if (!blockElement || !protyleElement.contains(blockElement)) {
            return null;
        }

        const blockId = blockElement.dataset.nodeId;
        const blockType = blockElement.dataset.type;
        if (!blockId || !blockType) {
            return null;
        }

        const rootId = this.resolveRootIdFromProtyle(protyleElement) || blockId;

        if (blockType === "NodeHeading") {
            const headingLevel = parseHeadingLevel(blockElement.dataset.subtype) ?? 1;
            const parentId =
                blockElement.parentElement?.closest<HTMLElement>("[data-node-id]")?.dataset
                    .nodeId || rootId;

            return {
                element: blockElement,
                protyleElement,
                placement: "right",
                context: {
                    granularity: "section",
                    blockId,
                    rootId,
                    parentId,
                    headingLevel,
                },
            };
        }

        if (blockType === "NodeCallout" || blockType === "NodeBlockquote") {
            const noteBlockKind: NoteBlockKind =
                blockType === "NodeCallout" ? "callout" : "blockquote";

            return {
                element: blockElement,
                protyleElement,
                placement: "top-right",
                context: {
                    granularity: "block",
                    blockId,
                    rootId,
                    noteBlockKind,
                },
            };
        }

        return null;
    }

    private resolveRootIdFromProtyle(protyleElement: HTMLElement): string | undefined {
        const cached = this.protyleRootIds.get(protyleElement);
        if (cached) {
            return cached;
        }
        const titleRootId = protyleElement.querySelector<HTMLElement>(".protyle-title")?.dataset
            .nodeId;
        if (titleRootId) {
            this.protyleRootIds.set(protyleElement, titleRootId);
            return titleRootId;
        }
        const wysiwygRootId = protyleElement.querySelector<HTMLElement>(
            ".protyle-content > .protyle-wysiwyg",
        )?.dataset.docId;
        return wysiwygRootId;
    }

    private computePosition(match: TrackedMatch): OverlayPosition | null {
        const container =
            match.protyleElement.querySelector<HTMLElement>(".protyle-content") ??
            match.protyleElement;
        const clipRect = container.getBoundingClientRect();
        const rect = match.element.getBoundingClientRect();

        if (
            rect.width <= 0 ||
            rect.height <= 0 ||
            clipRect.width <= 0 ||
            clipRect.height <= 0
        ) {
            return null;
        }

        // Unified right-rail horizontal coordinate: prefer placing outside the block's
        // right margin (`rect.right + 6px`) so text is never occluded; fall back inside
        // the scroll viewport right edge on narrow split-panes or mobile screens.
        const maxLeft = clipRect.right - BUTTON_SIZE - VIEWPORT_EDGE_PAD;
        const preferredOuterLeft = rect.right + OUTER_RIGHT_GAP;
        const left = Math.round(
            preferredOuterLeft <= maxLeft
                ? preferredOuterLeft
                : Math.max(clipRect.left + 4, maxLeft),
        );

        if (left < clipRect.left + 4 || left + BUTTON_SIZE > clipRect.right - 2) {
            return null;
        }

        const anchor = this.resolveVerticalAnchorSpan(match);
        const top = computeVerticalButtonTop({
            anchor,
            blockTop: rect.top,
            blockBottom: rect.bottom,
            clipTop: clipRect.top,
            clipBottom: clipRect.bottom,
            buttonSize: BUTTON_SIZE,
            stickyTopGap: 4,
            allowStickyClamp: match.placement === "top-right",
        });

        if (top === null) {
            return null;
        }

        return { left, top };
    }

    /**
     * Resolve the exact first-line visual box (top + height) used to align the
     * floating button's vertical center with SiYuan's left indicator and first line.
     */
    private resolveVerticalAnchorSpan(match: TrackedMatch): VerticalAnchorSpan {
        if (match.context.granularity === "document") {
            const textHost =
                match.element.querySelector<HTMLElement>(
                    ".protyle-title__input, .protyle-title__rich .protyle-wysiwyg [contenteditable], .protyle-title__rich .protyle-wysiwyg, .protyle-title__rich",
                ) ?? match.element;
            return this.measureFirstLineSpan(textHost);
        }

        if (match.context.granularity === "section") {
            const textHost =
                match.element.querySelector<HTMLElement>("[contenteditable]") ?? match.element;
            return this.measureFirstLineSpan(textHost);
        }

        if (match.context.noteBlockKind === "callout") {
            const calloutInfo =
                match.element.querySelector<HTMLElement>(":scope > .callout-info") ??
                match.element.querySelector<HTMLElement>(".callout-info");
            if (calloutInfo) {
                const infoRect = calloutInfo.getBoundingClientRect();
                if (infoRect.height > 0) {
                    return { top: infoRect.top, height: infoRect.height };
                }
            }
        }

        // Blockquote (or Callout fallback without `.callout-info`): anchor to the
        // first child block's real first-line visual box.
        const firstChildBlock = match.element.querySelector<HTMLElement>(":scope > [data-node-id]");
        if (firstChildBlock) {
            if (firstChildBlock.dataset.type === "NodeCallout") {
                const nestedInfo =
                    firstChildBlock.querySelector<HTMLElement>(":scope > .callout-info") ??
                    firstChildBlock.querySelector<HTMLElement>(".callout-info");
                if (nestedInfo) {
                    const infoRect = nestedInfo.getBoundingClientRect();
                    if (infoRect.height > 0) {
                        return { top: infoRect.top, height: infoRect.height };
                    }
                }
            }
            const firstEditable =
                firstChildBlock.querySelector<HTMLElement>("[contenteditable]") ?? firstChildBlock;
            return this.measureFirstLineSpan(firstEditable);
        }

        return this.measureFirstLineSpan(match.element);
    }

    /**
     * Measure the real first-line visual bounding box of `element` using
     * `Range.getClientRects()` on the first visible text node, falling back to
     * `paddingTop + computed lineHeight` when the element has no text nodes.
     */
    private measureFirstLineSpan(element: HTMLElement): VerticalAnchorSpan {
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        let node = walker.nextNode();

        while (node) {
            const rawText = node.textContent ?? "";
            const firstVisibleIndex = rawText.search(/[^\s\u200b\u200c\u200d\ufeff]/);
            if (firstVisibleIndex !== -1) {
                const range = document.createRange();
                range.setStart(node, firstVisibleIndex);
                range.setEnd(node, Math.min(rawText.length, firstVisibleIndex + 1));
                const rects = range.getClientRects();
                for (let i = 0; i < rects.length; i += 1) {
                    const rect = rects[i];
                    if (rect.height > 0 && rect.width > 0) {
                        return { top: rect.top, height: rect.height };
                    }
                }
            }
            node = walker.nextNode();
        }

        // Fallback for empty title/heading placeholders or non-text first blocks:
        // use container top + paddingTop + computed lineHeight.
        const box = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        const paddingTop = Number.parseFloat(style.paddingTop) || 0;
        const paddingBottom = Number.parseFloat(style.paddingBottom) || 0;
        const fontSize = Number.parseFloat(style.fontSize) || 16;
        const parsedLineHeight = Number.parseFloat(style.lineHeight);
        const lineHeight = Number.isFinite(parsedLineHeight)
            ? parsedLineHeight
            : fontSize * 1.4;
        const innerHeight = Math.max(0, box.height - paddingTop - paddingBottom);
        const effectiveHeight =
            innerHeight > 0 ? Math.min(innerHeight, lineHeight) : Math.max(1, lineHeight);

        return {
            top: box.top + paddingTop,
            height: effectiveHeight,
        };
    }

    private emitTarget(next: ActiveHoverTarget): void {
        const prev = this.currentTarget;
        if (
            prev &&
            prev.blockId === next.blockId &&
            prev.granularity === next.granularity &&
            prev.placement === next.placement &&
            prev.position.left === next.position.left &&
            prev.position.top === next.position.top &&
            prev.title === next.title
        ) {
            return;
        }

        this.currentTarget = next;
        this.onTargetChange(next);
    }
}
