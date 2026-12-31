# Design system

A modern analytics-dashboard look (Google Analytics is the benchmark): a cool grey canvas, white cards
with a soft edge, a deep teal sidebar with icons, and a small set of colours that each mean something.
Figtree for text, Geist Mono only for SKUs and batch codes. Tokens live in `src/app/globals.css`.

## What we don't do
No gradients, no purple, no lime, no mono caps labels, no all caps, no rows of identical feature cards (summary figures are the exception), no
centred page copy. Sentence case everywhere. Coral is never small text.

## Type
- Figtree variable for everything read as text; Geist Mono for SKUs and batch codes (and the slider's
  key hints). Both bundled in `src/app/fonts` (SIL OFL, `OFL-figtree.txt`, `OFL-geist.txt`).
- Page titles 700 with -0.02em; section and card heads 600 to 700; body 400/500; tabular figures.
- Scale: 12 small · 13 meta · 14 table · 15 body · 17 section · 28 page title (24 phone) · 36 figure
  (30 phone) · 56 login claim.

## Colour
| Token | Value | Use | Contrast |
|---|---|---|---|
| `--color-ink` | #16202a | text | 16.5 on white |
| `--color-ink-muted` | #52606d | context lines, labels | 6.4 on white, 5.9 on canvas |
| `--color-accent` (`-hover`) | #0f6b66 (#0b5550) | brand: links, primary buttons, focus, current page | 6.4 on white |
| `--color-side`, `--color-side-ink` | #0c3b39, #c4dcda | sidebar, clerk header, login hero | 8.6 |
| `--color-coral`, `--tint-coral` | #d4583a, #fdeae4 | highlights: current nav icon, wordmark dot, recall search edge | 4.0 on white (marks only) |
| `--color-amber`, `--color-ticket` | #f2a81d, #ffe2a6 | needs action: review count, Low tag, action figure | ink on both above 8 |
| `--color-warning` | #8a5a00 | warning text | 5.9 on white |
| `--color-recall`, `--tint-recall` | #c0261d, #fcebe9 | recall, destructive, errors | 5.9 on white |
| `--color-chart-1` to `-5` | #0f6b66 teal, #d4583a coral, #b4740e amber, #64748b slate, #5b8def blue | chart series | each 3:1 or better on white |
| `--color-canvas`, `--color-surface-quiet` | #f4f6f8 | page ground, table header strip, bar tracks | |
| `--color-hairline` | #e1e7ec | card edges, row rules (decorative) | |
| `--color-control-border` | #7c8a96 | input and button borders | 3.5 on white |
| `--tint-accent` | #e2f1ef | selected rows, hover, current branch | |

## Structure
- Cards (`.panel`): white, hairline, 16px radius, soft shadow (`--shadow-panel`), 16px padding. Empty
  states are a dashed card on the canvas.
- Tables sit in cards: quiet header strip with rounded ends, hairline rows, numbers right-aligned.
- Status tags (`.pill`): fully rounded. In stock is teal on tint; Low is ink on amber; Out of stock is white on ink; recalled is white on red.
- Banners: white with a teal left edge; errors use the recall tint and edge.
- Controls 8px radius, 44px minimum target.
- Summary cards (`components/Stats.tsx`): icon chip, label, figure, one line of context.
- Icons and product thumbnails: `.icon[data-icon]` masks in `globals.css`; each category keeps one colour.
- Stock-level bar: the reorder point sits at the halfway tick (`lib/stockLevel.ts`).

## Sidebar (manager)
A 244px sticky deep teal sidebar: wordmark, nav with an icon per route, then who is signed in and sign
out. Icons are CSS masks in `shell.module.css`, keyed by `href`, so a new route needs one rule and link
names stay plain text; a dot pulses while a page loads. The current page is a white block with teal text
and a coral icon
(`aria-current` names it). The Stocktakes count is an amber badge. Below 1024px it becomes a top bar and
the nav scrolls sideways.

## Top bar (manager)
A slim white bar: product search (plain GET to `/stock?q=`) and the demo-data notice. The sidebar colour
runs the full page height behind the sticky nav.

## Clerk phone
The same language in a phone frame (440px, 28px radius on desktop) with a teal header. The primary
button is teal, 56px tall. The current bottom tab is tinted teal with a top bar.

## Login
Left, deep teal: the claim, three points with coral, teal and amber icons, and a white card listing the
real branch names to check for batch B-4471. Right, on the canvas: the two roles, Manager filled teal
(the main path) and Clerk white.

## Motion
One authored motion: the figures count to new values (150 ms ease-out). Hover transitions and the
skeleton shimmer sit inside `prefers-reduced-motion: no-preference`.

## Spacing
4px base: 4 / 8 / 12 / 16 / 24 / 32 / 48.

## Components
Table · SidePanel · Dialog (confirm, typed-confirm) · BottomSheet · Stepper · StatusPill (tag) ·
Toast · Skeleton · Banner · Slider · Switch (native `role="switch"` checkbox in its label, 44px target).

## Charts
Hand-made server SVG and HTML in `src/components/charts/`, no chart library and no client JS.
- Every chart is `role="img"` with a one-sentence `aria-label` that states the takeaway, plus a
  `<table class="sr-only">` sibling (never a child: `role="img"` hides children) with a caption and
  `th scope` headers. `.sr-only` tables use `table-layout: fixed` so they never widen the page.
- Series use `--color-chart-1` to `-5`; colour is never the only signal (arrow and sign, printed
  words, dash or hatch).

## Honest numbers
Counted or recorded figures are solid. Estimated figures (FIFO-attributed sales, expected stock) use a
dotted underline in muted ink, a tooltip and screen-reader text "estimated".

## Copy
Headings name the task or object with live context ("Recall · B-4471"). Utility language, no mood
copy, no exclamation marks.

## Accessibility
44px minimum targets; visible labels; native `<dialog>` for focus trapping and Esc; slider keys
←/→ one day, PgUp/PgDn one week, Home/End; polite live region for the number strip. No sideways page
scroll from 320px up.
