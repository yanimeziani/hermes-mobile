/**
 * Hermes mark — a skeuomorphic cloud with a brass gear seated inside it and a
 * teal status LED at the hub: the agent core, alive. Mirrors the web/app-icon
 * mark (brand/hermes-mark.svg).
 *
 * Two renderings:
 *  - <Logo/>: monochrome glyph that tints to the active brand color — for
 *    chrome (headers, empty states) where it sits on the metal.
 *  - <LogoBadge/>: the full-color mark on a machined plate, for splash/about
 *    moments where the brand stands alone.
 */

import React from 'react';
import { Text as RNText } from 'react-native';
import Svg, { Circle, Defs, G, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';

import { useTheme } from '@/theme/ThemeProvider';

const CLOUD =
  'M16 47 a9 9 0 0 1 -1.6 -18 a6 6 0 0 1 0.8 -0.5 a11 11 0 0 1 21.2 -2.6 a8.5 8.5 0 0 1 11.6 6.8 a7.6 7.6 0 0 1 -1.9 14.4 Z';
const TOOTH_ANGLES = [0, 45, 90, 135, 180, 225, 270, 315];

/** Monochrome cloud+gear glyph (no tile) — tints like an icon. */
export function Logo({ size = 28, color }: { size?: number; color?: string }) {
  const { colors } = useTheme();
  const c = color ?? colors.primary;
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64" fill="none">
      <Path d={CLOUD} fill={c} fillOpacity={0.14} stroke={c} strokeWidth={1.5} strokeLinejoin="round" />
      <G transform="translate(40 33)">
        {TOOTH_ANGLES.map((a) => (
          <Rect key={a} x={-1.4} y={-15} width={2.8} height={4.2} rx={1} fill={c} transform={`rotate(${a})`} />
        ))}
        <Circle r={11.5} fill="none" stroke={c} strokeWidth={1.6} />
        <Circle r={7.6} fill="none" stroke={c} strokeWidth={1.2} strokeOpacity={0.7} />
        <Circle r={3} fill={c} />
      </G>
    </Svg>
  );
}

/** Full-color brand mark on a machined plate — mirrors the app icon. */
export function LogoBadge({ size = 48 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64">
      <Defs>
        <LinearGradient id="irPlate" x1="0" y1="0" x2="64" y2="64">
          <Stop offset="0" stopColor="#34393f" />
          <Stop offset="1" stopColor="#15181b" />
        </LinearGradient>
        <LinearGradient id="irSteel" x1="12" y1="20" x2="54" y2="48">
          <Stop offset="0" stopColor="#434b52" />
          <Stop offset="0.5" stopColor="#2c3238" />
          <Stop offset="1" stopColor="#1b1f23" />
        </LinearGradient>
        <LinearGradient id="irBrass" x1="28" y1="22" x2="50" y2="46">
          <Stop offset="0" stopColor="#e7b566" />
          <Stop offset="0.5" stopColor="#c58a3d" />
          <Stop offset="1" stopColor="#8a5f24" />
        </LinearGradient>
        <RadialGradient id="irLed" cx="0.5" cy="0.4" r="0.7">
          <Stop offset="0" stopColor="#9af0d6" />
          <Stop offset="0.5" stopColor="#1d7c78" />
          <Stop offset="1" stopColor="#0c3b39" />
        </RadialGradient>
      </Defs>
      <Rect width={64} height={64} rx={14} fill="url(#irPlate)" />
      <Path d={CLOUD} fill="url(#irSteel)" stroke="#0a0c0d" strokeWidth={1.4} strokeLinejoin="round" />
      <G transform="translate(40 33)">
        {TOOTH_ANGLES.map((a) => (
          <Rect
            key={a}
            x={-1.4}
            y={-15}
            width={2.8}
            height={4.2}
            rx={1}
            fill="url(#irBrass)"
            stroke="#5b3d16"
            strokeWidth={0.5}
            transform={`rotate(${a})`}
          />
        ))}
        <Circle r={11.5} fill="url(#irBrass)" stroke="#5b3d16" strokeWidth={0.8} />
        <Circle r={8} fill="none" stroke="#5b3d16" strokeWidth={1.2} strokeOpacity={0.7} />
        <Circle r={4.4} fill="#241a0c" stroke="#5b3d16" strokeWidth={0.6} />
        <Circle r={2.6} fill="url(#irLed)" />
        <Circle cx={-0.8} cy={-0.8} r={0.9} fill="#d8fff1" fillOpacity={0.85} />
      </G>
    </Svg>
  );
}

export function Wordmark({ size = 22, color }: { size?: number; color?: string }) {
  const { colors, fonts } = useTheme();
  return (
    <RNText style={{ fontFamily: fonts.display, fontSize: size, color: color ?? colors.text, letterSpacing: 0.3 }}>
      Hermes
    </RNText>
  );
}
