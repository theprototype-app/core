---
paths:
  - "src/components/**/*.svelte"
  - "src/lib/ui/**"
  - "src/styles/tokens.css"
---
# UI kit: rules

The design system: which shared component to use, the semantic tokens, icons, and what a restyle may not change.

## Use the kit
- **Build UI from `src/components/ui` primitives; no one-off control when a kit component exists.** If none fits, add the primitive there (and to the `/kit` page, `ui/kit/KitPage.svelte`) before using it. The design spec is `docs/design/redesign/SPEC.md` in the `cloud` repo. (suite `ui-kit`)
- **A restyle must not alter behaviour.** DragRow scrubbing, modifiers, click-to-type, shortcuts, undo grouping, peer sync, storage keys and defaults stay as they are; the `lock-*` e2e suites hold them.
- **Window headers are `WindowChrome`** (`size` modal, panel or tool). App dialogs are `ModalDialog`; phone bottom sheets are `Sheet`.
- **On/off is a `Toggle`.** `Checkbox` is only for picking items in a list.
- **2 to 4 exclusive options are `Segmented`; five or more, presets and filters are `Chips`.** Views of one window are `Tabs`.
- **`Button` for every button, with one `primary` per view.** `danger` is for a destructive confirm only.
- **Rows:** `SettingRow` for a setting (label left, control right), `PropRow` and `SliderRow` for Inspector properties, `NavRow` for a row that opens a page or picker, `Section` for a labelled collapsible group.
- **`DragRow` is the one numeric field.** Drag to scrub, type, arrow keys step, Esc reverts. Every Inspector number and `SliderRow`'s box use it; its key and pointer handlers are direct listeners because panels swallow delegated ones.
- **Also one each:** `SearchField` for search and filter, `EmptyState` for an empty view, `Badge` for scope, status and counts, `Toast` for a toast's look, `Breadcrumbs`, and `ScrollStrip` (or `use:stripScroll`) for a toolbar or tab row that can overflow.
- **Menus are the shared `ContextMenu`.** It portals itself, clamps to the viewport, scrolls vertically only and has type-to-filter. Runes-mode consumers pass the `onclose` prop, since `on:close` there adds a baseline warning. Row context menus attach through `use:ownMenu` (unit `ownMenuGuard`). A menu can resize while open (filter row, match list), so `ContextMenu` re-places on size changes through a ResizeObserver, one frame later and never inside the callback, or the undelivered-notifications error toasts.
- **No raw `<select>`, `<input type="checkbox">` or `<input type="range">` outside `src/components/ui`.** Use `ThemedSelect`, `Checkbox` (or `Toggle` for on/off) and `Slider`. `npm run check:kit-controls` fails a new one. Files that still hold raw controls are listed in `scripts/kit-controls-allow.json`; that list may only shrink (more raw controls than listed fails, fewer fails until you run `node scripts/check-kit-controls.cjs --update`, which never raises a number). A control that must stay raw carries `kit-ok: <reason>` on its line; the reason is required. (suite `checkKitControls`)
- **A `ThemedSelect` cannot shrink below its longest option.** For a list that grows, or labels that carry a group name, use `ContextMenu` with grouped submenus instead.
- **Tool palettes are `ToolboxWindow` with `ToolboxSection`.** Content uses the shell's `tbx-*` classes; do not restyle them from the consumer.
- **`shared/WindowShell.svelte` is window chrome with sidebars, and chrome only.** Its prefs are local (`ws:<key>:*`) and nothing in it is replicated.

## Modals
- **App modals stay non-modal dialogs: never switch them to `showModal()`.** `ModalDialog` calls `show()` unless `modal` is set, so chrome above `--z-modal` (Connect bar, approval toasts, body-portalled selects and menus) stays live; a true modal makes all of that visible but inert. Only short questions (`ConfirmModal`, `SessionPrompts`) pass `modal`.
- **Never put a max-width in a `ModalDialog` inline style.** It outranks the full-screen phone rule; use `width` or `desktopWidth`.

## Tokens
- **Colours, radii, spacing and type come from the semantic tokens only.** Tokens live in `src/styles/tokens.css` and reach Tailwind through `@theme inline` in `src/app.css` (`bg-surface-2`, `text-text-muted`); scoped CSS uses `var(--surface-2)`. No raw hex, `rgb()`/`hsl()` literal or Tailwind palette utility (`bg-gray-800`, `text-red-400`, `bg-white`) in components, routes or styles. `npm run check:tokens` fails them. (`scripts/check-tokens.cjs`; unit `checkTokens`)
- **A colour that is data, not chrome, says so in place.** A picker default, a three.js material or canvas pixels carry `// tokens-ok: <reason>`; the reason is required.
- **Do not add per-site `var(--token, #fallback)` colours.** Every token is defined on `:root` for every theme, and a hex in a fallback counts as a raw colour.
- **Custom themes are token-only.** They derive every token from their legacy keys, so new UI must not need a per-theme asset or a new theme key. A new token goes in `tokens.css`; one a theme file may set is also listed in `THEME_TOKENS` (`src/lib/themes.js`). (suites `theme-tokens`, `theme-token-values`)
- **Sizes that change with density or touch are tokens too.** Use `--control-h`, `--row-h`, `--icon-button`, `--toggle-w`/`--toggle-h` and the `--space-*` and `--fs-*` scales, not literals.

## Icons
- **Every icon goes through `ui/Icon.svelte`.** `<Icon name="play" />` with a kebab name from its `MAP`; data names (`icon: '...'` in menu defs) use the same map. An unmapped name renders a box. Never import `@lucide/svelte` or `ToolIcon` in a component, never use `fa-` classes. (unit `iconLint`)
- **Sizes are 16 (inline, menus, rows) or 20 (toolbars, headers).** 24, 32 and 48 are for placeholder art only; other sizes snap (`$lib/ui/icons.js`: `iconSize`). Never size with an `h-*`/`w-*` class. `snap={false}` is for authored game-HUD content and the checkbox tick only.
- **Custom glyphs are `<Icon name="tool:bevel" />`.** They come from `ToolIcon.svelte`'s `PATHS`: `base` in `currentColor`, `accent` in `--icon-accent`. Render the whole glyph sheet when adding one, to catch two tools sharing a shape.
- **Icons are for tools that get armed; commands render as words.** A row of near-identical glyphs is unreadable.
- **Icons inherit `currentColor`.** Semantic colours come from the `--icon-*` tokens, never a hardcoded gray.
- **e2e reads an icon with `getAttribute('class')` on the `svg`.** An svg's `className` is an SVGAnimatedString, and there is no `<i>` element.
