# Cuecast brand assets

Traced from the logo artwork in `source/` with potrace, so every SVG is a true vector.
Logo SVGs use `currentColor` and follow the surrounding text color.

| File                     | Use                                                                   |
| ------------------------ | --------------------------------------------------------------------- |
| `cuecast-logo.svg`       | Mark + wordmark lockup                                                |
| `cuecast-mark.svg`       | Play-frame mark on its own                                            |
| `cuecast-wordmark.svg`   | "cuecast" wordmark on its own                                         |
| `cuecast-icon-dark.svg`  | App icon, white mark on `#0B0E14`                                     |
| `cuecast-icon-light.svg` | App icon, dark mark on white                                          |
| `cuecast-icon-small.svg` | Favicon (≤48 px). The mark is traced bolder so it stays legible small |
| `png/icon-dark-*.png`    | 16, 32, 48, 128 (extension), 180 (Apple), 192, 512 (manifest)         |
| `png/icon-light-512.png` | Light app icon                                                        |

In React, use `Logo`, `LogoMark` and `LogoWordmark` from `@cuecast/ui`.

Tagline: local-first screen recorder for humans & AI agents.
