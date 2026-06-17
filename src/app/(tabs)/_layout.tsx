import React, { useSyncExternalStore } from 'react';
import { Tabs } from 'expo-router';
import { StyleSheet, View, useWindowDimensions } from 'react-native';

import { TabBarIcon } from '@/components/TabBarIcon';
import { BrushedMetal } from '@/components/Skeuomorph';
import { chatStore } from '@/hooks/chatStore';
import { useTheme } from '@/theme/ThemeProvider';

/** Wide screens (desktop web, tablets) get a side rail; phones keep the floating bottom bar. */
const SIDENAV_MIN_WIDTH = 900;

export default function TabsLayout() {
  const { colors, material, radius, type } = useTheme();
  const { width } = useWindowDimensions();
  const wide = width >= SIDENAV_MIN_WIDTH;
  useSyncExternalStore(
    (cb) => chatStore.subscribeAll(cb),
    () => chatStore.snapshotVersion(),
    () => 0,
  );
  const approvalCount = chatStore.pendingApprovalsAcrossSessions().length;

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        // React Navigation's scene container defaults to its LIGHT theme
        // (white) — every tab page must sit on the instrument's own metal.
        sceneStyle: { backgroundColor: colors.bg },
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textTertiary,
        tabBarHideOnKeyboard: !wide,
        // React Navigation requires the material variant for side placement.
        tabBarPosition: wide ? 'left' : 'bottom',
        tabBarVariant: wide ? 'material' : 'uikit',
        tabBarLabelPosition: wide ? 'beside-icon' : undefined,
        tabBarStyle: wide
          ? {
              // Machined side rail — same metal, grooved edge toward content.
              width: 232,
              paddingTop: 24,
              paddingHorizontal: 12,
              borderRightWidth: 1.5,
              borderRightColor: material.groove,
              borderTopWidth: 0,
              backgroundColor: 'transparent',
              shadowColor: '#000',
              shadowOpacity: 0.35,
              shadowRadius: 18,
              shadowOffset: { width: 6, height: 0 },
            }
          : {
              position: 'absolute',
              left: 14,
              right: 14,
              bottom: 10,
              height: 72,
              paddingTop: 8,
              paddingBottom: 8,
              borderRadius: radius.xl,
              borderTopWidth: 1,
              borderTopColor: material.bevelTopStrong,
              borderBottomWidth: 2,
              borderBottomColor: material.groove,
              borderLeftWidth: StyleSheet.hairlineWidth,
              borderLeftColor: material.hairline,
              borderRightWidth: StyleSheet.hairlineWidth,
              borderRightColor: material.groove,
              backgroundColor: 'transparent',
              shadowColor: '#000',
              shadowOpacity: 0.5,
              shadowRadius: 22,
              shadowOffset: { width: 0, height: 12 },
              elevation: 14,
              overflow: 'hidden',
            },
        tabBarItemStyle: wide
          ? {
              borderRadius: radius.md,
              marginBottom: 6,
              paddingVertical: 4,
              justifyContent: 'flex-start',
            }
          : { borderRadius: radius.lg },
        // A brushed-steel rail instead of frosted glass — same device material.
        tabBarBackground: () => (
          <View style={StyleSheet.absoluteFill}>
            <BrushedMetal />
          </View>
        ),
        tabBarLabelStyle: {
          fontFamily: 'Inter-Medium',
          fontSize: wide ? type.sub : type.caption,
          ...(wide ? { marginLeft: 8 } : null),
        },
      }}>
      <Tabs.Screen
        name="index"
        options={{
          title: 'Sessions',
          tabBarIcon: ({ color, focused }) => (
            <TabBarIcon name="sessions" color={String(color)} focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="jobs"
        options={{
          title: 'Schedules',
          tabBarIcon: ({ color, focused }) => (
            <TabBarIcon name="jobs" color={String(color)} focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="approvals"
        options={{
          title: 'Approvals',
          tabBarBadge: approvalCount || undefined,
          tabBarBadgeStyle: {
            backgroundColor: colors.warning,
            color: colors.bg,
            fontFamily: 'Inter-SemiBold',
          },
          tabBarIcon: ({ color, focused }) => (
            <TabBarIcon name="approvals" color={String(color)} focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="skills"
        options={{
          title: 'Skills',
          tabBarIcon: ({ color, focused }) => (
            <TabBarIcon name="skills" color={String(color)} focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'Settings',
          tabBarIcon: ({ color, focused }) => (
            <TabBarIcon name="settings" color={String(color)} focused={focused} />
          ),
        }}
      />
    </Tabs>
  );
}
