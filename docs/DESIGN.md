# Design system — كاميرا 4K

One rule: **no raw values outside `css/tokens.css`.** Components use tokens; screens use components.

## Principles
1. **The camera is the hero.** Controls float on glass over the picture; nothing covers the 9:16 frame for long.
2. **One button, two gestures.** Tap = photo, hold = video, like Snapchat. Every other way to shoot (volume key, headset, remote) goes through the same capture controller.
3. **Quick by default, pro on demand.** Quick mode hides tools; Pro mode shows the grid, PRO controls, mic meter and photographer overlays.
4. **Presets before numbers.** Quality is عادي / عالي / أقصى; raw resolution, fps, bitrate and codec sit under "إعدادات متقدمة".
5. **Say what happened.** Every action that changes something gives a toast or a haptic.

## Tokens (`css/tokens.css`)
| Group | Tokens | Use |
|---|---|---|
| Colour | `--c-bg`, `--c-surface`, `--c-surface-solid`, `--c-surface-2/3`, `--c-line`, `--c-text/-2/-3` | backgrounds, glass, text levels |
| Brand | `--c-accent` (#fffc00), `--c-on-accent` | selection, primary action |
| Status | `--c-rec` recording/clipping, `--c-ok` live/level, `--c-info` crushed shadows | |
| Space | `--s-1…--s-6` (4px grid) | padding, gaps |
| Radius | `--r-sm 10`, `--r-md 16`, `--r-lg 22`, `--r-full` | |
| Type | `--t-xs 11` … `--t-xl 34`, weights `--w-reg…--w-heavy` | IBM Plex Sans Arabic |
| Size | `--hit 44px`, `--icon 22px`, `--shutter 84px` | touch targets |
| Motion | `--dur-fast .15s`, `--dur .25s`, `--dur-slow .4s`, `--ease` | all zeroed under reduced motion |
| Depth | `--blur`, `--z-overlay…--z-gate` | stacking order |

## Components (`css/components.css`)
| Component | Class | States |
|---|---|---|
| Icon button | `.icon-btn` (+ `.glass`, `.txt`, `.badge`) | `aria-pressed=true` → accent |
| Pill | `.pill` | `aria-pressed` / `.on` |
| Button | `.btn` + `.btn-primary` / `.btn-secondary` / `.btn-ghost`, `.btn-block` | `:active` scale |
| Segmented | `.seg` > `button[role=radio]` | `aria-checked=true` |
| Switch row | `.row` > `.lbl` + `.switch[role=switch]` | `aria-checked=true` |
| Preset card | `.preset[role=radio]` | `aria-checked=true` |
| Sheet | `.sheet` + shared `.scrim` | `.open`; one open at a time (`openSheet`) |
| Section / card / field | `.section > h3 + .card > .field` | |
| Toast | `.toast[role=status]` | `.show` |

Icons live once in the inline `<svg>` sprite (`#i-*`) and are used with `<use href>`.

## Interaction map
| Gesture | Result |
|---|---|
| Tap shutter / volume / headset ⏯ | photo (timer applies) |
| Hold shutter or volume | video (or burst when "تصوير متتابع" is on — the shutter shows a tag) |
| Slide up while holding | zoom |
| 🔒 while holding | keep recording hands-free |
| Swipe sideways on picture | next / previous filter |
| Pinch | zoom |
| Tap picture | focus + exposure there |
| Double tap picture | flip camera |
| Headset ⏭ | start / stop video |

## Code map
`js/state.js` state + presets · `js/ui.js` helpers, toast, sheets · `js/camera.js` stream, zoom, focus · `js/capture.js` photos, burst, timer · `js/record.js` video · `js/review.js` review & share · `js/controls.js` gestures, keys, headset · `js/settings.js` schema-built settings, filters, PRO, paint · `js/main.js` start, guide · `js/engine.js` GPU video + overlays · `js/remux.js` MP4 repair.

## QA
`python tests/run.py` runs the app in Chromium with a fake camera: Snapchat size for photo and video, full video length (no fragmented MP4), filters, presets and persistence, quick/pro, volume key, burst, first-run guide, 44px targets. Screenshots go to `tests/out/`.
