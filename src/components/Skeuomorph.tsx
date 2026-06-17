/**
 * Skeuomorph — the hero instrument primitives that the cheap bevels in ui.tsx
 * can't do: real brushed-metal texture, a glowing status LED, machined corner
 * screws, and letterpress-engraved labels. SVG-backed (react-native-svg), used
 * sparingly on the Connect deck and chrome where the device fantasy earns its
 * render cost.
 */

import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle, type TextStyle } from 'react-native';
import Svg, { Circle, Defs, Line, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';

import { Text } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';

/** Vertical brush-grain steel fill. Place inside a clipped (overflow:hidden) parent. */
export function BrushedMetal({ tint }: { tint?: 'panel' | 'steel' }) {
  const { material } = useTheme();
  const [hi, mid, lo] =
    tint === 'steel'
      ? [material.steelHi, material.steel, material.steelLo]
      : [material.panelHi, material.panel, material.panelLo];
  // Whisper-fine grain — felt as texture, never read as stripes. (User
  // feedback: the earlier 0.05/0.035 opacities banded visibly on large flats.)
  const lines = [];
  for (let i = 0; i < 80; i++) {
    const y = i * 0.75;
    lines.push(
      <Line
        key={i}
        x1="0"
        y1={y}
        x2="100"
        y2={y}
        stroke={i % 2 ? '#000000' : '#FFFFFF'}
        strokeOpacity={i % 2 ? 0.012 : 0.008}
        strokeWidth={0.3}
      />,
    );
  }
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg width="100%" height="100%" viewBox="0 0 100 60" preserveAspectRatio="none">
        <Defs>
          <LinearGradient id="bm" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={hi} />
            <Stop offset="0.5" stopColor={mid} />
            <Stop offset="1" stopColor={lo} />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100" height="60" fill="url(#bm)" />
        {lines}
        {/* top sheen */}
        <Rect x="0" y="0" width="100" height="6" fill="#FFFFFF" opacity={0.06} />
      </Svg>
    </View>
  );
}

export type LedState = 'on' | 'idle' | 'off';

/** A glowing indicator lens: soft halo, domed lens, specular highlight. */
export function StatusLED({ state = 'idle', size = 22 }: { state?: LedState; size?: number }) {
  const { material } = useTheme();
  const color = state === 'on' ? material.ledOn : state === 'idle' ? material.ledIdle : material.ledOff;
  const glow = state === 'on' ? material.ledOnGlow : state === 'idle' ? material.ledIdleGlow : 'rgba(0,0,0,0)';
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Defs>
        <RadialGradient id="halo" cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor={glow} stopOpacity={0.9} />
          <Stop offset="1" stopColor={glow} stopOpacity={0} />
        </RadialGradient>
        <RadialGradient id="lens" cx="40%" cy="35%" r="65%">
          <Stop offset="0" stopColor="#FFFFFF" stopOpacity={state === 'off' ? 0.25 : 0.9} />
          <Stop offset="0.35" stopColor={color} />
          <Stop offset="1" stopColor={material.baseDeep} />
        </RadialGradient>
      </Defs>
      {/* recessed bezel */}
      <Circle cx="12" cy="12" r="7.5" fill={material.baseDeep} />
      {state !== 'off' ? <Circle cx="12" cy="12" r="11" fill="url(#halo)" /> : null}
      <Circle cx="12" cy="12" r="6" fill="url(#lens)" />
      <Circle cx="10" cy="9.5" r="1.6" fill="#FFFFFF" opacity={0.7} />
    </Svg>
  );
}

/** A machined Phillips/slot screw head, dropped into panel corners. */
export function Screw({ size = 16, angle = 35 }: { size?: number; angle?: number }) {
  const { material } = useTheme();
  const a = (angle * Math.PI) / 180;
  const dx = Math.cos(a) * 4.2;
  const dy = Math.sin(a) * 4.2;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Defs>
        <RadialGradient id="screw" cx="38%" cy="32%" r="75%">
          <Stop offset="0" stopColor={material.steelHi} />
          <Stop offset="0.7" stopColor={material.steel} />
          <Stop offset="1" stopColor={material.steelLo} />
        </RadialGradient>
      </Defs>
      <Circle cx="12" cy="12" r="9" fill={material.baseDeep} opacity={0.6} />
      <Circle cx="12" cy="12" r="8" fill="url(#screw)" stroke={material.groove} strokeWidth={0.75} />
      {/* slot with engraved depth: dark channel + light catch */}
      <Line x1={12 - dx} y1={12 - dy} x2={12 + dx} y2={12 + dy} stroke={material.baseDeep} strokeWidth={2} strokeLinecap="round" />
      <Line x1={12 - dx} y1={12 - dy + 0.6} x2={12 + dx} y2={12 + dy + 0.6} stroke="#FFFFFF" strokeOpacity={0.12} strokeWidth={0.7} strokeLinecap="round" />
    </Svg>
  );
}

/**
 * Letterpress-engraved label — text carved into metal. A dark fill with a light
 * highlight dropped just below the glyphs reads as debossed. Uses RN textShadow,
 * no SVG. Great for the mono spec labels on the deck.
 */
export function EngravedText({
  children,
  size = 11,
  tracking = 1.6,
  color,
  style,
}: {
  children: React.ReactNode;
  size?: number;
  tracking?: number;
  color?: string;
  style?: StyleProp<TextStyle>;
}) {
  const { fonts, material } = useTheme();
  return (
    <Text
      style={[
        {
          fontFamily: fonts.monoMedium,
          fontSize: size,
          letterSpacing: tracking,
          color: color ?? material.engraveText,
          textShadowColor: material.engraveLight,
          textShadowOffset: { width: 0, height: 1 },
          textShadowRadius: 0.5,
        },
        style,
      ]}>
      {children}
    </Text>
  );
}

/** A debossed input well — recessed tray with a dark top inner edge. */
export function Well({ children, style }: { children?: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const { material, radius } = useTheme();
  return (
    <View
      style={[
        {
          backgroundColor: material.well,
          borderRadius: radius.md,
          borderTopWidth: 1.5,
          borderTopColor: material.baseDeep,
          borderLeftWidth: 1,
          borderLeftColor: material.baseDeep,
          borderRightWidth: StyleSheet.hairlineWidth,
          borderRightColor: material.hairline,
          borderBottomWidth: 1,
          borderBottomColor: material.wellBottomGlow,
        },
        style,
      ]}>
      {children}
    </View>
  );
}
