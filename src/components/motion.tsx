/**
 * motion — the life layer that turns the static instrument into an experience.
 * Built on RN's Animated (no worklets/babel dependency, works on native + web,
 * safe to ship over OTA): a power-on boot reveal, a specular glint that sweeps
 * the metal as it lights up, and an ambient breathing pulse for the link LED.
 */

import React, { useEffect, useState } from 'react';
import { Animated, Easing, StyleSheet, View, type ViewStyle } from 'react-native';

// Lazy, stable Animated.Value — survives re-renders like a ref, but reading it
// in render is lint-clean (it's state, not a ref access during render).
const useAnimatedValue = (initial: number) => useState(() => new Animated.Value(initial))[0];

/** Boot reveal: rises, fades and settles into place. Stagger via `delay`. */
export function PowerOn({
  children,
  delay = 0,
  distance = 16,
  style,
}: {
  children: React.ReactNode;
  delay?: number;
  distance?: number;
  style?: ViewStyle;
}) {
  const t = useAnimatedValue(0);
  useEffect(() => {
    const anim = Animated.timing(t, {
      toValue: 1,
      duration: 560,
      delay,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    anim.start();
    return () => anim.stop();
  }, [t, delay]);
  return (
    <Animated.View
      style={[
        style,
        {
          opacity: t,
          transform: [
            { translateY: t.interpolate({ inputRange: [0, 1], outputRange: [distance, 0] }) },
            { scale: t.interpolate({ inputRange: [0, 1], outputRange: [0.985, 1] }) },
          ],
        },
      ]}>
      {children}
    </Animated.View>
  );
}

/** Ambient pulse — the LED breathes when idle, faster when `active`. */
export function Breathe({
  children,
  active = false,
  style,
}: {
  children: React.ReactNode;
  active?: boolean;
  style?: ViewStyle;
}) {
  const v = useAnimatedValue(1);
  useEffect(() => {
    const lo = active ? 0.45 : 0.72;
    const dur = active ? 460 : 1700;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(v, { toValue: lo, duration: dur, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        Animated.timing(v, { toValue: 1, duration: dur, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [v, active]);
  return (
    <Animated.View
      style={[
        style,
        { opacity: v, transform: [{ scale: v.interpolate({ inputRange: [0.45, 1], outputRange: [0.965, 1] }) }] },
      ]}>
      {children}
    </Animated.View>
  );
}

/**
 * A specular glint that sweeps once across a clipped metal surface when it
 * powers on — the light catching the brushed face. Render inside an
 * overflow:hidden parent; it self-clips and is pointer-transparent.
 */
export function SpecularSweep({ width, delay = 220 }: { width: number; delay?: number }) {
  const x = useAnimatedValue(0);
  useEffect(() => {
    const anim = Animated.timing(x, {
      toValue: 1,
      duration: 950,
      delay,
      easing: Easing.inOut(Easing.quad),
      useNativeDriver: true,
    });
    anim.start();
    return () => anim.stop();
  }, [x, delay]);
  const band = 120;
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        {
          opacity: x.interpolate({ inputRange: [0, 0.15, 0.85, 1], outputRange: [0, 1, 1, 0] }),
          transform: [
            { translateX: x.interpolate({ inputRange: [0, 1], outputRange: [-band, width + band] }) },
            { rotate: '18deg' },
          ],
        },
      ]}>
      <View
        style={{
          width: band,
          height: '180%',
          marginTop: '-40%',
          backgroundColor: '#FFFFFF',
          opacity: 0.07,
        }}
      />
    </Animated.View>
  );
}
