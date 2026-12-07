<script lang="ts">
    import type {
        ActiveHoverTarget,
        CopyModifierState,
        OverlayViewState,
        PluginI18n,
    } from "../types/index.d.ts";

    interface Props {
        i18n: PluginI18n;
        subscribe: (listener: (state: OverlayViewState) => void) => () => void;
        onCopy: (target: ActiveHoverTarget, modifiers: CopyModifierState) => void;
        onPointerEnter: (event: PointerEvent) => void;
        onPointerLeave: (event: PointerEvent) => void;
    }

    let { i18n, subscribe, onCopy, onPointerEnter, onPointerLeave }: Props = $props();

    let viewState = $state<OverlayViewState>({
        target: null,
        status: "idle",
    });

    $effect(() => {
        return subscribe((next) => {
            viewState = next;
        });
    });

    const tooltip = $derived.by(() => {
        const target = viewState.target;
        if (!target) {
            return "";
        }
        if (viewState.status === "copied") {
            return i18n.copied;
        }
        if (target.granularity === "document") {
            return i18n.copyDocumentTip;
        }
        if (target.granularity === "section") {
            return i18n.copySectionTip;
        }
        return i18n.copyBlockTip;
    });

    const iconHref = $derived(viewState.status === "copied" ? "#iconScmCheck" : "#iconScmCopy");

    function handleMouseDown(event: MouseEvent) {
        // Prevent stealing focus or collapsing the active editor caret/selection.
        event.preventDefault();
        event.stopPropagation();
    }

    function handleClick(event: MouseEvent) {
        event.preventDefault();
        event.stopPropagation();
        const target = viewState.target;
        if (!target || viewState.status === "copying") {
            return;
        }
        onCopy(target, {
            altKey: event.altKey,
        });
    }
</script>

{#if viewState.target}
    {#key `${viewState.target.granularity}:${viewState.target.blockId}`}
        <button
            type="button"
            class="scm-copy-btn ariaLabel"
            class:scm-copy-btn--copied={viewState.status === "copied"}
            class:scm-copy-btn--copying={viewState.status === "copying"}
            class:scm-copy-btn--block={viewState.target.placement === "top-right"}
            style:left="{viewState.target.position.left}px"
            style:top="{viewState.target.position.top}px"
            aria-label={tooltip}
            data-position="west"
            onpointerenter={onPointerEnter}
            onpointerleave={onPointerLeave}
            onmousedown={handleMouseDown}
            onclick={handleClick}
        >
            <svg class="scm-copy-btn__icon" aria-hidden="true">
                <use xlink:href={iconHref}></use>
            </svg>
        </button>
    {/key}
{/if}
