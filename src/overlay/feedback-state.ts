import type {
    ActiveHoverTarget,
    CopyButtonStatus,
    CopyTargetContext,
    OverlayViewState,
} from "../types/index.d.ts";

export function getTargetKey(
    target: Pick<CopyTargetContext, "granularity" | "blockId"> | null | undefined,
): string | null {
    return target ? `${target.granularity}:${target.blockId}` : null;
}

export interface FeedbackControllerOptions {
    feedbackDurationMs?: number;
    onChange: (state: OverlayViewState) => void;
    scheduleTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
    clearTimer?: (handle: ReturnType<typeof setTimeout>) => void;
}

/**
 * Lock-free, target-scoped overlay feedback state machine.
 *
 * - Never blocks hover hiding or switching to another target.
 * - Immediately clears `copied`/`error` visual state whenever the hovered target
 *   changes or leaves to empty space.
 * - Uses a monotonic request generation counter (`requestSeq`) + `targetKey`
 *   ownership check so stale async completions can never bleed into a newer target.
 */
export class OverlayFeedbackController {
    private readonly feedbackDurationMs: number;
    private readonly onChange: (state: OverlayViewState) => void;
    private readonly scheduleTimer: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
    private readonly clearTimer: (handle: ReturnType<typeof setTimeout>) => void;

    private activeTarget: ActiveHoverTarget | null = null;
    private activeTargetKey: string | null = null;
    private copyingTargetKey: string | null = null;
    private copiedTargetKey: string | null = null;
    private errorTargetKey: string | null = null;
    private requestSeq = 0;
    private feedbackTimer: ReturnType<typeof setTimeout> | null = null;
    private lastState: OverlayViewState = { target: null, status: "idle" };

    constructor(options: FeedbackControllerOptions) {
        this.feedbackDurationMs = options.feedbackDurationMs ?? 1000;
        this.onChange = options.onChange;
        this.scheduleTimer = options.scheduleTimer ?? ((fn, ms) => setTimeout(fn, ms));
        this.clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle));
    }

    getState(): OverlayViewState {
        return this.lastState;
    }

    setHoverTarget(nextTarget: ActiveHoverTarget | null): void {
        const nextKey = getTargetKey(nextTarget);
        const switched = nextKey !== this.activeTargetKey;

        this.activeTarget = nextTarget;
        this.activeTargetKey = nextKey;

        if (switched) {
            this.cancelFeedbackTimer();
            this.copiedTargetKey = null;
            this.errorTargetKey = null;
            if (this.copyingTargetKey !== nextKey) {
                this.copyingTargetKey = null;
            }
        }

        this.emit();
    }

    beginCopy(target: Pick<CopyTargetContext, "granularity" | "blockId">): {
        seq: number;
        targetKey: string;
    } {
        const targetKey = getTargetKey(target)!;
        this.requestSeq += 1;
        const seq = this.requestSeq;

        this.cancelFeedbackTimer();
        this.copiedTargetKey = null;
        this.errorTargetKey = null;
        this.copyingTargetKey = targetKey;
        this.emit();

        return { seq, targetKey };
    }

    completeCopy(
        seq: number,
        targetKey: string,
        outcome: "copied" | "empty" | "error",
    ): boolean {
        if (seq !== this.requestSeq) {
            return false;
        }

        if (this.copyingTargetKey === targetKey) {
            this.copyingTargetKey = null;
        }

        // User already moved away to another block or blank space: do not bleed status.
        if (this.activeTargetKey !== targetKey) {
            this.emit();
            return false;
        }

        if (outcome === "copied") {
            this.copiedTargetKey = targetKey;
            this.errorTargetKey = null;
            this.emit();
            this.armResetTimer(seq, targetKey);
            return true;
        }

        if (outcome === "error") {
            this.copiedTargetKey = null;
            this.errorTargetKey = targetKey;
            this.emit();
            this.armResetTimer(seq, targetKey);
            return true;
        }

        this.copiedTargetKey = null;
        this.errorTargetKey = null;
        this.emit();
        return true;
    }

    dispose(): void {
        this.cancelFeedbackTimer();
        this.requestSeq += 1;
        this.activeTarget = null;
        this.activeTargetKey = null;
        this.copyingTargetKey = null;
        this.copiedTargetKey = null;
        this.errorTargetKey = null;
        this.lastState = { target: null, status: "idle" };
    }

    private computeStatus(): CopyButtonStatus {
        if (!this.activeTargetKey) {
            return "idle";
        }
        if (this.copyingTargetKey === this.activeTargetKey) {
            return "copying";
        }
        if (this.copiedTargetKey === this.activeTargetKey) {
            return "copied";
        }
        if (this.errorTargetKey === this.activeTargetKey) {
            return "error";
        }
        return "idle";
    }

    private armResetTimer(seq: number, targetKey: string): void {
        this.cancelFeedbackTimer();
        this.feedbackTimer = this.scheduleTimer(() => {
            this.feedbackTimer = null;
            if (seq !== this.requestSeq || this.activeTargetKey !== targetKey) {
                return;
            }
            if (this.copiedTargetKey === targetKey || this.errorTargetKey === targetKey) {
                this.copiedTargetKey = null;
                this.errorTargetKey = null;
                this.emit();
            }
        }, this.feedbackDurationMs);
    }

    private cancelFeedbackTimer(): void {
        if (this.feedbackTimer !== null) {
            this.clearTimer(this.feedbackTimer);
            this.feedbackTimer = null;
        }
    }

    private emit(): void {
        const next: OverlayViewState = {
            target: this.activeTarget,
            status: this.computeStatus(),
        };
        this.lastState = next;
        this.onChange(next);
    }
}
