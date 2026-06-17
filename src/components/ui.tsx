/**
 * Hermes UI primitives — thin, theme-bound building blocks so screens read
 * cleanly and stay on-brand (Instrument Serif display, Inter body, mono
 * technical; teal/amber/cream palette).
 */

import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  type PressableProps,
  StyleSheet,
  Text as RNText,
  type TextProps,
  View,
  type ViewProps,
  type ViewStyle,
} from 'react-native';
import * as Haptics from 'expo-haptics';

import { useTheme } from '@/theme/ThemeProvider';

type Variant =
  | 'display'
  | 'title'
  | 'h2'
  | 'h3'
  | 'body'
  | 'callout'
  | 'sub'
  | 'caption'
  | 'mono';

interface TText extends TextProps {
  variant?: Variant;
  color?: string;
  weight?: 'regular' | 'medium' | 'semibold';
  italic?: boolean;
  dim?: boolean;
}

export function Text({ variant = 'body', color, weight = 'regular', italic, dim, style, ...rest }: TText) {
  const { colors, fonts, type } = useTheme();
  const size = type[variant];
  let family: string = fonts.sans;
  if (variant === 'display' || variant === 'title') family = italic ? fonts.displayItalic : fonts.display;
  else if (variant === 'mono') family = weight === 'medium' ? fonts.monoMedium : fonts.mono;
  else if (weight === 'semibold') family = fonts.sansSemibold;
  else if (weight === 'medium') family = fonts.sansMedium;

  const lineHeight =
    variant === 'display' ? size * 1.04 : variant === 'title' ? size * 1.1 : size * 1.42;

  return (
    <RNText
      {...rest}
      style={[
        { fontFamily: family, fontSize: size, lineHeight, color: color ?? (dim ? colors.textSecondary : colors.text) },
        style,
      ]}
    />
  );
}

interface SurfaceProps extends ViewProps {
  elevated?: boolean;
  /** Recessed/debossed well (inputs, sunken trays) instead of a raised plate. */
  inset?: boolean;
  bordered?: boolean;
  radiusKey?: 'sm' | 'md' | 'lg' | 'xl';
}

/**
 * A machined metal plate. Raised by default — light catches the top lip, the
 * bottom falls into a dark groove, and it casts a shadow. `inset` flips the
 * bevel for a carved-in well. The depth is per-side border colors, not inset
 * shadows, so it renders the same on both platforms.
 */
export function Surface({ elevated, inset, bordered = true, radiusKey = 'lg', style, ...rest }: SurfaceProps) {
  const { material, radius } = useTheme();
  const r = radius[radiusKey];
  if (inset) {
    return (
      <View
        {...rest}
        style={[
          {
            backgroundColor: material.well,
            borderRadius: r,
            borderTopWidth: 1.5,
            borderTopColor: material.baseDeep, // shadowed top inner edge
            borderLeftWidth: 1,
            borderLeftColor: material.baseDeep,
            borderRightWidth: StyleSheet.hairlineWidth,
            borderRightColor: material.hairline,
            borderBottomWidth: 1,
            borderBottomColor: material.wellBottomGlow, // light pools at the bottom
          },
          style,
        ]}
      />
    );
  }
  return (
    <View
      {...rest}
      style={[
        {
          backgroundColor: material.panel,
          borderRadius: r,
          borderTopWidth: 1,
          borderTopColor: material.bevelTop, // lit top lip
          borderLeftWidth: StyleSheet.hairlineWidth,
          borderLeftColor: material.hairline,
          borderRightWidth: StyleSheet.hairlineWidth,
          borderRightColor: material.groove,
          borderBottomWidth: 1.5,
          borderBottomColor: material.groove, // bottom drops to shadow
        },
        bordered && null,
        styles.shadow,
        elevated && styles.shadowStrong,
        style,
      ]}
    />
  );
}

/** A thin metal divider: a dark engraved channel with a light catch beneath. */
export function Groove({ style }: { style?: ViewStyle }) {
  const { material } = useTheme();
  return (
    <View style={[{ height: 2 }, style]}>
      <View style={{ height: 1, backgroundColor: material.groove }} />
      <View style={{ height: 1, backgroundColor: material.bevelTop }} />
    </View>
  );
}

interface PillProps extends ViewProps {
  tint?: string;
  fg?: string;
}
export function Pill({ tint, fg, style, children, ...rest }: PillProps) {
  const { colors, radius } = useTheme();
  return (
    <View
      {...rest}
      style={[
        {
          alignSelf: 'flex-start',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 5,
          paddingHorizontal: 9,
          paddingVertical: 3,
          borderRadius: radius.pill,
          backgroundColor: tint ?? colors.primarySoft,
        },
        style,
      ]}>
      {typeof children === 'string' ? (
        <Text variant="caption" weight="medium" color={fg ?? colors.primary}>
          {children}
        </Text>
      ) : (
        children
      )}
    </View>
  );
}

interface ButtonProps extends PressableProps {
  title?: string;
  kind?: 'primary' | 'tonal' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
  icon?: React.ReactNode;
  haptic?: boolean;
  fullWidth?: boolean;
}

/**
 * A physical key. A convex metal cap with a lit top bevel and a shadowed bottom
 * lip that casts a drop shadow; pressing it compresses the cap (it sinks, the
 * shadow collapses) and fires a haptic — so the button feels mechanically real.
 */
export function Button({
  title,
  kind = 'primary',
  size = 'md',
  loading,
  icon,
  haptic = true,
  fullWidth,
  disabled,
  onPress,
  children,
  style,
  ...rest
}: ButtonProps) {
  const { material, colors, radius } = useTheme();
  const pad = size === 'sm' ? { v: 9, h: 15 } : size === 'lg' ? { v: 17, h: 24 } : { v: 13, h: 19 };

  // face, lit top bevel, shadowed bottom lip, and foreground per kind
  const skin =
    kind === 'primary'
      ? { face: material.bronze, top: material.bronzeHi, bot: material.bronzeLo, fg: colors.primaryFg }
      : kind === 'danger'
        ? { face: colors.danger, top: '#E58A66', bot: '#7E3015', fg: '#fff' }
        : kind === 'tonal'
          ? { face: material.steel, top: material.steelHi, bot: material.steelLo, fg: colors.text }
          : { face: 'transparent', top: material.hairline, bot: material.groove, fg: colors.text };
  const ghost = kind === 'ghost';

  return (
    <Pressable
      {...rest}
      disabled={disabled || loading}
      onPress={(e) => {
        if (haptic) Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
        onPress?.(e);
      }}
      style={({ pressed }) => [
        {
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          paddingVertical: pad.v,
          paddingHorizontal: pad.h,
          borderRadius: radius.md,
          backgroundColor: skin.face,
          borderTopWidth: 1,
          borderTopColor: skin.top,
          borderLeftWidth: StyleSheet.hairlineWidth,
          borderLeftColor: ghost ? skin.top : material.hairline,
          borderRightWidth: StyleSheet.hairlineWidth,
          borderRightColor: skin.bot,
          borderBottomWidth: 2,
          borderBottomColor: skin.bot,
          alignSelf: fullWidth ? 'stretch' : 'flex-start',
          opacity: disabled ? 0.4 : 1,
          transform: [{ translateY: pressed ? 1.5 : 0 }],
        },
        !ghost && (disabled ? null : styles.shadow),
        // compress: kill the cast shadow on press so it reads as "pushed in"
        !ghost && { shadowOpacity: pressed ? 0 : 0.32, elevation: pressed ? 0 : 4 },
        style as ViewStyle,
      ]}>
      {loading ? (
        <ActivityIndicator color={skin.fg} size="small" />
      ) : (
        <>
          {icon}
          {title ? (
            <Text variant="callout" weight="semibold" color={skin.fg}>
              {title}
            </Text>
          ) : (
            children
          )}
        </>
      )}
    </Pressable>
  );
}

export function Divider() {
  return <Groove style={{ marginVertical: 2 }} />;
}

const styles = StyleSheet.create({
  shadow: {
    shadowColor: '#000',
    shadowOpacity: 0.32,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
    elevation: 4,
  },
  shadowStrong: {
    shadowColor: '#000',
    shadowOpacity: 0.45,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 10 },
    elevation: 10,
  },
});
