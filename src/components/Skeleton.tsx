/** Skeleton — shimmering placeholder for perceived-performance loading states. */
import React, { useEffect } from 'react';
import { View, type ViewStyle, StyleSheet } from 'react-native';
import Animated, { useSharedValue, useAnimatedStyle, withRepeat, withTiming, Easing } from 'react-native-reanimated';

import { useTheme } from '@/theme/ThemeProvider';

export function Skeleton({ width, height, radius: r, style }: { width?: number | string; height?: number; radius?: number; style?: ViewStyle }) {
  const { colors, radius } = useTheme();
  const o = useSharedValue(0.5);
  useEffect(() => {
    o.value = withRepeat(withTiming(1, { duration: 850, easing: Easing.inOut(Easing.ease) }), -1, true);
  }, [o]);
  const anim = useAnimatedStyle(() => ({ opacity: o.value }));
  return (
    <Animated.View
      style={[
        { width: (width as any) ?? '100%', height: height ?? 14, borderRadius: r ?? radius.sm, backgroundColor: colors.shimmer },
        anim,
        style,
      ]}
    />
  );
}

/** A session-row shaped skeleton, matching the real list item layout. */
export function SessionRowSkeleton() {
  const { colors, radius } = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: 12, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }}>
      <Skeleton width={38} height={38} radius={radius.md} />
      <View style={{ flex: 1, gap: 8, paddingTop: 2 }}>
        <Skeleton width="55%" height={14} />
        <Skeleton width="80%" height={11} />
        <Skeleton width="35%" height={10} />
      </View>
    </View>
  );
}

export function SessionListSkeleton({ rows = 7 }: { rows?: number }) {
  return (
    <View style={{ paddingHorizontal: 16 }}>
      {Array.from({ length: rows }).map((_, i) => (
        <SessionRowSkeleton key={i} />
      ))}
    </View>
  );
}
