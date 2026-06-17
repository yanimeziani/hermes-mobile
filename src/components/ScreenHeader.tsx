/** ScreenHeader — back button + title for pushed (non-tab) pages. */
import React from 'react';
import { Pressable, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SymbolView } from 'expo-symbols';

import { Text } from './ui';
import { useTheme } from '@/theme/ThemeProvider';

export function ScreenHeader({ title, right }: { title: string; right?: React.ReactNode }) {
  const { colors, space } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  return (
    <View
      style={{
        paddingTop: insets.top + 6,
        paddingBottom: 8,
        paddingHorizontal: space.sm,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
      }}>
      <Pressable onPress={() => router.back()} hitSlop={10} style={{ padding: 8 }}>
        <SymbolView name="chevron.left" size={20} tintColor={colors.text} fallback={<Text>‹</Text>} />
      </Pressable>
      <Text variant="h3" weight="semibold" style={{ flex: 1 }} numberOfLines={1}>
        {title}
      </Text>
      {right}
    </View>
  );
}
