# Design system

The website and the extension share one palette and one motion language. Use these pieces instead of styling a control from scratch, so every hover, press, focus and opening feels the same everywhere.

## Where it lives

| Piece                                  | File                                                |
| -------------------------------------- | --------------------------------------------------- |
| Colors, fonts, motion timings, buttons | `packages/shared/src/brand/brand.css`               |
| Held presses for quick taps            | `packages/shared/src/brand/press.ts`                |
| Extension base, poster lettering, rows | `apps/extension/src/styles/theme.css`               |
| Svelte transitions (rise, sink, slide) | `apps/extension/src/utils/motion.ts`                |
| Opening a dialog without a focus ring  | `apps/extension/src/utils/dialog.ts`                |
| On/off setting                         | `apps/extension/src/components/Switch.svelte`       |
| Movie volume                           | `apps/extension/src/components/VolumeSlider.svelte` |
| Host-only settings (control, password) | `apps/extension/src/components/HostSettings.svelte` |

## Colors

Day is a cream poster with ink outlines. Night is neutral graphite: lighter surfaces sit higher, outlines are a quiet slate, text is a clean white, and your own messages are blue. No brown, beige or cream-tinted grays at night. Use the tokens, never a raw color:

- Surfaces: `--paper` (page), `--card` (raised card), `--sunk` and `--sunk-2` (recessed areas, tracks), `--field` (inputs).
- Text: `--text`, and `--muted` for hints. No other text shades or opacities.
- Edges: `--edge` for outlines and hard shadows, `--line` for the one hairline divider style.
- Actions: `--tomato` is the main action and anything "on"; `--marigold` is a highlight. `--danger` and `--success` are for state only.
- Hover: `--hover-fill` with `--hover-text`. Hover never changes text to something less readable.

Streaming services appear only as their official logos, used to say where WatchSesh works. Keep each mark as the service draws it: never redraw, restyle or crop it. The only change is that one-color parts turn white on dark, as the services' own dark versions do. Heights are tuned per logo so they read at the same weight, and the name stays in the row as screen reader text.

## Typography

The website, demo and extension bundle the same Allo Friendly variable font. Use the shared reading weight (525) for paragraphs, messages and form text. Use 650–750 for actions and 850 for display headings. Preserve the artwork for the WatchSesh wordmark and the service logos. Invite codes and diagnostic identifiers use the monospace stack. Verify actual text wrapping at 320 CSS pixels and at desktop width when changing the type scale.

## Buttons

There are two kinds, and every clickable thing is one of them.

- `.raised`: outlined, with a hard shadow down and to the right. Hover fills in place; press sinks into the shadow in `--press-in` and springs back in `--release`. Add `.tomato` for the main action on a surface (one per surface), `.marigold` for a highlight, `.danger` for a destructive secondary action.
- `.quiet`: no outline. Hover tints with `--hover-fill`; press dips to 0.9 scale. Icon buttons, close buttons and text links in a UI are quiet.

Only pressable things get an outline and a hard shadow. Chat bubbles, notices and grouped sections stay flat.

## Homepage

Show it, don't explain it. Each section is one line of large type and one thing to press, with the details a tap away.

- `home.css` holds the landing page. `.shout` is the section heading; the outlined poster lettering is kept for the closing line. Never set reading text in a brand color on the page background.
- The three steps are ink lettering on solid bands of the robots' colors, the same in both themes. Only their icons move, one short beat each. Nothing moves with reduced motion on.
- `wall.ts` runs the four screens and draws what they stand on: two laptops and two desktop computers. They copy one decoded frame of the demo's film, so they can't drift apart, and the friends on them are fictional. They only show things WatchSesh does. A phone keeps the two by two, so one press visibly pauses all four, and drops the seek bars and cities.
- Full-width color bands (marigold, midnight, tomato) separate the sections. Anything pressable may be tilted up to ten degrees. Reading text stays level.
- The logos under the robots are copies of the service card's, so each logo has one source. They wiggle on hover and are not controls.
- The service card's fine print is acted out by flat drawings of Pip, Bun and Mo, kept as symbols in `index.html`. In dark mode they lose their outline and go flat, with a gap around the things they hold.

## Settings

A setting is a `.setting` row: a `<label for>` on the left with a bold name and an optional `<small>` hint, and its control on the right. On/off settings use `Switch`. Never hide a setting behind a disclosure inside another menu; if a setting needs more input (the password), the field opens directly under its row.

Settings open in a dialog that hangs from near the top of its surface (not centered), so anything that opens inside it grows downward and the top edge never moves. In the popup, settings always open over the content, so the popup window never resizes under an animation.

## Volume

Every volume uses `VolumeSlider`: a speaker button that mutes and restores the previous level, a tomato-filled track with a cream knob, and the level in percent. Per-person volume shows the person's avatar and name before the slider.

## Focus

Keyboard focus shows a 2 px `--text` outline (fields use the tomato glow instead). Nothing is focused with a visible ring before someone interacts:

- The popup focuses its own root when it opens; Safari would otherwise ring the first control it can tab to.
- Dialogs open with `openModal()`, which focuses the dialog itself rather than its first control. Give the `<dialog>` `tabindex="-1"`.
- A text field a person is about to type in (the invite code, a new name) may be focused on open.

## Motion

Timings come from `brand.css`: `--press-in` 70 ms, `--hover` 160 ms, `--enter` 260 ms, `--exit` 160 ms, `--release` 260 ms with `--ease-spring`. Things arrive with `--ease-out` and leave faster with `--ease-in`.

- Appear: `rise`. Disappear: `sink`. Rows that push content: `slide` (220 ms). Small marks: `pop`.
- Animate `transform`, `opacity`, `translate` and `scale`. Avoid animating the height of something that is centered, because it moves both edges at once and looks like it drops frames.
- The chat reports its new height once. The page animates the frame, so keep the content inside it still.
- Reduce Motion: nothing travels or scales. `theme.css` cuts every transition to near zero, and the Svelte transitions fall back to quick fades.

## Things to avoid

Instrument Serif or italic display words, negative letter-spacing, tag pills used as decoration, numbered steps, fancy dividers, boxed tiles around everything, many shades or opacities of the same color, and poster lettering under 28 px.
