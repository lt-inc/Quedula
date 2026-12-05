# Design: Quedula

The locked system. Every page reads this first and pages share it. Change it on purpose; the file is the rule.
Built with the Hallmark skill (github.com/Nutlope/hallmark), redesign: full. It replaces the earlier HashiCorp-inspired system.

## System
- Genre: atmospheric
- Shape of the first page: app screen (the landing page is the one marketing page)
- Theme: Midnight (dealt 1/3)
- Axes: dark/grotesk-sans/cool · posture: committed

A cold, calm night instrument: deep midnight blue to every edge, cool white ink, Unbounded at 300 for heads
like titles on a film, Onest for reading, surfaces cut square in steps of lighter blue, one azure signal.

## Tokens
`fe/src/styles/tokens.css` is the source of truth; `fe/tailwind.config.ts` turns every role into a utility.
```css
:root {
  --color-paper: oklch(14% 0.048 264);  --color-paper-2: oklch(18.5% 0.052 264);  --color-paper-3: oklch(23% 0.055 264);
  --color-ink: oklch(95% 0.016 250);  --color-ink-2: oklch(88% 0.05 245);  --color-muted: oklch(73% 0.04 256);
  --color-rule: oklch(29% 0.058 264);  --color-rule-2: oklch(40% 0.06 262);
  --color-accent: oklch(80% 0.11 230);  --color-accent-2: oklch(58% 0.1 236);  --color-accent-ink: oklch(16% 0.05 264);
  --color-focus: oklch(84% 0.12 228);  --color-error / --color-success / --color-warning for states only;
  --font-display: "Unbounded", ui-sans-serif, system-ui, sans-serif;  --font-body: "Onest", ui-sans-serif, system-ui, sans-serif;
  --radius-card: 0;  --radius-pill: 0;  --rule-hair: 1px;  --shadow-card: 0 24px 48px -24px oklch(6% 0.04 264 / 0.7);
}
```
Utilities: `bg-paper | bg-paper-2 | bg-paper-3`, `text-ink | text-ink-2 | text-muted`, `border-rule | border-rule-2`,
`bg-accent text-accent-ink`, `text-error | text-success | text-warning`, `shadow-card`, `duration-micro | short`, `ease-out`,
`text-display` (page title), `text-hero` (landing only), `text-figure` + `.fig` (a count that is the point), `z-modal | toast | tooltip`.
The type scale is fixed at 1.2 (app screens); spacing is Tailwind's 4px scale, which matches the token scale.

## Themes
Four, set on `<html data-theme>` from the `theme` cookie (server-rendered, no flash) and switched in the sidebar or the signed-out top bar (`components/layout/ThemeSwitcher.tsx`, `lib/theme.ts`):
- **Light** (default): cool near-white paper, navy ink, a deeper azure. Chosen as the default because the owner found Midnight too dark to read.
- **Dusk**: a dark slate blue, two steps lighter than Midnight.
- **Midnight**: the deep midnight blue the redesign started from.
- **System**: Light by day, Dusk when the OS asks for dark.
Every theme sets the same colour roles in `tokens.css`; components never branch on the theme. The logo pair (`.logo-on-light` / `.logo-on-dark`) follows the theme.

## Rules
- No literal colour anywhere outside `tokens.css`: no `bg-[#…]`, no `rgba(…)`, no `text-white`/`bg-black`, no Tailwind palette colours (`gray-500`, `blue-600`).
- Square end to end: `rounded-*` resolves to 0; only `rounded-full` for a toggle knob or an avatar.
- Depth is a lightness step (paper → paper-2 → paper-3, `shadow-card` when raised). No outline around a surface; a 1px `border-rule` parts rows. Never a card inside a card.
- Heads: `h1`, `h2` and figures in Unbounded 300 (base styles do this). `h3` and item titles Onest 500. Never a heavy or bold display head.
- Type swap from the theme: Midnight names Mona Sans, which has no Cyrillic; the product speaks Russian first, so Unbounded (wide, light, Cyrillic) carries the expanded-display role and Onest the reading role.
- Labels, table heads, tags, meta: the body face, a step smaller, sentence case, untracked, `text-muted`. Never `uppercase`, never `tracking-*`.
- No decorative status dots, no middle-dot-joined meta strings, no arrows glued to link text, no emoji as icons.
- Azure under 5% of a screen: the one primary action, the current selection, a meter, a link's hover.
- Never `transition-all`; never animate width, height, top or left (a meter moves by `transform: scaleX`). Motion is state: `duration-micro`/`duration-short`.
- Every interactive element shows `:focus-visible` (base style: 2px focus ring); never `outline-none` without a visible replacement.
- Tabular figures (`tabular-nums` or `.num`) wherever numbers compare: counts, times, sizes, durations.

## Controls
- Primary: `bg-accent text-accent-ink`, square, 40px (`Button variant="primary"`). One per screen.
- Secondary: outlined in `rule-2`, same radius and height (`variant="secondary"`); `ghost` for quiet actions, `danger` for destructive.
- A link styled as a button uses `<Button href>` or `buttonClasses()`; never wrap a Button in a Link.
- Fields: `fieldClasses` from `ui/Input.tsx` (square, on the paper, 1px `rule-2` edge, azure on focus), labels `labelClasses`.

## Screens
- App shell: a sidebar of eight destinations at 60rem and up, a bar with a menu below it; signed out, a top bar.
- Each screen: `PageHeader` (expanded title, one line, actions) then content in `max-w-container`.
- Every region that loads data draws four states: loading (`Skeleton`/`SkeletonRows` in the shape of what comes), empty (`EmptyState`: what belongs here and the one action that fills it), error (what broke and `ui.retry`), full.
- A destructive action is confirmed with `ConfirmDialog` (never `window.confirm`); feedback goes through `useToast()` (never `alert`).
- Inline help is `HelpTip` beside the control it explains.
- The signature: the publication queue, every post with its hour and its state.

## Motion
- Character: calm. One settle (opacity 0.6 → 1) on the landing hero; hover steps a surface one lightness up; under reduced motion everything ends at once.

## Exports
`tokens.css` and `tailwind.config.ts` in this project (Tailwind v3: `theme.extend` maps each role to `var(--…)`).
