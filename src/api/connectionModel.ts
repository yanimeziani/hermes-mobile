import type { Persona } from '../lib/personas.ts';

export interface StoredConnection {
  id: string;
  cloudAgentId?: string;
  label: string;
  baseUrl: string;
  token: string;
  authMode: 'bearer' | 'session-token' | 'cookie';
  persona?: Persona;
  createdAt: number;
}

export interface ConnectionInput {
  cloudAgentId?: string;
  label: string;
  baseUrl: string;
  token: string;
  authMode?: StoredConnection['authMode'];
  persona?: Persona;
}

export function normalizeBaseUrlValue(raw: string): string {
  let url = raw.trim();
  if (!url) return url;
  if (!/^https?:\/\//i.test(url)) url = 'http://' + url;
  return url.replace(/\/+$/, '');
}

export function hostFromValue(url: string): string {
  try {
    return new URL(normalizeBaseUrlValue(url)).host;
  } catch {
    return url;
  }
}

export function upsertConnectionList<T extends StoredConnection>(
  connections: readonly T[],
  input: ConnectionInput,
  opts: { now: number; makeId: () => string },
): { connection: T; connections: T[] } {
  const baseUrl = normalizeBaseUrlValue(input.baseUrl);
  const cloudAgentId = input.cloudAgentId?.trim() || undefined;
  const existingByCloudId = cloudAgentId
    ? connections.find((connection) => connection.cloudAgentId === cloudAgentId)
    : undefined;
  const existingByUrl = connections.find((connection) => connection.baseUrl === baseUrl);
  const existing = existingByCloudId ?? existingByUrl;
  const connection = {
    ...(existing ?? { id: opts.makeId(), createdAt: opts.now }),
    cloudAgentId: cloudAgentId ?? existing?.cloudAgentId,
    label: input.label.trim() || hostFromValue(input.baseUrl),
    baseUrl,
    token: input.token.trim(),
    authMode: input.authMode ?? existing?.authMode ?? 'bearer',
    persona: input.persona ?? existing?.persona,
  } as T;

  if (existing) {
    return {
      connection,
      connections: connections.map((item) => (item.id === existing.id ? connection : item)),
    };
  }

  return { connection, connections: [connection, ...connections] };
}
