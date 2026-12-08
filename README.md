# Copy Markdown (`siyuan-copy-markdown`)

**English** | [简体中文](./README.zh-CN.md)

[![SiYuan Version](https://img.shields.io/badge/SiYuan-%3E%3D3.8.5-blue)](https://b3log.org/siyuan/)
[![GitHub Release](https://img.shields.io/github/v/release/caowuli/siyuan-copy-markdown)](https://github.com/caowuli/siyuan-copy-markdown/releases)
[![License: MIT](https://img.shields.io/github/license/caowuli/siyuan-copy-markdown)](./LICENSE)

> **Hover any document title, heading, callout, or blockquote and copy clean, paste-ready Markdown in one click.**

A lightweight productivity plugin for [SiYuan](https://b3log.org/siyuan/). When feeding notes to **AI Assistants / Coding Agents** or sharing and migrating excerpts to **Obsidian / GitHub / Typora / Slack / Lark**, skip the nested context menus, manual scroll-selection, and post-paste cleanup.

[Features](#features) · [Cleaning Rules](#clean-output-ready-to-paste-anywhere) · [Shortcuts](#shortcut-cheat-sheet) · [Installation](#installation) · [Compatibility & Privacy](#compatibility--privacy) · [Development](#development--contributing)

| Hover right rail: lightweight button & shortcut tooltip | Click to copy: instant `✓` feedback (~1s reset) |
| :---: | :---: |
| ![Hover tooltip](images/hover-tooltip.png) | ![Copied check feedback](images/copied-check.png) |

---

## Why Use It?

Taking notes in SiYuan is effortless, but copying structured content into external tools often introduces friction:

- **Too many clicks for a document or block**: The default flow requires locating the block gutter -> opening the menu -> Copy -> Copy as Markdown (or exporting from the top-right menu), which breaks flow when repeated dozens of times a day.
- **No native way to copy a heading section**: In SiYuan, headings and the paragraphs beneath them are sibling blocks, so copying a heading only copies **that single line**. Grabbing a whole section requires manual scroll-selection—easy to under- or over-select in long documents, and folded headings must be expanded first.
- **Raw Callout exports aren't clean**: Copying a prompt template or excerpt from a Callout often brings along the outer `> [!NOTE]` header, leading `> ` prefixes on every line, `{: id="..."}` IAL attributes, and `((block-id "anchor"))` reference syntax that must be stripped manually.

**`siyuan-copy-markdown` focuses on two things: effortless triggering (hover & click) and clean output (ready to paste).**

---

## Features

### Three Granularities with `Alt` Modifiers

The editor stays **clutter-free** at rest. A subtle copy button appears on the right outer rail only when your pointer hovers over a target (or glides down the right outer margin).

#### 1. Copy Entire Document (Document Title Row)

- **Default click**: **Body only** (omits the top `# Document Title`).
- **`Alt + Click`**: Prepends `# Document Title` + full document body (automatically deduplicated if the body already starts with the same H1 title).

![Document level copy](images/doc-title.png)

#### 2. Copy a Heading Section (Any `H1–H6`)

Hover any heading and click to extract everything underneath it down to the next heading of the same or higher level (or the end of its parent container). Even **folded sections** and unloaded portions of long documents are extracted intact.

- **Default click**: **Section body only** (excludes the current heading line itself).
- **`Alt + Click`**: Includes the **current heading line + all content underneath** (preserving heading levels).

![Heading section copy](images/heading-section.png)

#### 3. Copy Callouts & Blockquotes

The top-right outer rail button appears only on semantically bounded **Callouts** and **Blockquotes**—never cluttering regular paragraphs, lists, or tables, and staying clear of SiYuan's built-in code block copy button.

- **Default click**: **Unwraps the container**, stripping the outermost `> [!NOTE]` header and one layer of outer `> ` prefixes to output clean inner Markdown (ideal for pasting directly into AI chats or plain-text workflows).
- **`Alt + Click`**: **Keeps clean container syntax**, preserving `> [!TYPE]` and `> ` quote prefixes while stripping SiYuan IAL attributes and redundant default icons (e.g., `[!note] ✏️` -> `[!NOTE]`), ready to paste and render directly in **Obsidian, GitHub, Typora**, and other GFM / Callout-compatible Markdown editors *(note: GitHub Alerts only support titleless `NOTE`/`TIP`/`IMPORTANT`/`WARNING`/`CAUTION`, while custom titles render directly in Obsidian and other full Callout editors)*.

| Callout (Daylight Theme) | Blockquote (Midnight Theme) |
| :---: | :---: |
| ![Callout copy](images/callout-daylight.png) | ![Blockquote copy](images/blockquote-midnight.png) |

---

## Clean Output: Ready to Paste Anywhere

### Before & After: Copying a Prompt Template from a Callout

Suppose you store a reusable workflow prompt inside a SiYuan Callout:

**Raw Kramdown / uncleaned export:**

```text
> [!NOTE] 💡 Prompt 模板卡片
> ### 上下文：
>
> 项目文档：((20260101120000-abc1234 "接口设计规范"))
> {: id="20260101120000-abcdef1" updated="20260101120001"}
>
> ### 背景与目标：
>
> 请帮我梳理上述规范里的核心改动点。
```

**Default click result from `siyuan-copy-markdown`:**

```text
### 上下文：
项目文档：接口设计规范

### 背景与目标：
请帮我梳理上述规范里的核心改动点。
```

> **Want to preserve the container layout across Markdown tools?** Hold **`Alt + Click`** to copy clean, standard `> [!NOTE]` / `> ` syntax (without `{: id="..."}` attributes or redundant default icons like `💡`/`✏️`)—ready to paste and render directly in **Obsidian, GitHub, Typora**, and other GFM / Callout-compatible editors *(GitHub Alerts require omitting custom titles after `[!TYPE]`, whereas Obsidian renders custom titles directly)*.

### Built-in Cleaning Rules

- **Auto-unwrap Callout & Blockquote containers**: Strips the outermost `[!TYPE]` header line and one layer of outer `> ` prefix, compacting redundant blank lines after headings inside the block while keeping nested quotes and code blocks intact.
- **Strip SiYuan IAL attributes & zero-width characters**: Removes `{: id="..." updated="..."}` block/inline attributes and invisible characters without touching content inside code fences or inline code.
- **Convert block references & embeds to readable text**: Turns `((block-id "anchor"))` into plain anchor text and expands block embeds to their actual content so no dead SiYuan IDs leak out.
- **Tidy preserved wrappers (Obsidian / GitHub / Typora ready)**: When copying full documents, sections, or keeping Callout/Blockquote wrappers via `Alt + Click`, redundant default icons added by SiYuan export (e.g., `[!note] ✏️` -> `[!NOTE]`) and IAL attributes are stripped while custom titles and emojis remain intact—producing clean GFM / Callout syntax that renders directly on paste.
- **Whitespace & Frontmatter normalization**: Omits YAML Frontmatter by default, normalizes line endings, and collapses excess blank lines.

---

## Shortcut Cheat Sheet

One simple rule: **Default click grabs clean inner content; `Alt + Click` includes the outer heading or container wrapper.**

| Granularity | Default Left Click | `Alt + Click` |
| :--- | :--- | :--- |
| **Document** | Body only (without `# Document Title`) | `# Document Title` + full body |
| **Section** | Section body only (without current heading) | Current heading + all section content |
| **Block (Callout / Blockquote)** | Unwrapped inner Markdown | Preserves clean `> [!TYPE]` & `> ` syntax (renders directly in Obsidian / GitHub / Typora) |

---

## UI & Layout Details

- **Zero layout shift & zero editor DOM pollution**: Buttons render in a dedicated overlay layer and never inject nodes into `[contenteditable]`—**no text shifting, no dirty document state, and no Undo/Redo pollution**.
- **First-line optical alignment**: Even for large or multi-line wrapped headings, the button aligns cleanly to the visual center of the first line without obscuring trailing text.
- **Full environment support**: Works across light/dark themes, edit & read-only modes, split panes, and multiple tabs, leaving zero residue when disabled.

| Wrapped long heading (aligned to first line) | Folded heading (full copy without expanding) |
| :---: | :---: |
| ![Wrapped heading](images/heading-wrapped.png) | ![Folded heading](images/heading-folded.png) |

| Heading inside Callout (inner target priority) | Sticky top clamp while scrolling long Blockquote |
| :---: | :---: |
| ![Nested heading in Callout](images/nested-heading.png) | ![Sticky top scroll](images/sticky-top-scroll.png) |

---

## Installation

### Option 1: SiYuan Marketplace (Recommended)

Open `Settings -> Marketplace -> Plugins` in SiYuan, search for **Copy Markdown** or **一键复制 Markdown**, then click **Install** and enable the plugin.

### Option 2: Manual Installation

1. Download the latest `package.zip` from [GitHub Releases](https://github.com/caowuli/siyuan-copy-markdown/releases).
2. Extract it into `{Your SiYuan Workspace}/data/plugins/siyuan-copy-markdown/`.
3. Restart or reload SiYuan, then enable the plugin under `Settings -> Marketplace -> Downloaded`.

---

## Compatibility & Privacy

- **Minimum SiYuan version**: `v3.8.5`
- **Supported environments**: Desktop (`windows`, `linux`, `darwin`), Mobile (`ios`, `android`, `harmony`), Docker, and Browser modes (`desktop`, `mobile`, `browser-desktop`, `browser-mobile`, `desktop-window`). Disabled on published static sites (`disabledInPublish: true`).
- **Local-only & privacy-first**: All extraction and cleaning happen locally via SiYuan's built-in kernel API and browser clipboard. The plugin makes no external network requests and collects no telemetry.

---

## Development & Contributing

### Prerequisites

- Node.js `>=24.0.0`
- `pnpm`

### Common Commands

```bash
# Install dependencies
pnpm install

# Type-check & Svelte check
pnpm run check

# Build production bundle & package.zip
pnpm run build

# Link dev output to an isolated SiYuan test workspace & watch
pnpm run make-link
pnpm run dev
```

Bug reports, feature ideas, and pull requests are welcome via [GitHub Issues](https://github.com/caowuli/siyuan-copy-markdown/issues) and [Pull Requests](https://github.com/caowuli/siyuan-copy-markdown/pulls).

---

## License

[MIT](./LICENSE) © 2026 [Caowuli](https://github.com/caowuli)
