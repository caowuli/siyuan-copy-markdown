/**
 * Write plain text Markdown to the system clipboard using the modern Clipboard API,
 * falling back to a detached textarea + execCommand("copy") if needed.
 */
export async function writeTextToClipboard(text: string): Promise<void> {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        try {
            await navigator.clipboard.writeText(text);
            return;
        } catch {
            // Fall through to legacy textarea fallback (e.g. non-secure context or Electron focus quirk).
        }
    }

    if (typeof document === "undefined") {
        throw new Error("Clipboard API unavailable in current environment");
    }

    const activeElement = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const selection = document.getSelection();
    const savedRanges: Range[] = [];
    if (selection) {
        for (let i = 0; i < selection.rangeCount; i += 1) {
            savedRanges.push(selection.getRangeAt(i).cloneRange());
        }
    }

    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.top = "-9999px";
    textarea.style.left = "-9999px";
    textarea.style.opacity = "0";
    textarea.style.pointerEvents = "none";

    document.body.appendChild(textarea);

    try {
        textarea.focus({ preventScroll: true });
        textarea.select();
        textarea.setSelectionRange(0, textarea.value.length);

        const copied = document.execCommand("copy");
        if (!copied) {
            throw new Error("document.execCommand('copy') returned false");
        }
    } finally {
        textarea.remove();
        if (selection) {
            selection.removeAllRanges();
            for (const range of savedRanges) {
                selection.addRange(range);
            }
        }
        activeElement?.focus({ preventScroll: true });
    }
}
