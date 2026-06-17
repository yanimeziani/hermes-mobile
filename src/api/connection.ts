/**
 * Connection store — where Hermes remembers which Hermes it talks to.
 *
 * A "connection" is just a base URL (your VPS / Tailscale hostname) plus an
 * auth token. Stored in the device keychain via expo-secure-store on native
 * (localStorage on web previews). Supports multiple saved servers so you can
 * keep e.g. a home VPS and a work box.
 */

import * as SecureStore from 'expo-secure-store';
import { createContext, useContext } from 'react';
import { Platform } from 'react-native';

import type { Persona } from '../lib/personas.ts';
import { hostFromValue, normalizeBaseUrlValue, upsertConnectionList } from './connectionModel.ts';

const STORE_KEY = 'hermes.connections.v1';
const ACTIVE_KEY = 'hermes.activeConnection.v1';

export interface Connection {
  id: string;
  /** Stable Hermes roster id; survives gateway hostname changes. */
  cloudAgentId?: string;
  label: string;
  /** e.g. https://hermes.com */
  baseUrl: string;
  token: string;
  /** how this host authenticates:
   *   • 'bearer'        → Authorization: Bearer <token> (api_server)
   *   • 'session-token' → X-Hermes-Session-Token (dashboard/web_server)
   *   • 'cookie'        → web only; token is '' and the same-origin HttpOnly
   *                       'hermes_session' cookie (Sign in with Google)
   *                       authenticates every request. */
  authMode: 'bearer' | 'session-token' | 'cookie';
  /** which world this agent serves (family/business/…); absent on legacy saves → 'personal' */
  persona?: Persona;
  createdAt: number;
}

function rid(): string {
  // No Math.random reliance on crypto; good enough for a local id.
  return 'conn_' + Date.now().toString(36) + '_' + Math.floor(Math.random() * 1e6).toString(36);
}

export function normalizeBaseUrl(raw: string): string {
  return normalizeBaseUrlValue(raw);
}

export async function loadConnections(): Promise<Connection[]> {
  try {
    const raw = await storageGet(STORE_KEY);
    if (!raw) return [];
    return JSON.parse(raw) as Connection[];
  } catch {
    return [];
  }
}

export async function saveConnections(conns: Connection[]): Promise<void> {
  await storageSet(STORE_KEY, JSON.stringify(conns));
}

export async function addConnection(input: {
  cloudAgentId?: string;
  label: string;
  baseUrl: string;
  token: string;
  authMode?: Connection['authMode'];
  persona?: Persona;
}): Promise<Connection> {
  const conns = await loadConnections();
  const { connection: conn, connections } = upsertConnectionList(conns, input, { now: Date.now(), makeId: rid });
  await saveConnections(connections);
  await setActiveConnectionId(conn.id);
  return conn;
}

export async function updateConnection(
  id: string,
  patch: Partial<Pick<Connection, 'cloudAgentId' | 'label' | 'baseUrl' | 'token' | 'authMode' | 'persona'>>,
): Promise<Connection | null> {
  const conns = await loadConnections();
  const existing = conns.find((c) => c.id === id);
  if (!existing) return null;
  const next: Connection = {
    ...existing,
    ...patch,
    label: (patch.label ?? existing.label).trim() || hostFrom(patch.baseUrl ?? existing.baseUrl),
    baseUrl: normalizeBaseUrl(patch.baseUrl ?? existing.baseUrl),
    token: (patch.token ?? existing.token).trim(),
  };
  await saveConnections(conns.map((c) => (c.id === id ? next : c)));
  return next;
}

export async function removeConnection(id: string): Promise<void> {
  const conns = await loadConnections();
  const next = conns.filter((c) => c.id !== id);
  await saveConnections(next);
  const active = await getActiveConnectionId();
  if (active === id) await setActiveConnectionId(next[0]?.id ?? null);
}

export async function getActiveConnectionId(): Promise<string | null> {
  return storageGet(ACTIVE_KEY);
}

export async function setActiveConnectionId(id: string | null): Promise<void> {
  if (id) await storageSet(ACTIVE_KEY, id);
  else await storageDelete(ACTIVE_KEY);
}

export async function getActiveConnection(): Promise<Connection | null> {
  const [conns, id] = await Promise.all([loadConnections(), getActiveConnectionId()]);
  if (!conns.length) return null;
  return conns.find((c) => c.id === id) ?? conns[0];
}

export function hostFrom(url: string): string {
  return hostFromValue(url);
}

/**
 * The connection input for the WEB "Sign in with Google" cookie flow. After the
 * server sets the same-origin HttpOnly 'hermes_session' cookie and 302s to
 * /app, the app is authenticated with NO token in JS — so we save a tokenless,
 * cookie-mode connection pointed at the current origin. Use as:
 *   await addConnection(webOriginConnectionInput())
 * (web only; window.location.origin is required.)
 */
export function webOriginConnectionInput(): {
  label: string;
  baseUrl: string;
  token: string;
  authMode: Connection['authMode'];
} {
  const origin =
    (typeof window !== 'undefined' && window.location?.origin) || 'https://hermes.com';
  return { label: 'This device', baseUrl: origin, token: '', authMode: 'cookie' };
}

async function storageGet(key: string): Promise<string | null> {
  if (Platform.OS === 'web') return globalThis.localStorage?.getItem(key) ?? null;
  return SecureStore.getItemAsync(key);
}

async function storageSet(key: string, value: string): Promise<void> {
  if (Platform.OS === 'web') {
    globalThis.localStorage?.setItem(key, value);
    return;
  }
  await SecureStore.setItemAsync(key, value);
}

async function storageDelete(key: string): Promise<void> {
  if (Platform.OS === 'web') {
    globalThis.localStorage?.removeItem(key);
    return;
  }
  await SecureStore.deleteItemAsync(key);
}

// ---- React context ----

export interface ConnectionContextValue {
  connection: Connection | null;
  connections: Connection[];
  ready: boolean;
  connect: (input: {
    cloudAgentId?: string;
    label: string;
    baseUrl: string;
    token: string;
    authMode?: Connection['authMode'];
    persona?: Persona;
  }) => Promise<Connection>;
  switchTo: (id: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
  refresh: () => Promise<void>;
}

export const ConnectionContext = createContext<ConnectionContextValue | null>(null);

export function useConnection(): ConnectionContextValue {
  const ctx = useContext(ConnectionContext);
  if (!ctx) throw new Error('useConnection must be used within <ConnectionProvider>');
  return ctx;
}
