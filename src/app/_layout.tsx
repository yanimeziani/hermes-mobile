import React, { useEffect } from 'react';
import { View } from 'react-native';
import { Stack, useGlobalSearchParams, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useFonts, InstrumentSerif_400Regular, InstrumentSerif_400Regular_Italic } from '@expo-google-fonts/instrument-serif';
import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold } from '@expo-google-fonts/inter';
import { JetBrainsMono_400Regular, JetBrainsMono_500Medium } from '@expo-google-fonts/jetbrains-mono';

import { HermesThemeProvider, useTheme } from '@/theme/ThemeProvider';
import { HermesProvider } from '@/providers/HermesProvider';
import { useConnection } from '@/api/connection';

SplashScreen.preventAutoHideAsync().catch(() => {});

export default function RootLayout() {
  const [fontsLoaded] = useFonts({
    InstrumentSerif: InstrumentSerif_400Regular,
    'InstrumentSerif-Italic': InstrumentSerif_400Regular_Italic,
    Inter: Inter_400Regular,
    'Inter-Medium': Inter_500Medium,
    'Inter-SemiBold': Inter_600SemiBold,
    JetBrainsMono: JetBrainsMono_400Regular,
    'JetBrainsMono-Medium': JetBrainsMono_500Medium,
  });

  useEffect(() => {
    if (fontsLoaded) SplashScreen.hideAsync().catch(() => {});
  }, [fontsLoaded]);

  // OTA policy (security): we do NOT silently fetch-and-reload arbitrary JS on
  // launch — this app holds SecureStore tokens + mic/camera + local-network
  // access, so a silent push would be a supply-chain takeover vector. We rely
  // on expo-updates' default (background download, apply on the next natural
  // cold start). Before commercial distribution, OTA must be code-signed with a
  // key held outside the EAS account (see AGENTS.md). If we ever re-introduce
  // an in-app "update ready — reload?" affordance, it must be user-initiated
  // and signature-verified.

  if (!fontsLoaded) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <HermesThemeProvider>
        <HermesProvider>
          <ThemedShell />
        </HermesProvider>
      </HermesThemeProvider>
    </GestureHandlerRootView>
  );
}

function ThemedShell() {
  const { colors, scheme } = useTheme();
  const { connection, ready } = useConnection();
  const router = useRouter();
  const segments = useSegments();
  const params = useGlobalSearchParams<{ editId?: string; add?: string; url?: string }>();

  // Gate: no saved connection → send to the connect screen. The entry screens
  // (manual connect, the first-run tutorial) are exempt from the forward bounce.
  // The reverse bounce (connected → leave /connect) stays scoped to /connect
  // only, and not when opened intentionally (edit / add agent / QR pairing).
  useEffect(() => {
    if (!ready) return;
    const root = segments[0];
    const onEntry = root === 'connect' || root === 'onboarding';
    const intentional = !!(params.editId || params.add || params.url);
    if (!connection && !onEntry) router.replace('/connect');
    else if (connection && root === 'connect' && !intentional) router.replace('/');
  }, [ready, connection, segments, router, params.editId, params.add, params.url]);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.bg },
          animation: 'slide_from_right',
        }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="connect" options={{ animation: 'fade' }} />
        <Stack.Screen
          name="chat/[id]"
          options={{ animation: 'slide_from_bottom', presentation: 'card' }}
        />
        <Stack.Screen name="channels" />
        <Stack.Screen name="logs" />
        <Stack.Screen name="system" />
        <Stack.Screen name="analytics" />
      </Stack>
    </View>
  );
}
