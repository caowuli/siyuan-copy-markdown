import { Plugin, showMessage } from "siyuan";
import type { IProtyle } from "siyuan";
import { mount, unmount } from "svelte";
import "./index.scss";

import { siyuanKernelApi } from "./core/api.ts";
import { writeTextToClipboard } from "./core/clipboard.ts";
import { extractMarkdownForTarget } from "./core/extractor.ts";
import CopyOverlay from "./overlay/CopyOverlay.svelte";
import { OverlayFeedbackController } from "./overlay/feedback-state.ts";
import { HoverTracker } from "./overlay/hover-tracker.ts";
import type {
    ActiveHoverTarget,
    CopyModifierState,
    OverlayViewState,
    PluginI18n,
} from "./types/index.d.ts";

const OVERLAY_ATTR = "data-scm-plugin";
const FEEDBACK_DURATION_MS = 1000;

const DEFAULT_I18N: PluginI18n = {
    pluginName: "Copy Markdown",
    copyDocument: "Copy document body as Markdown",
    copyDocumentTip: "Copy document body as Markdown (Alt+Click: include # Title)",
    copySection: "Copy section body as Markdown",
    copySectionTip: "Copy section body as Markdown (Alt+Click: include heading)",
    copyBlock: "Copy inner Markdown",
    copyBlockTip: "Copy inner Markdown (Alt+Click: keep callout/quote wrapper)",
    copied: "Copied as Markdown",
    copyEmpty: "Nothing to copy",
    copyFailed: "Failed to copy Markdown",
    settingsTitle: "Copy Markdown Settings",
};

export default class CopyMarkdownPlugin extends Plugin {
    private overlayHost: HTMLDivElement | null = null;
    private overlayComponent: Record<string, unknown> | null = null;
    private hoverTracker: HoverTracker | null = null;
    private feedbackController: OverlayFeedbackController | null = null;
    private readonly cleanups: Array<() => void> = [];
    private readonly stateListeners = new Set<(state: OverlayViewState) => void>();

    private overlayState: OverlayViewState = {
        target: null,
        status: "idle",
    };

    private readonly handleProtyleLoaded = ({
        detail,
    }: CustomEvent<{ protyle: IProtyle }>): void => {
        this.hoverTracker?.registerProtyle(detail?.protyle);
    };

    private readonly handleProtyleSwitched = ({
        detail,
    }: CustomEvent<{ protyle: IProtyle }>): void => {
        this.hoverTracker?.registerProtyle(detail?.protyle);
    };

    private readonly handleProtyleDestroyed = ({
        detail,
    }: CustomEvent<{ protyle: IProtyle }>): void => {
        this.hoverTracker?.unregisterProtyle(detail?.protyle);
    };

    async onload() {
        this.registerIcons();
        this.bindEventBus();
    }

    onLayoutReady() {
        this.mountOverlay();
    }

    onunload() {
        this.hoverTracker?.dispose();
        this.hoverTracker = null;

        this.feedbackController?.dispose();
        this.feedbackController = null;

        while (this.cleanups.length > 0) {
            const dispose = this.cleanups.pop();
            dispose?.();
        }

        if (this.overlayComponent) {
            unmount(this.overlayComponent);
            this.overlayComponent = null;
        }

        this.stateListeners.clear();
        this.overlayHost?.remove();
        this.overlayHost = null;
        this.overlayState = { target: null, status: "idle" };
    }

    private resolveI18n(): PluginI18n {
        const raw = (this.i18n ?? {}) as Partial<PluginI18n>;
        return {
            ...DEFAULT_I18N,
            ...raw,
        };
    }

    private registerIcons() {
        this.addIcons(`
<symbol id="iconScmCopy" viewBox="0 0 24 24">
    <path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="M9 9h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Z" />
    <path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="M5 15H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1" />
</symbol>
<symbol id="iconScmCheck" viewBox="0 0 24 24">
    <path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M20 6 9 17l-5-5" />
</symbol>`);
    }

    private bindEventBus() {
        this.eventBus.on("loaded-protyle-static", this.handleProtyleLoaded);
        this.eventBus.on("loaded-protyle-dynamic", this.handleProtyleLoaded);
        this.eventBus.on("switch-protyle", this.handleProtyleSwitched);
        this.eventBus.on("switch-protyle-mode", this.handleProtyleSwitched);
        this.eventBus.on("destroy-protyle", this.handleProtyleDestroyed);

        this.cleanups.push(() => {
            this.eventBus.off("loaded-protyle-static", this.handleProtyleLoaded);
            this.eventBus.off("loaded-protyle-dynamic", this.handleProtyleLoaded);
            this.eventBus.off("switch-protyle", this.handleProtyleSwitched);
            this.eventBus.off("switch-protyle-mode", this.handleProtyleSwitched);
            this.eventBus.off("destroy-protyle", this.handleProtyleDestroyed);
        });
    }

    private mountOverlay() {
        if (this.overlayHost) {
            return;
        }

        const host = document.createElement("div");
        host.className = "scm-overlay-root";
        host.setAttribute(OVERLAY_ATTR, this.name);
        document.body.appendChild(host);
        this.overlayHost = host;

        const feedback = new OverlayFeedbackController({
            feedbackDurationMs: FEEDBACK_DURATION_MS,
            onChange: (next) => {
                this.setOverlayState(next);
            },
        });
        this.feedbackController = feedback;

        const tracker = new HoverTracker({
            onTargetChange: (target) => {
                this.feedbackController?.setHoverTarget(target);
            },
        });
        this.hoverTracker = tracker;

        this.overlayComponent = mount(CopyOverlay, {
            renderer: undefined,
            target: host,
            props: {
                i18n: this.resolveI18n(),
                subscribe: (listener: (state: OverlayViewState) => void) => {
                    this.stateListeners.add(listener);
                    listener(this.overlayState);
                    return () => {
                        this.stateListeners.delete(listener);
                    };
                },
                onCopy: (target: ActiveHoverTarget, modifiers: CopyModifierState) => {
                    void this.executeCopy(target, modifiers);
                },
                onPointerEnter: (event: PointerEvent) => {
                    this.hoverTracker?.notifyOverlayPointerEnter(event);
                },
                onPointerLeave: (event: PointerEvent) => {
                    this.hoverTracker?.notifyOverlayPointerLeave(event);
                },
            },
        }) as Record<string, unknown>;
    }

    private setOverlayState(next: OverlayViewState) {
        this.overlayState = next;
        for (const listener of this.stateListeners) {
            listener(next);
        }
    }

    private async executeCopy(target: ActiveHoverTarget, modifiers: CopyModifierState) {
        const controller = this.feedbackController;
        if (!controller) {
            return;
        }

        const i18n = this.resolveI18n();
        const { seq, targetKey } = controller.beginCopy(target);

        try {
            const markdown = await extractMarkdownForTarget(siyuanKernelApi, target, modifiers);
            if (!markdown.trim()) {
                controller.completeCopy(seq, targetKey, "empty");
                showMessage(i18n.copyEmpty, 2000, "info");
                return;
            }

            await writeTextToClipboard(markdown);
            const applied = controller.completeCopy(seq, targetKey, "copied");
            if (applied) {
                this.dismissStaleTooltip();
            }
        } catch (error) {
            console.error("[siyuan-copy-markdown] Copy failed:", error);
            controller.completeCopy(seq, targetKey, "error");
            const detail = error instanceof Error && error.message ? `: ${error.message}` : "";
            showMessage(`${i18n.copyFailed}${detail}`, 3500, "error");
        }
    }

    private dismissStaleTooltip() {
        // SiYuan's global #tooltip only refreshes aria-label on mouseover; hide it on
        // click so stale pre-copy instructions don't linger beside the green ✓ icon.
        const tooltipEl = document.getElementById("tooltip");
        if (tooltipEl) {
            tooltipEl.classList.add("fn__none");
        }
    }
}
