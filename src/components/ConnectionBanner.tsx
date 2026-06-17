/**
 * ConnectionBanner — a thin, auto-hiding strip that appears only when the
 * agent socket isn't healthy, so the user always knows the live link's state.
 */
import React from 'react';
import { ActivityIndicator, View } from 'react-native';
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated';

import { Text } from './ui';
import { useTheme } from '@/theme/ThemeProvider';
import { useHermes } from '@/providers/HermesProvider';

export function ConnectionBanner() {
  const { colors } = useTheme();
  const { gatewayState } = useHermes();
  if (gatewayState === 'open' || gatewayState === 'idle') return null;

  const connecting = gatewayState === 'connecting';
  return (
    <Animated.View
      entering={FadeInUp.duration(180)}
      exiting={FadeOutUp.duration(160)}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        paddingVertical: 6,
        backgroundColor: connecting ? colors.warningSoft : colors.dangerSoft,
      }}>
      {connecting ? (
        <ActivityIndicator size="small" color={colors.warning} />
      ) : (
        <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: colors.danger }} />
      )}
      <Text variant="caption" weight="medium" color={connecting ? colors.warning : colors.danger}>
        {connecting ? 'Reconnecting to your agent…' : 'Disconnected — retrying'}
      </Text>
    </Animated.View>
  );
}
