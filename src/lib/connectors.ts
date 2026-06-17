/**
 * Connectors — pure presentation logic for the in-app connector manager
 * (MCP servers, provider OAuth, catalog installs). Everything here is
 * derivable state: the gateway is the source of truth, the app never stores
 * connector credentials itself.
 *
 * Pure module (no RN imports) so node --test can exercise it directly.
 */

export interface McpServerInfo {
  name: string;
  transport?: string | null;
  url?: string | null;
  command?: string | null;
  args?: string[];
  auth?: string | null;
  enabled?: boolean;
  tools?: number | null;
}

export interface McpStatus {
  state: 'on' | 'off';
  /** e.g. "http · oauth" or "stdio · uvx minimax-mcp" */
  detail: string;
}

export function mcpStatus(s: McpServerInfo): McpStatus {
  const parts: string[] = [];
  if (s.transport) parts.push(s.transport);
  if (s.transport === 'stdio' && s.command) {
    parts.push([s.command.split('/').pop(), ...(s.args ?? [])].join(' ').slice(0, 40));
  } else if (s.url) {
    parts.push(safeHost(s.url));
  }
  if (s.auth) parts.push(s.auth);
  return { state: s.enabled ? 'on' : 'off', detail: parts.join(' · ') };
}

export interface OauthProviderInfo {
  id: string;
  name: string;
  flow?: string;
  cli_command?: string;
  status?: {
    logged_in?: boolean;
    source_label?: string;
    token_preview?: string;
    expires_at?: string | number | null;
  };
}

export type AuthState = 'connected' | 'disconnected' | 'external';

export function authState(p: OauthProviderInfo): { state: AuthState; label: string } {
  if (p.status?.logged_in) {
    return { state: 'connected', label: p.status.source_label ? `Connected · ${p.status.source_label}` : 'Connected' };
  }
  if (p.flow === 'external') {
    return { state: 'external', label: p.cli_command ? `Terminal only · ${p.cli_command}` : 'Terminal only' };
  }
  return { state: 'disconnected', label: 'Not connected' };
}

export interface CatalogEnvVar {
  name: string;
  prompt?: string;
  required?: boolean;
}

export interface CatalogEntryInfo {
  name: string;
  description?: string;
  transport?: string;
  auth_type?: string;
  required_env?: CatalogEnvVar[];
  installed?: boolean;
  enabled?: boolean;
  needs_install?: boolean;
}

/** Required env vars still missing a non-blank value — gate for one-click install. */
export function missingEnv(entry: CatalogEntryInfo, values: Record<string, string>): string[] {
  return (entry.required_env ?? [])
    .filter((v) => v.required !== false)
    .map((v) => v.name)
    .filter((name) => !(values[name] ?? '').trim());
}

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
