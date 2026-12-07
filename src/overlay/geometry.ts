export interface Point {
    x: number;
    y: number;
}

export interface RectBox {
    left: number;
    top: number;
    right: number;
    bottom: number;
}

export interface BridgeCorridorOptions {
    padY?: number;
    padOuterX?: number;
    overlapTargetX?: number;
}

export interface RightRailProjectionParams {
    clientX: number;
    contentLeft: number;
    contentRight: number;
    clipRight: number;
    buttonSize: number;
    outerRightGap: number;
    extraMarginRight?: number;
    insetIntoContent?: number;
}

export interface VerticalAnchorSpan {
    top: number;
    height: number;
}

export interface VerticalButtonTopParams {
    anchor: VerticalAnchorSpan;
    blockTop: number;
    blockBottom: number;
    clipTop: number;
    clipBottom: number;
    buttonSize: number;
    stickyTopGap?: number;
    allowStickyClamp: boolean;
}

export function isPointInRect(point: Point, rect: RectBox): boolean {
    return (
        point.x >= rect.left &&
        point.x <= rect.right &&
        point.y >= rect.top &&
        point.y <= rect.bottom
    );
}

export function expandRect(rect: RectBox, padX: number, padY: number = padX): RectBox {
    return {
        left: rect.left - padX,
        top: rect.top - padY,
        right: rect.right + padX,
        bottom: rect.bottom + padY,
    };
}

/**
 * Narrow rectangular corridor bridging the target block's right edge and the
 * floating right-rail button (including a small tolerance around the button).
 * Keeps hover alive while sliding straight across the 6px gap, while dropping
 * immediately if the pointer leaves above, below, or away from the corridor.
 */
export function isPointInBridgeCorridor(
    point: Point,
    targetRect: RectBox,
    buttonRect: RectBox,
    options: BridgeCorridorOptions = {},
): boolean {
    const padY = options.padY ?? 6;
    const padOuterX = options.padOuterX ?? 6;
    const overlapTargetX = options.overlapTargetX ?? 4;

    const corridor: RectBox = {
        left: Math.min(targetRect.right, buttonRect.left) - overlapTargetX,
        right: Math.max(targetRect.right, buttonRect.right) + padOuterX,
        top: buttonRect.top - padY,
        bottom: buttonRect.bottom + padY,
    };

    return isPointInRect(point, corridor);
}

function cross(o: Point, a: Point, b: Point): number {
    return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

export function isPointInTriangle(p: Point, a: Point, b: Point, c: Point): boolean {
    const d1 = cross(p, a, b);
    const d2 = cross(p, b, c);
    const d3 = cross(p, c, a);

    const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
    const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
    return !(hasNeg && hasPos);
}

function squaredDistance(a: Point, b: Point): number {
    const dx = a.x - b.x;
    const dy = a.y - b.y;
    return dx * dx + dy * dy;
}

/**
 * Safe Triangle (intent cone) test:
 * The convex hull of apex `anchor` and an axis-aligned rectangle `R` is exactly
 * `R ∪ Triangle(anchor, TL, BR) ∪ Triangle(anchor, TR, BL)`.
 *
 * Returns true only when `point` lies inside that intent cone AND (when `prevPoint`
 * is provided) the pointer is not moving away from the button center.
 */
export function isPointInSafeTriangle(
    point: Point,
    anchor: Point,
    buttonRect: RectBox,
    prevPoint?: Point | null,
    pad = 6,
): boolean {
    const padded = expandRect(buttonRect, pad, pad);
    if (isPointInRect(point, padded)) {
        return true;
    }

    const tl: Point = { x: padded.left, y: padded.top };
    const tr: Point = { x: padded.right, y: padded.top };
    const br: Point = { x: padded.right, y: padded.bottom };
    const bl: Point = { x: padded.left, y: padded.bottom };

    const inHull =
        isPointInTriangle(point, anchor, tl, br) || isPointInTriangle(point, anchor, tr, bl);
    if (!inHull) {
        return false;
    }

    if (prevPoint) {
        const center: Point = {
            x: (buttonRect.left + buttonRect.right) / 2,
            y: (buttonRect.top + buttonRect.bottom) / 2,
        };
        const currDist = Math.sqrt(squaredDistance(point, center));
        const prevDist = Math.sqrt(squaredDistance(prevPoint, center));
        // Reject motion clearly retreating away from the floating button.
        if (currDist > prevDist + 2) {
            return false;
        }
    }

    return true;
}

/**
 * Compute the projected X coordinate inside the content column when the pointer
 * is sliding vertically along the right outer rail (blank right margin of Protyle).
 * Returns `null` if `clientX` is outside the right-rail activation strip.
 */
export function computeRightRailProjectionX(params: RightRailProjectionParams): number | null {
    const extraMarginRight = params.extraMarginRight ?? 24;
    const insetIntoContent = params.insetIntoContent ?? 16;

    if (params.contentRight <= params.contentLeft + 8) {
        return null;
    }

    const railMinX = params.contentRight - 2;
    const railMaxX = Math.min(
        params.clipRight,
        params.contentRight + params.outerRightGap + params.buttonSize + extraMarginRight,
    );

    if (params.clientX < railMinX || params.clientX > railMaxX) {
        return null;
    }

    return Math.max(params.contentLeft + 8, params.contentRight - insetIntoContent);
}

/**
 * Compute the optically centered top coordinate for the floating button aligned
 * to the target's real first-line visual center (`anchor.top + anchor.height / 2`).
 *
 * For tall container blocks (`allowStickyClamp: true`, i.e. Callout / Blockquote),
 * follows the first line strictly while visible and clamps smoothly to
 * `clipTop + stickyTopGap` only when the first line scrolls above the viewport top
 * while the block body remains visible.
 */
export function computeVerticalButtonTop(params: VerticalButtonTopParams): number | null {
    const {
        anchor,
        blockTop,
        blockBottom,
        clipTop,
        clipBottom,
        buttonSize,
        allowStickyClamp,
    } = params;
    const stickyTopGap = params.stickyTopGap ?? 4;

    if (anchor.height <= 0 || clipBottom <= clipTop) {
        return null;
    }

    const centeredTop = anchor.top + anchor.height / 2 - buttonSize / 2;

    if (!allowStickyClamp) {
        if (centeredTop + buttonSize < clipTop + 2 || centeredTop > clipBottom - 2) {
            return null;
        }
        return Math.round(centeredTop);
    }

    const stickyMinTop = clipTop + stickyTopGap;
    if (blockBottom < stickyMinTop + buttonSize || blockTop > clipBottom - 8) {
        return null;
    }

    const clampedTop = Math.max(centeredTop, stickyMinTop);
    if (clampedTop + buttonSize > clipBottom - 2) {
        return null;
    }

    return Math.round(clampedTop);
}

