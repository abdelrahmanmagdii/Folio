---
title: Folio showcase
author: You
tags: [markdown, reader, local]
---

# Folio showcase

This page exercises everything the sda can render. Edit this file while it's open and the page **updates on save** — no refresh needed. Try the settings button in the top-right to change the theme, font, and width.

## Text formatting

Paragraphs read like a book: *italic*, **bold**, ***both***, ~~strikethrough~~, ==highlighted==, `inline code`, and [a link to the guide](guide/getting-started.md). Keyboard keys look like <kbd>⌘</kbd> + <kbd>K</kbd>. Footnote-style superscripts work too: E = mc<sup>2</sup>, H<sub>2</sub>O.

> Blockquotes sit quietly to the side, the way a good chat app shows quoted material.
> They can span several lines.

## Lists

1. Numbered items keep tidy markers
2. Nested lists indent cleanly
   - With bullets inside
   - And more bullets
     - Three levels deep
3. Back to the top level

- [x] Render GitHub-flavored Markdown
- [x] Live reload on save
- [ ] Make a cup of tea

## Code

```python
from dataclasses import dataclass

@dataclass
class Note:
    title: str
    words: int = 0

    def reading_time(self) -> float:
        """Minutes at 230 words per minute."""
        return round(self.words / 230, 1)

print(Note("Folio", 1840).reading_time())  # 8.0
```

```typescript
type Theme = "standard" | "paper" | "sepia" | "forest";

export function applyTheme(theme: Theme, dark = false): void {
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.mode = dark ? "dark" : "light";
}
```

```bash
# open any file or folder
folio ~/notes/today.md
```

```diff
- const width = 640;
+ const width = 720;
```

## Tables

| Feature        | Supported | Notes                          |
| -------------- | :-------: | ------------------------------ |
| Tables         | Yes       | Scroll sideways when too wide  |
| Math           | Yes       | KaTeX, `$inline$` and `$$block$$` |
| Diagrams       | Yes       | Mermaid code blocks            |
| Live reload    | Yes       | When opened with `folio`       |

## Math

Inline math like $e^{i\pi} + 1 = 0$ flows with the text, while a price like $5 or $10 stays as plain text.

$$
\int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi}
$$

## Diagrams

```mermaid
flowchart LR
  A[notes.md] -->|folio| B(Local server)
  B --> C{Browser}
  C --> D[Rendered page]
  A -. save .-> B
```

## Callouts

> [!NOTE]
> Useful information that people should know, even when skimming.

> [!TIP]
> Press <kbd>⌘</kbd> <kbd>K</kbd> to jump to any file in the folder.

> [!WARNING]
> Urgent info that needs attention.

> [!CAUTION]
> Advises about risks or negative outcomes.

## Images

![A placeholder banner](images/banner.svg)

<details>
<summary>Raw HTML details block</summary>

Hidden content appears when you open this.

</details>

---

That's everything. Happy reading.
