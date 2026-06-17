/**
 * HermesProvider — owns the active connection, a single REST client, and a
 * single live GatewayClient (WebSocket) for the whole app. Reconnects the
 * socket when the app returns to the foreground so a backgrounded phone
 * re-attaches to running agent work.
 *
 * NOTE: the effects below sync external resources (saved connections, a live
 * socket) into React state. That necessarily means setState inside effects —
 * the canonical pattern React endorses — so the set-state-in-effect rule is
 * disabled for this file by design, not by oversight.
 */
/* eslint-disable react-hooks/set-state-in-effect */

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { router } from 'expo-router';
import * as Notifications from 'expo-notifications';
import * as Linking from 'expo-linking';

import { parsePairing } from '@/lib/pairing';

import { HermesClient } from '@/api/client';
import {
  configureNotifications,
  ensureAndroidChannel,
  presentLocal,
  registerForPushToken,
  requestNotificationPermission,
} from '@/lib/notifications';
import type { GatewayEvent } from '@/api/types';
import {
  ConnectionContext,
  addConnection,
  getActiveConnection,
  loadConnections,
  removeConnection,
  setActiveConnectionId,
  type Connection,
  type ConnectionContextValue,
} from '@/api/connection';
import { GatewayClient, type ConnectionState } from '@/api/gateway';
import { chatStore } from '@/hooks/chatStore';

interface HermesRuntime {
  client: HermesClient | null;
  gateway: GatewayClient | null;
  gatewayState: ConnectionState;
  /** Expo push token, if registered (requires an EAS projectId + a real device). */
  pushToken: string | null;
}

const RuntimeContext = createContext<HermesRuntime>({
  client: null,
  gateway: null,
  gatewayState: 'idle',
  pushToken: null,
});

export function HermesProvider({ children }: { children: React.ReactNode }) {
  const [connection, setConnection] = useState<Connection | null>(null);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [ready, setReady] = useState(false);
  const [gatewayState, setGatewayState] = useState<ConnectionState>('idle');
  const [gateway, setGateway] = useState<GatewayClient | null>(null);
  const [pushToken, setPushToken] = useState<string | null>(null);
  const gatewayRef = useRef<GatewayClient | null>(null);
  const appActiveRef = useRef(true);

  const refresh = useCallback(async () => {
    const [conns, active] = await Promise.all([loadConnections(), getActiveConnection()]);
    setConnections(conns);
    setConnection(active);
    setReady(true);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Deep-link pairing — a host (or you) can hand the app a connection via a
  //   hermes://connect?url=<gateway>&token=<token>&label=<name>
  // link, captured both on a cold start (getInitialURL) and while running (the
  // 'url' event). addConnection dedupes by baseUrl (token updated in place), so
  // re-opening a link refreshes rather than duplicates.
  useEffect(() => {
    let cancelled = false;
    const pair = async (url: string | null) => {
      if (!url || cancelled) return;
      const p = parsePairing(url);
      if (!p?.url) return;
      await addConnection({
        label: p.label ?? '',
        baseUrl: p.url,
        token: p.token ?? '',
        authMode: 'bearer',
        persona: p.persona,
      });
      await refresh();
      router.replace('/');
    };
    void Linking.getInitialURL().then(pair);
    const sub = Linking.addEventListener('url', (e: { url: string }) => void pair(e.url));
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [refresh]);

  // One-time notification setup: handler, Android channels, permission, token.
  useEffect(() => {
    configureNotifications();
    void (async () => {
      await ensureAndroidChannel();
      await requestNotificationPermission();
      const token = await registerForPushToken();
      if (token) setPushToken(token);
    })();
    // Tapping a notification opens the relevant session.
    const sub = Notifications.addNotificationResponseReceivedListener((resp) => {
      const sid = resp.notification.request.content.data?.sessionId as string | undefined;
      if (sid) router.push(`/chat/${sid}`);
    });
    return () => sub.remove();
  }, []);

  // (Re)build the gateway whenever the active connection changes.
  useEffect(() => {
    if (!connection) {
      gatewayRef.current = null;
      setGateway(null);
      return;
    }
    const gw = new GatewayClient(connection);
    gatewayRef.current = gw;
    setGateway(gw);
    const offState = gw.onState(setGatewayState);

    // The chatStore folds EVERY session's live events for the life of this
    // socket — chats stay current while unmounted, so leaving/switching chats
    // never loses streamed state. Screens subscribe via useChatSession.
    chatStore.bindGateway(gw, connection.baseUrl);

    // Bridge live agent events → local notifications when backgrounded.
    const offEvent = gw.on('*', (ev: GatewayEvent) => {
      if (appActiveRef.current) return; // foreground UI already shows it
      const sid = ev.session_id;
      const data = sid ? { sessionId: sid } : undefined;
      if (ev.type === 'approval.request' || ev.type === 'sudo.request') {
        void presentLocal({
          title: 'Approval needed',
          body: `Hermes wants to run ${ev.payload?.tool_name ?? 'a tool'}.`,
          channel: 'approvals',
          data,
        });
      } else if (ev.type === 'background.complete') {
        void presentLocal({ title: 'Task finished', body: 'A background task completed.', data });
      } else if (ev.type === 'message.complete') {
        void presentLocal({ title: 'Hermes replied', body: 'Tap to read the response.', data });
      }
    });

    gw.connect().catch(() => {});
    return () => {
      offState();
      offEvent();
      chatStore.unbindGateway();
      gw.close();
      gatewayRef.current = null;
    };
  }, [connection]);

  // Track foreground state; on foreground, ensure socket alive.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s: AppStateStatus) => {
      appActiveRef.current = s === 'active';
      if (s === 'active') gatewayRef.current?.reconnectNow();
    });
    return () => sub.remove();
  }, []);

  const connect = useCallback<ConnectionContextValue['connect']>(
    async (input) => {
      const conn = await addConnection({
        cloudAgentId: input.cloudAgentId,
        label: input.label,
        baseUrl: input.baseUrl,
        token: input.token,
        authMode: input.authMode,
        persona: input.persona,
      });
      await refresh();
      return conn;
    },
    [refresh],
  );

  const switchTo = useCallback<ConnectionContextValue['switchTo']>(
    async (id) => {
      await setActiveConnectionId(id);
      await refresh();
    },
    [refresh],
  );

  const remove = useCallback<ConnectionContextValue['remove']>(
    async (id) => {
      await removeConnection(id);
      await refresh();
    },
    [refresh],
  );

  const connectionValue = useMemo<ConnectionContextValue>(
    () => ({ connection, connections, ready, connect, switchTo, remove, refresh }),
    [connection, connections, ready, connect, switchTo, remove, refresh],
  );

  const runtime = useMemo<HermesRuntime>(
    () => ({
      client: connection ? new HermesClient(connection) : null,
      gateway,
      gatewayState,
      pushToken,
    }),
    [connection, gateway, gatewayState, pushToken],
  );

  return (
    <ConnectionContext.Provider value={connectionValue}>
      <RuntimeContext.Provider value={runtime}>{children}</RuntimeContext.Provider>
    </ConnectionContext.Provider>
  );
}

export function useHermes(): HermesRuntime {
  return useContext(RuntimeContext);
}
