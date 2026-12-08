# Glass styling: fit and evaluation

## Decision

Use restrained glass for navigation and floating tools. Preserve solid surfaces for sustained reading and reasoning. This fits the existing neutral LitraLib interface better than making every paper, graph node and evidence card translucent. The judgment is based on the product's reading/comparison tasks, inspection of fixture screenshots and workflow/contrast checks; it is not a measured user-preference result.

| Area | Treatment | Reason |
| --- | --- | --- |
| Login card | Frosted card on one continuous neutral background | Gives sign-in the same visual language with clear inputs and feedback |
| Library sidebar and top toolbar | Lightly frosted, with a subtle edge highlight | Separates navigation from working content without another color system |
| Research header/palette and reader header | Same neutral glass tokens | Keeps tool layers visually consistent across entry points |
| Candidates, Pi review, commands and ordinary dialogs | Frosted outer shell | Establishes a temporary tool layer above the current workspace |
| Candidate passage preview, research inspector and graph board | Solid reading surface | Keeps source text independent of what is visible behind the tool |
| Paper table, evidence cards, PDF pages and graph nodes | No per-item blur | Preserves dense-text clarity and avoids multiplying filter layers |

The independent reader has its own reading-focused stylesheet; this pass changes the account-based Web workspace and the desktop prototype that reuses it. This is native CSS glassmorphism, not an Apple platform material or a new component framework.

## Implementation

`web/public/glass.css` is loaded after existing component styles by the library and research page. It reuses existing surface/text tokens and introduces a small set of glass fill/edge/filter/highlight/shadow tokens. Text itself never receives opacity or blur.

Light glass uses an 82% neutral fill; dark glass uses 86%. Desktop blur is 18px, reduced to 10px at 760px and below. A static neutral ambient background and inset highlight provide depth. There are no animated filters, extra fonts, images or new dependencies. The reader keeps adjacent secondary controls solid rather than stacking two blurred toolbars.

The base fill is solid. Transparency activates only inside a CSS `@supports` block for backdrop filtering. Reduced-transparency, increased-contrast and forced-colors preferences disable blur and ambient backgrounds and restore solid surfaces. Keyboard focus uses a solid outline. Those are progressive enhancements to existing controls; no storage or permission behavior changes.

The research header has an explicit stacking order. On phones, the More menu anchors to the full header rather than a wrapping button, keeping all actions within the viewport and above the canvas. The regression suite checks direct export-action reachability before downloading.

The CSS uses [backdrop filtering as defined by CSS Filter Effects](https://drafts.csswg.org/filter-effects-2/#BackdropFilterProperty) and [the reduced-transparency preference](https://www.w3.org/TR/mediaqueries-5/#prefers-reduced-transparency). Normal text uses the [WCAG 2.2 minimum contrast criterion of 4.5:1](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) as the checked threshold.

## Evaluation

Run `npm --prefix web run test:glass` with the existing Playwright setup. It uses a temporary library and PDF, no model calls, at 1440, 390 and 320px in both light and dark themes.

Checks cover:

- Computed glass styles on navigation, reader controls and the candidate shell.
- Main, secondary and muted text-token contrast against the least favorable black/white background under the translucent fill. Minimum measured ratios are **4.5876:1 light** and **4.8188:1 dark**. This is a conservative token/surface calculation, not a full WCAG audit of every application element.
- Opaque passage previews and unfiltered PDF reading surfaces.
- Visible capture action, successful evidence capture and explicit save, no horizontal page overflow and no runtime errors.
- Actual Chromium media emulation for reduced transparency, increased contrast and forced colors, verifying a solid fill and no blur in each mode.

Screenshots and JSON measurements are written to `/tmp/paperlib-glass-evaluation/` by default; `GLASS_SCREENSHOTS` selects another directory. Existing canvas stress, settings, sidebar and reader-layout suites check the affected interactions separately.

## Limits and next evaluation

The result is a functional Web implementation with a deliberately quiet visual effect. A flat backdrop naturally produces less visible frosting; moving/contrasting content is not introduced simply to advertise the effect. The smaller phone blur and limited filtered surfaces constrain work, but no low-end-device GPU/frame-time benchmark has been performed.

The six theme/size cases and preference fallbacks passed in Chromium. Physical phones, Safari/Firefox and sustained research-task usability remain unverified. A useful next study is whether researchers can locate candidate/source actions and read a long passage as comfortably as with solid panels; lower task success or reading comfort would favor solid surfaces.

## Login follow-up

The login page now shares the same glass fill, edge, filter, shadow and solid-preference fallbacks. `login-background.css` supplies a continuous neutral scene instead of two opaque split panels. Decorative shapes are static and pointer-inert. The card uses explicit Username/Password labels, browser autocomplete, a Sign in action, Request access and separate passwordless-Visitor guidance. Inputs and error feedback remain opaque. Phones hide the secondary hero and keep the primary form compact; taller content can scroll normally.

The glass browser suite now signs in through the actual form in all six theme/size cases, checks invalid-password feedback and retry without losing the username, uses Enter to submit, opens/closes Request access, and verifies that Sign in starts within the viewport. It also checks reduced-transparency login rendering and 390×420 with increased text size as a reduced-height layout case. This is viewport simulation rather than a physical virtual-keyboard test. Screenshots use the `login-*` prefix in the configured evaluation directory.

## Refined Research controls

Research now uses 12px control corners, 14px candidate/review cards and 20px canvas/dialog corners, with quieter palette borders and solid evidence passages. Semantic graph shapes and explicit source/state text remain intact. On phones, Map / Node details assigns one full pane to each task; the compact header and front-loaded evidence actions reduce competition with the canvas. Tablet header wrapping prevents file controls overlapping other actions. Desktop retains its adjacent canvas/editor workflow.


### Login background containment (2026-10-22)

The login backdrop now uses gradients painted within the section. Oversized, transformed pseudo-elements previously enlarged the page below the viewport; they have been removed. Light and dark palettes retain readable form surfaces, and reduced-transparency, increased-contrast and forced-color preferences remove the decorative background. The form can still grow and scroll on short screens, with larger text or after a login error.
