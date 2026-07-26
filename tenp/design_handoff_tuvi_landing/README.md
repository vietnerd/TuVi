# Handoff: TỬ VI — Landing / Home Screen ("Quét & Giải Mã Nhân Tướng")

## Overview
A Vietnamese fortune-telling ("Tử Vi" / Lịch Vạn Niên almanac) mobile app landing screen. The
hero invites the user to scan their **palm** and **face** with AI and unlock a destiny reading
("lá số Tử Vi"). This handoff covers the **Home / landing screen** specifically (the screen that
was redesigned), within the context of a larger multi-step flow (palm scan → face scan → birth
details → chart → reading).

The aesthetic is a **warm parchment almanac**: cream paper, deep maroon (đỏ), and gold ornament,
with a Playfair Display serif display face and Be Vietnam Pro for UI text. Everything is rendered
inside an iOS device bezel and is fully theme-able via CSS variables.

## About the Design Files
The files in this bundle are **design references created in HTML/React (via Babel in the browser)**.
They are prototypes showing the intended look and behavior — **not production code to ship directly.**
The task is to **recreate these designs in the target codebase's existing environment** (React Native,
Flutter, native iOS/SwiftUI, a web framework, etc.) using its established components, navigation, and
styling patterns. If no environment exists yet, choose the most appropriate framework for a mobile-first
product and implement the designs there.

The prototype uses inline React + a CSS design-system file (`almanac.css`). Treat `almanac.css` as the
**source of truth for design tokens** (colors, spacing, radii, type) and translate those tokens into the
target platform's theming system.

## Fidelity
**High-fidelity (hifi).** Final colors, typography, spacing, ornament, and imagery are all specified.
Recreate the UI pixel-closely using the codebase's libraries, but honor the exact tokens below.

---

## Screen: Home / Landing ("Quét & Giải Mã Nhân Tướng")

### Purpose
Entry point. Sells the AI palm + face scan concept and routes the user into the scan flow via a single
primary CTA. Vertically scrollable.

### Layout
- Root scene: vertical stack, centered text. Horizontal padding **22px**, top padding **62px**
  (clears the device status bar / notch — this value was tuned so the hero doesn't crowd the top),
  bottom padding **46px**.
- Order, top to bottom, each block separated by vertical gaps:
  1. **Almanac cover frame** (gold-bordered card) containing the hero image + title block.
  2. **Feature row** — two equal-width cards in a 2-col grid, **14px** top margin, **12px** gap.
  3. **Primary CTA button**, **18px** top margin.
  4. **Footer note**, **12px** top margin.

### Components

#### 1. Almanac cover frame
- Container: `.gold-frame` style — 1.5px gold border (`--gold-line`), border-radius `calc(radius + 4px)`
  = **20px** (radius default 16), with a double inset ring: `inset 0 0 0 4px var(--paper)` then
  `inset 0 0 0 5px` gold-at-40%. `overflow: hidden`, padding 0.
- Decorative L-shaped **corner ticks** in all 4 corners (2px gold, 16×16px), part of the "rich" ornament setting.

- **Hero image** (`hero.png`, source asset `scan.png`):
  - Full width, height auto (natural 238×198, displayed ~370px wide). `display:block`.
  - Painterly illustration: woman in áo dài holding a phone, almanac scroll with Chinese characters,
    yin-yang, lanterns, crescent moon, city skyline at dusk. Bluish background.
  - Overlaid **pill tag** top-center: text `★ Lịch Vạn Niên · Tử Vi ★`, font Be Vietnam Pro 9.5px,
    weight 600, letter-spacing .2em, uppercase, color `--gold-soft` (#d8b878), on a
    `rgba(26,17,9,.5)` blurred pill with a gold-45% border, padding 4×12px, radius 999px, 11px from top.
  - **Bottom fade**: absolutely-positioned gradient, bottom 0, height **34%**,
    `linear-gradient(180deg, transparent, var(--card) 92%)` — blends the image into the cream cover body.

- **Cover body** (title block): background `linear-gradient(180deg, var(--card), #fdf8ec)`, centered,
  padding `6px 20px 18px`, `margin-top: -1px` to seam with the hero fade.
  - H1 line 1: `QUÉT & GIẢI MÃ` — Playfair Display, **37px**, weight 800, line-height 1.02,
    color `--red` (#8c1d1d). The words "GIẢI MÃ" use `--red-bright` (#ab2e22).
  - H1 line 2: `NHÂN TƯỚNG` — Playfair Display **27px**, weight 800, color `--ink` (#41301f).
  - Subtitle: `Scan & Unlock Your Destiny` — Playfair Display **italic**, 14px, weight 500,
    color `--ink-soft` (#836a4c).
  - **Flourish divider**: thin gold rules flanking a 6px rotated gold diamond.
  - Date note: `Hôm nay · <Weekday>, ngày <D>/<M> — Ngày Hoàng Đạo, vạn sự hanh thông` —
    11.5px, color `--ink-soft`, centered. Weekday/day are computed from the current date
    (Vietnamese day names: Chủ Nhật, Thứ Hai … Thứ Bảy).

#### 2. Feature cards (×2)
Each `.feature` card: cream gradient `linear-gradient(180deg,#fdf8ec,var(--card))`, 1px `--card-edge`
border, radius **16px**, padding `14px 14px 16px`, centered text, soft drop shadow.
- **Header pill** (`.feature-head`): maroon gradient `linear-gradient(180deg,var(--red-bright),var(--red))`,
  color #f6e6c3, radius 999px, font Playfair Display 11.5px weight 700, padding `7px 8px`, 12px bottom
  margin, gold-50% border, `0 2px 0 var(--red-dark)` shadow. Contains a 15px line icon + label.
  - Card A label: `CHỈ TAY AI` + palm icon.
  - Card B label: `KHUÔN MẶT AI` + face icon.
- **Image** (`.feature-img`): radius 12px, `overflow:hidden`, 1px card-edge border + inset gold-28% ring
  + soft shadow. Image full width, height auto.
  - Card A: `palm.png` (source `hand.png`) — illustrated hand with palm lines and "AI" tags.
  - Card B: `face.png` (source `face.png`) — woman's face with facial-landmark mesh dots.
- **Caption note** under image: 11px, `--ink-soft`, centered, 9px top margin.
  - Card A: `Phân tích đường chỉ tay & vân tay vận mệnh`
  - Card B: `Luận tướng pháp ngũ quan & thần thái`

#### 3. Primary CTA button (`.btn .btn-primary`)
- Full width, maroon gradient `linear-gradient(180deg,var(--red-bright),var(--red))`, color #fbeccb,
  gold-60% border, radius 16px, padding `15px 18px`, Playfair Display 15px weight 700,
  letter-spacing .03em. Shadow `0 3px 0 var(--red-dark), 0 14px 24px -12px rgba(106,20,20,.6)`.
- Content: ★ star icon + `Bắt Đầu Khai Mở Vận Mệnh` + → arrow icon.
- Press state: `translateY(1px) scale(.995)`. Hover: brightness 1.05.

#### 4. Footer note
- 11.5px, `--ink-soft`, centered: `Chỉ tay · Coi tướng · Tử Vi Đẩu Số — luận giải bằng AI`.

### Interactions & Behavior
- Tapping the **primary CTA** advances the flow to the **palm scan** screen (`onStart` → `setScreen("palm")`).
- The feature cards are presentational (not individually tappable) in this prototype.
- Page enters with a subtle `pageIn` animation (translateY 12px → 0 over .45s).
- The screen is vertically scrollable within the device frame; the CTA sits below the fold on shorter viewports.

### Responsive behavior
- Designed for a fixed mobile width (402×874 device canvas, content ~370px wide). The device bezel is
  scaled to fit the viewport via a `--device-scale` CSS var (min of width/height ratios, capped at 1).
- On a real device, use the native safe-area inset for the top padding rather than the hardcoded 62px.

---

## Design Tokens
From `almanac.css` (`.almanac-root`). These are the **defaults**; the prototype lets the user re-theme
them live, but ship with these values.

### Colors
| Token | Value | Use |
|---|---|---|
| `--paper` | `#f2e6cb` | page parchment |
| `--paper-deep` | `#e8d6b0` | parchment shadow |
| `--card` | `#fbf4e4` | card surface |
| `--card-edge` | `#efe2c4` | card border |
| `--ink` | `#41301f` | primary text |
| `--ink-soft` | `#836a4c` | secondary text |
| `--red` | `#8c1d1d` | primary maroon |
| `--red-dark` | `#6a1414` | maroon shadow/3D edge |
| `--red-bright` | `#ab2e22` | maroon highlight / accent word |
| `--gold` | `#b58836` | gold |
| `--gold-line` | `#a87c30` | gold borders |
| `--gold-soft` | `#d8b878` | light gold text/lines |

### Typography
- Display / headings: **Playfair Display** (700/800), Georgia fallback.
- UI / body: **Be Vietnam Pro** (400–700), system-ui fallback.
- Also loaded: Cormorant Garamond, Noto Serif (alternate display options).
- Scale used on this screen: 37 / 27 (H1), 14 (subtitle), 15 (button), 11.5 (header pill / notes), 9.5 (tag).

### Spacing / radius / shadow
- Radius: base **16px** (`--radius`); frame 20px; feature image 12px; pills 999px.
- Key shadows:
  - Card: `0 10px 24px -16px rgba(74,44,26,.5)`
  - Maroon button: `0 3px 0 var(--red-dark), 0 14px 24px -12px rgba(106,20,20,.6)`
  - Feature image: `inset 0 0 0 1px (gold 28%), 0 6px 14px -10px rgba(74,44,26,.5)`

## Assets
Located in `assets/` in this bundle (copied from the prototype's `app/img/`):
- `hero.png` — landing hero illustration (238×198). Original upload: `scan.png`.
- `palm.png` — palm/hand illustration with AI tags (149×201). Original upload: `hand.png`.
- `face.png` — face with landmark mesh (149×201). Original upload: `face.png`.

These are AI-generated illustration placeholders supplied by the client; swap for final brand artwork
if/when available. They should be displayed at higher intrinsic resolution in production (the originals
are small — request 2–3× larger source files for crisp rendering on retina screens).

## Files (in this bundle)
- `Tu Vi.html` — entry HTML (fonts, mounts the React app).
- `app/almanac.css` — **design system / token source of truth**.
- `app/screens2.jsx` — contains `HomeScreen` (the landing screen documented here), plus Chart/Reading/Loader.
- `app/screens.jsx` — scan + birth-info screens (rest of the flow, for context).
- `app/kit.jsx` — icons, seals, ornaments, sample data.
- `app/app.jsx` — root component, screen routing, theme/tweak wiring.
- `frames/ios-frame.jsx` — iOS device bezel wrapper.
- `tweaks-panel.jsx` — live theming panel (prototype-only; not needed in production).
- `assets/` — the three illustrations.

> Note: the `.jsx` files are transpiled in-browser via Babel for prototyping. In production, compile
> properly and replace the in-browser theming with your platform's theme system.
