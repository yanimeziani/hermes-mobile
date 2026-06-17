/**
 * Notifications.
 *
 * Hermes talks directly to your Hermes (no relay), so the dependable channel
 * is **local** notifications fired from the live gateway socket: when the app
 * is backgrounded (but the socket is still alive) and the agent finishes a
 * turn, completes a background/scheduled task, or needs an approval, you get a
 * heads-up.
 *
 * We also register for an Expo **push token** when an EAS projectId is present,
 * so a future server-side push (e.g. a Hermes mobile adapter) can wake the app
 * even after the OS tears down the socket. Absent a projectId this is a no-op.
 */

import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import Constants from 'expo-constants';
import { Platform } from 'react-native';

let configured = false;

export function configureNotifications() {
  if (configured) return;
  configured = true;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

export async function ensureAndroidChannel() {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync('agent', {
    name: 'Agent activity',
    importance: Notifications.AndroidImportance.HIGH,
    vibrationPattern: [0, 120, 60, 120],
    lightColor: '#1D7C78',
  });
  await Notifications.setNotificationChannelAsync('approvals', {
    name: 'Approvals',
    importance: Notifications.AndroidImportance.MAX,
    vibrationPattern: [0, 200, 80, 200],
    lightColor: '#B96F15',
  });
}

export async function requestNotificationPermission(): Promise<boolean> {
  const settings = await Notifications.getPermissionsAsync();
  if (settings.granted || settings.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL) return true;
  const req = await Notifications.requestPermissionsAsync();
  return req.granted;
}

/** Best-effort Expo push token. Returns null without an EAS projectId or on a simulator. */
export async function registerForPushToken(): Promise<string | null> {
  if (!Device.isDevice) return null;
  const projectId =
    Constants.expoConfig?.extra?.eas?.projectId ?? (Constants as any)?.easConfig?.projectId;
  if (!projectId) return null;
  try {
    const ok = await requestNotificationPermission();
    if (!ok) return null;
    const token = await Notifications.getExpoPushTokenAsync({ projectId });
    return token.data;
  } catch {
    return null;
  }
}

interface LocalArgs {
  title: string;
  body: string;
  channel?: 'agent' | 'approvals';
  data?: Record<string, any>;
}

export async function presentLocal({ title, body, channel = 'agent', data }: LocalArgs) {
  await Notifications.scheduleNotificationAsync({
    content: {
      title,
      body,
      data: data ?? {},
      ...(Platform.OS === 'android' ? { channelId: channel } : {}),
    },
    trigger: null, // immediate
  });
}
