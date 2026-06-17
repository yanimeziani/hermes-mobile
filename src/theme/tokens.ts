/**
 * Hermes — brand tokens.
 *
 * Derived from the live madelucid.com design system:
 *   teal  #1D7C78  ·  mint #83D2C8  ·  amber #B96F15  ·  ember #C2410C
 *   ink   #0C0D0E  ·  cream #F7F6F3 / #F4F5F2
 *   type  Instrument Serif (display) · Inter (body) · mono (technical)
 *
 * Warm, editorial, refined — an "operating layer" sophistication carried
 * onto the phone. Hermes is the operator-facing oracle: calm signal, decisive
 * prompts, and a direct line to Hermes.
 */

export const palette = {
  // Brand
  teal: '#1D7C78',
  tealBright: '#2FA39C',
  mint: '#83D2C8',
  amber: '#B96F15',
  amberLight: '#D98A2B',
  ember: '#C2410C',
  success: '#36D399',

  // Neutrals — warm
  ink: '#0C0D0E',
  cream: '#F7F6F3',
  creamAlt: '#F4F5F2',
  paper: '#FFFFFF',
  fog: '#ECECEC',
  mist: '#E5E7EB',
  slate: '#6F6F6F',
  ash: '#9CA3AF',
} as const;

export type Scheme = 'light' | 'dark';

export interface ThemeColors {
  bg: string;
  bgElevated: string;
  surface: string;
  surfaceAlt: string;
  surfaceSunken: string;
  border: string;
  borderStrong: string;

  text: string;
  textSecondary: string;
  textTertiary: string;
  textInverse: string;

  primary: string;
  primaryFg: string;
  primarySoft: string; // tinted background

  accent: string; // mint
  warning: string; // amber
  warningSoft: string;
  danger: string;
  dangerSoft: string;
  success: string;

  /** Role colors for chat surfaces */
  userBubble: string;
  userBubbleFg: string;
  toolTint: string;
  thinkingTint: string;

  overlay: string;
  shimmer: string;
}

export const lightColors: ThemeColors = {
  bg: palette.cream,
  bgElevated: palette.paper,
  surface: palette.paper,
  surfaceAlt: palette.creamAlt,
  surfaceSunken: '#EFEEE9',
  border: palette.mist,
  borderStrong: '#D8D9D4',

  text: palette.ink,
  textSecondary: palette.slate,
  textTertiary: palette.ash,
  textInverse: palette.cream,

  primary: palette.teal,
  primaryFg: '#FFFFFF',
  primarySoft: 'rgba(29,124,120,0.10)',

  accent: palette.mint,
  warning: palette.amber,
  warningSoft: 'rgba(185,111,21,0.12)',
  danger: palette.ember,
  dangerSoft: 'rgba(194,65,12,0.10)',
  success: palette.success,

  userBubble: palette.teal,
  userBubbleFg: '#FFFFFF',
  toolTint: 'rgba(29,124,120,0.06)',
  thinkingTint: 'rgba(185,111,21,0.08)',

  overlay: 'rgba(12,13,14,0.40)',
  shimmer: 'rgba(12,13,14,0.05)',
};

export const darkColors: ThemeColors = {
  bg: palette.ink,
  bgElevated: '#161718',
  surface: '#161718',
  surfaceAlt: '#1C1E1F',
  surfaceSunken: '#0F1011',
  border: '#26292A',
  borderStrong: '#33373A',

  text: palette.cream,
  textSecondary: '#A8ABA6',
  textTertiary: '#6F6F6F',
  textInverse: palette.ink,

  primary: palette.tealBright,
  primaryFg: '#04110F',
  primarySoft: 'rgba(47,163,156,0.14)',

  accent: palette.mint,
  warning: palette.amberLight,
  warningSoft: 'rgba(217,138,43,0.16)',
  danger: '#E2683C',
  dangerSoft: 'rgba(226,104,60,0.14)',
  success: palette.success,

  userBubble: palette.teal,
  userBubbleFg: '#FFFFFF',
  toolTint: 'rgba(47,163,156,0.08)',
  thinkingTint: 'rgba(217,138,43,0.10)',

  overlay: 'rgba(0,0,0,0.55)',
  shimmer: 'rgba(247,246,243,0.05)',
};

/**
 * Material system — Hermes "Instrument" skeuomorphism.
 *
 * Hermes is a machined device you hold: a gunmetal faceplate with brushed-steel
 * panels, debossed input wells, engraved labels and a bronze/amber accent that
 * echoes Hermes' own bronze skin. Bevels are faked the honest RN way — per-side
 * border colors (light top edge, dark bottom edge) + layered highlight overlays
 * + drop shadows — so it renders identically on iOS and Android with no inset
 * shadow support needed. SVG is reserved for the hero flourishes (LED glow,
 * brushed texture, corner screws).
 */
export const material = {
  // Base chassis
  base: '#15171A', // deep gunmetal — app background
  baseDeep: '#0D0E10', // grooves, deepest recesses
  baseHi: '#1C1F23',

  // Raised panel face (cards, headers, buttons at rest)
  panel: '#24282D',
  panelHi: '#2D3338', // top of a panel's vertical gradient (catches light)
  panelLo: '#191C20', // bottom of the gradient (falls into shadow)

  // Bevel edges — the core of the effect
  bevelTop: 'rgba(255,255,255,0.16)', // light catches the top lip
  bevelTopStrong: 'rgba(255,255,255,0.26)',
  bevelBottom: 'rgba(0,0,0,0.55)', // bottom lip falls to shadow
  hairline: 'rgba(255,255,255,0.06)',
  groove: '#0A0B0D', // engraved divider channel

  // Recessed wells (inputs, sunken areas) — debossed, light pools at bottom
  well: '#101316',
  wellTopShade: 'rgba(0,0,0,0.7)', // inner top shadow
  wellBottomGlow: 'rgba(255,255,255,0.05)', // inner bottom highlight

  // Brushed steel (secondary controls)
  steel: '#363C42',
  steelHi: '#474E55',
  steelLo: '#252A2F',

  // Bronze / amber accent (echoes Hermes skin: #CD7F32 / #FFBF00)
  bronze: '#C58A3D',
  bronzeHi: '#E4AE61',
  bronzeLo: '#875725',
  amber: '#E7A33C',
  amberGlow: 'rgba(231,163,60,0.50)',

  // Status LED
  ledOn: '#54E6A6',
  ledOnGlow: 'rgba(84,230,166,0.55)',
  ledIdle: '#E7A33C',
  ledIdleGlow: 'rgba(231,163,60,0.5)',
  ledOff: '#474D52',

  // Engraving (debossed text): dark shadow above, light catch below
  engraveShadow: 'rgba(0,0,0,0.78)',
  engraveLight: 'rgba(255,255,255,0.14)',
  engraveText: '#8A8F88', // etched mono-label ink
};

/**
 * Light variant — brushed aluminium. Same instrument, daylight finish: a cool
 * silver chassis, bright top highlights, soft mid-grey shadows (never black on
 * metal), engraved labels in graphite. Same key set as the dark `material` so
 * every primitive switches by swapping this object.
 */
export const materialLight: typeof material = {
  base: '#CDD1D4',
  baseDeep: '#A6ABAF',
  baseHi: '#E4E7E9',

  panel: '#DDE0E3',
  panelHi: '#F1F3F4',
  panelLo: '#C6CACE',

  bevelTop: 'rgba(255,255,255,0.95)',
  bevelTopStrong: '#FFFFFF',
  bevelBottom: 'rgba(40,46,52,0.22)',
  hairline: 'rgba(255,255,255,0.65)',
  groove: '#9AA0A5',

  well: '#C3C7CB',
  wellTopShade: 'rgba(40,46,52,0.22)',
  wellBottomGlow: 'rgba(255,255,255,0.85)',

  steel: '#C5C9CD',
  steelHi: '#E1E4E6',
  steelLo: '#A8ADB2',

  bronze: '#B5791F',
  bronzeHi: '#D29A3C',
  bronzeLo: '#855713',
  amber: '#C2851C',
  amberGlow: 'rgba(194,133,28,0.45)',

  ledOn: '#16A86C',
  ledOnGlow: 'rgba(22,168,108,0.5)',
  ledIdle: '#C2851C',
  ledIdleGlow: 'rgba(194,133,28,0.45)',
  ledOff: '#9AA0A5',

  engraveShadow: 'rgba(255,255,255,0.85)',
  engraveLight: 'rgba(40,46,52,0.16)',
  engraveText: '#5B6065',
};

/**
 * The app wears the same metal in light and dark — an instrument doesn't change
 * material with the room. `metalColors` maps the device palette onto the shared
 * ThemeColors keys so every existing screen (which reads `colors.*`) reskins at
 * once; the skeuomorphic depth comes from the primitives in `components/ui.tsx`.
 */
export const metalColors: ThemeColors = {
  bg: material.base,
  bgElevated: material.panel,
  surface: material.panel,
  surfaceAlt: material.baseHi,
  surfaceSunken: material.well,
  border: material.groove,
  borderStrong: material.baseDeep,

  text: '#ECEAE3', // brushed off-white, etched into metal
  textSecondary: '#A7ABA4',
  textTertiary: '#6E7378',
  textInverse: material.base,

  primary: material.bronze,
  primaryFg: '#19120A',
  primarySoft: 'rgba(197,138,61,0.14)',

  accent: material.amber,
  warning: material.amber,
  warningSoft: 'rgba(231,163,60,0.16)',
  danger: '#D2603A',
  dangerSoft: 'rgba(210,96,58,0.16)',
  success: material.ledOn,

  userBubble: material.bronzeLo,
  userBubbleFg: '#FBF4E9',
  toolTint: 'rgba(197,138,61,0.08)',
  thinkingTint: 'rgba(231,163,60,0.09)',

  overlay: 'rgba(0,0,0,0.62)',
  shimmer: 'rgba(255,255,255,0.05)',
};

/** Daylight finish — graphite ink on brushed aluminium. */
export const metalLightColors: ThemeColors = {
  bg: materialLight.base,
  bgElevated: materialLight.panel,
  surface: materialLight.panel,
  surfaceAlt: materialLight.baseHi,
  surfaceSunken: materialLight.well,
  border: materialLight.groove,
  borderStrong: materialLight.baseDeep,

  text: '#23282C',
  textSecondary: '#565C61',
  textTertiary: '#878D92',
  textInverse: '#ECEFF1',

  primary: materialLight.bronze,
  primaryFg: '#FBF4E6',
  primarySoft: 'rgba(181,121,31,0.14)',

  accent: materialLight.amber,
  warning: materialLight.amber,
  warningSoft: 'rgba(194,133,28,0.16)',
  danger: '#C0512B',
  dangerSoft: 'rgba(192,81,43,0.14)',
  success: materialLight.ledOn,

  userBubble: materialLight.bronze,
  userBubbleFg: '#FBF4E6',
  toolTint: 'rgba(181,121,31,0.08)',
  thinkingTint: 'rgba(194,133,28,0.09)',

  overlay: 'rgba(20,24,28,0.32)',
  shimmer: 'rgba(0,0,0,0.05)',
};

export const fonts = {
  /** Instrument Serif — display / brand chrome */
  display: 'InstrumentSerif',
  displayItalic: 'InstrumentSerif-Italic',
  /** Inter — body */
  sans: 'Inter',
  sansMedium: 'Inter-Medium',
  sansSemibold: 'Inter-SemiBold',
  /** Technical / agent output */
  mono: 'JetBrainsMono',
  monoMedium: 'JetBrainsMono-Medium',
} as const;

export const space = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  xxxl: 48,
} as const;

export const radius = {
  sm: 8,
  md: 12,
  lg: 18,
  xl: 26,
  pill: 999,
} as const;

export const type = {
  display: 34,
  title: 26,
  h2: 20,
  h3: 17,
  body: 16,
  callout: 15,
  sub: 13,
  caption: 11.5,
  mono: 13.5,
} as const;

export const duration = {
  fast: 140,
  base: 240,
  slow: 420,
} as const;
