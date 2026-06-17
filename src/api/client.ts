/**
 * HermesClient — typed REST wrapper over the Hermes gateway HTTP surface
 * (gateway/platforms/api_server.py). Sessions, messages, jobs, skills, models,
 * approvals, plus a connection probe used during onboarding.
 *
 * Streaming chat is handled separately by the WS gateway client
 * (gateway.ts) which is what the existing web UI uses; this REST client
 * covers everything that is a plain request/response.
 */

import { Platform } from 'react-native';

import type { Connection } from './connection';
// Relative .ts import (not the @/ alias) keeps these types loadable under node --test.
import type { CatalogEntryInfo, McpServerInfo, OauthProviderInfo } from '../lib/connectors.ts';
import type {
  CronJob,
  MessagingPlatform,
  ModelOption,
  SessionInfo,
  SessionMessage,
  Skill,
  SubagentRecord,
} from './types';

export interface OauthStartResult {
  sessionId: string;
  userCode?: string;
  verificationUri?: string;
}

export class HermesError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'HermesError';
  }
}

export type ProbeKind =
  | 'ok'
  | 'ttyd'
  | 'auth-required'
  | 'auth-failed'
  | 'not-hermes'
  | 'unreachable';

export interface ProbeResult {
  ok: boolean;
  kind: ProbeKind;
  version?: string;
  gatewayRunning?: boolean;
  authRequired?: boolean;
  activeSessions?: number;
  error?: string;
  /** Actionable, human-facing guidance for the Connect screen. */
  hint?: string;
}

export interface SpeakTextOptions {
  style?: string;
  locale?: string;
  voices?: readonly unknown[];
  segments?: readonly unknown[];
}

export class HermesClient {
  constructor(private conn: Connection) {}

  /** True when running on web with no token: the same-origin HttpOnly
   *  'hermes_session' cookie (set by Sign in with Google) authenticates us, so
   *  we must NOT send Authorization/X-Hermes-Session-Token and MUST send the
   *  cookie via credentials:'include'. Native and any non-empty token are
   *  unaffected. */
  private get webCookieMode(): boolean {
    return Platform.OS === 'web' && !this.conn.token;
  }

  private headers(extra?: Record<string, string>): Record<string, string> {
    const h: Record<string, string> = { 'Content-Type': 'application/json', ...extra };
    if (this.conn.token) {
      // Send both so we authenticate against either surface without a toggle:
      //  • Hermes dashboard / web_server → X-Hermes-Session-Token
      //  • OpenAI-compatible api_server  → Authorization: Bearer
      // Each server reads the one it knows and ignores the other.
      h['Authorization'] = `Bearer ${this.conn.token}`;
      h['X-Hermes-Session-Token'] = this.conn.token;
    }
    return h;
  }

  url(path: string): string {
    return this.conn.baseUrl + (path.startsWith('/') ? path : '/' + path);
  }

  private async req<T>(path: string, init?: RequestInit): Promise<T> {
    let res: Response;
    try {
      res = await fetch(this.url(path), {
        ...init,
        // Web cookie mode: send the same-origin session cookie.
        ...(this.webCookieMode ? { credentials: 'include' as const } : {}),
        headers: this.headers(init?.headers as Record<string, string>),
      });
    } catch (e: any) {
      throw new HermesError(`Network error reaching ${this.conn.baseUrl}: ${e?.message ?? e}`);
    }
    if (!res.ok) {
      let detail = res.statusText;
      try {
        const body = await res.json();
        detail = body?.error?.message ?? body?.detail ?? body?.message ?? detail;
      } catch {
        /* ignore */
      }
      throw new HermesError(detail || `HTTP ${res.status}`, res.status);
    }
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  // ---- Health / probe ----

  async probe(): Promise<ProbeResult> {
    let res: Response;
    try {
      res = await fetch(this.url('/api/status'), {
        headers: this.headers(),
        ...(this.webCookieMode ? { credentials: 'include' as const } : {}),
      });
    } catch {
      // Network failure. Common cause: wrong scheme (https→a plain-http gateway).
      const httpsToHttp = this.conn.baseUrl.startsWith('https://');
      return {
        ok: false,
        kind: 'unreachable',
        error: `Couldn't reach ${this.conn.baseUrl}.`,
        hint: httpsToHttp
          ? 'Is your agent HTTP-only? Try http:// instead of https://. Also confirm the host/port and that this device can reach it.'
          : 'Check the host and port, and that this device can reach your agent.',
      };
    }

    // 200 → it's the API (authed or insecure). Parse what we can.
    if (res.ok) {
      const body = await res.json().catch(() => ({}));
      // `/api/status` is public and reports the gateway's NATIVE auth state.
      // Managed Hermes agents run `--insecure` (auth_required=false here) but
      // an overlay still gates every real route on the session token. So a
      // tokenless client that trusts auth_required=false would sail past the
      // Connect screen, then 401 on the first real call. When status claims
      // "no auth" AND we have no token, confirm against a protected route
      // before declaring the gateway open.
      let authRequired = body?.auth_required;
      if (!authRequired && !this.conn.token) {
        const gated = await fetch(this.url('/api/sessions?limit=1'), {
          headers: this.headers(),
          ...(this.webCookieMode ? { credentials: 'include' as const } : {}),
        })
          .then((r) => r.status === 401 || r.status === 403)
          .catch(() => false);
        if (gated) {
          return {
            ok: false,
            kind: 'auth-required',
            version: body?.version,
            gatewayRunning: body?.gateway_running,
            authRequired: true,
            error: 'This agent requires a token.',
            hint: 'Enter the agent token. (Its status reports “insecure”, but the Hermes agent surface still requires the session token.)',
          };
        }
      }
      return {
        ok: true,
        kind: 'ok',
        version: body?.version,
        gatewayRunning: body?.gateway_running,
        authRequired,
        activeSessions: body?.active_sessions,
      };
    }

    // 401/403 → distinguish ttyd (browser terminal) from a real auth gate.
    const wwwAuth = (res.headers.get('www-authenticate') || '').toLowerCase();
    const server = (res.headers.get('server') || '').toLowerCase();
    if (res.status === 401 || res.status === 403) {
      if (wwwAuth.includes('ttyd') || server.includes('ttyd')) {
        return {
          ok: false,
          kind: 'ttyd',
          error: 'That address is the ttyd web terminal, not your Hermes agent’s API.',
          hint: 'Point Hermes at your agent’s API instead. The ttyd URL only serves the browser terminal.',
        };
      }
      if (wwwAuth.startsWith('basic')) {
        return {
          ok: false,
          kind: 'ttyd',
          error: 'This address is protected by HTTP Basic auth (a proxy/terminal), not your Hermes agent’s API.',
          hint: 'Use your agent’s API URL directly, not the proxied terminal.',
        };
      }
      return {
        ok: false,
        kind: this.conn.token ? 'auth-failed' : 'auth-required',
        authRequired: true,
        error: this.conn.token ? 'Your agent rejected this token.' : 'This agent requires a token.',
        hint: this.conn.token
          ? 'Double-check the token. If the agent runs with --insecure, leave the token blank instead.'
          : 'Enter the agent token, or if it runs with --insecure, it should accept a blank token (this 401 means it still wants one).',
      };
    }

    // Other status → probably not a Hermes endpoint.
    return {
      ok: false,
      kind: 'not-hermes',
      error: `Unexpected response (HTTP ${res.status}) from ${this.conn.baseUrl}.`,
      hint: 'This doesn’t look like an Hermes agent. Check the URL and port.',
    };
  }

  // ---- Sessions ----

  async listSessions(limit = 30, offset = 0): Promise<SessionInfo[]> {
    const r = await this.req<{ sessions: SessionInfo[] } | SessionInfo[]>(
      `/api/sessions?limit=${limit}&offset=${offset}`,
    );
    return Array.isArray(r) ? r : (r.sessions ?? []);
  }

  async searchSessions(q: string): Promise<SessionInfo[]> {
    const r = await this.req<{ sessions: SessionInfo[] } | SessionInfo[]>(
      `/api/sessions/search?q=${encodeURIComponent(q)}`,
    );
    return Array.isArray(r) ? r : (r.sessions ?? []);
  }

  async getMessages(sessionId: string): Promise<SessionMessage[]> {
    const r = await this.req<{ messages: SessionMessage[] } | SessionMessage[]>(
      `/api/sessions/${sessionId}/messages`,
    );
    return Array.isArray(r) ? r : (r.messages ?? []);
  }

  async createSession(body?: { model?: string; title?: string }): Promise<SessionInfo> {
    return this.req<SessionInfo>('/api/sessions', {
      method: 'POST',
      body: JSON.stringify(body ?? {}),
    });
  }

  async renameSession(id: string, title: string): Promise<void> {
    await this.req(`/api/sessions/${id}`, { method: 'PATCH', body: JSON.stringify({ title }) });
  }

  async forkSession(id: string): Promise<SessionInfo> {
    return this.req<SessionInfo>(`/api/sessions/${id}/fork`, { method: 'POST' });
  }

  async deleteSession(id: string): Promise<void> {
    await this.req(`/api/sessions/${id}`, { method: 'DELETE' });
  }

  // ---- Runs / approvals (async run surface) ----

  async resolveApproval(runId: string, choice: string): Promise<void> {
    await this.req(`/v1/runs/${runId}/approval`, {
      method: 'POST',
      body: JSON.stringify({ choice }),
    });
  }

  // ---- Subagents ----

  async listSubagents(): Promise<SubagentRecord[]> {
    // Not every gateway build serves /api/subagents. On those, the dashboard's
    // catch-all answers 404 (e.g. the headless Hermes image, where the SPA is
    // disabled, returns `{"error":"Frontend not built…"}`). That's "no subagent
    // surface here", not an error to surface — treat it as an empty list.
    let r: { subagents: SubagentRecord[] } | SubagentRecord[];
    try {
      r = await this.req<{ subagents: SubagentRecord[] } | SubagentRecord[]>('/api/subagents');
    } catch (e) {
      if (e instanceof HermesError && e.status === 404) return [];
      throw e;
    }
    return Array.isArray(r) ? r : (r?.subagents ?? []);
  }

  // ---- Cron jobs (dashboard serves these under /api/cron/jobs) ----

  async listJobs(): Promise<CronJob[]> {
    const r = await this.req<{ jobs: CronJob[] } | CronJob[]>('/api/cron/jobs');
    return Array.isArray(r) ? r : (r.jobs ?? []);
  }
  async createJob(body: {
    prompt: string;
    schedule: string;
    name?: string;
    model?: string;
    toolset?: string;
  }): Promise<CronJob> {
    return this.req<CronJob>('/api/cron/jobs', { method: 'POST', body: JSON.stringify(body) });
  }
  async runJob(id: string): Promise<void> {
    await this.req(`/api/cron/jobs/${id}/trigger`, { method: 'POST' });
  }
  async pauseJob(id: string, paused: boolean): Promise<void> {
    await this.req(`/api/cron/jobs/${id}/${paused ? 'pause' : 'resume'}`, { method: 'POST' });
  }
  async deleteJob(id: string): Promise<void> {
    await this.req(`/api/cron/jobs/${id}`, { method: 'DELETE' });
  }

  // ---- Skills ----

  async listSkills(): Promise<Skill[]> {
    const r = await this.req<{ skills: Skill[] } | Skill[]>('/api/skills');
    return Array.isArray(r) ? r : (r.skills ?? []);
  }
  async toggleSkill(name: string, enabled: boolean): Promise<void> {
    // Skill enablement isn't a documented dashboard route on every build; try the
    // most likely shapes and don't hard-fail if the gateway manages it via config.
    try {
      await this.req(`/api/skills/${encodeURIComponent(name)}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled }),
      });
    } catch {
      await this.req(`/api/skills/${encodeURIComponent(name)}/toggle`, {
        method: 'POST',
        body: JSON.stringify({ enabled }),
      });
    }
  }

  // ---- Connectors: MCP servers / catalog / provider OAuth ----
  // (hermes_cli/web_server.py routes; this is the whole "no VPS shell needed"
  // surface — list, toggle, test, one-click install, and in-app auth flows.)

  async listMcpServers(): Promise<McpServerInfo[]> {
    const r = await this.req<{ servers: McpServerInfo[] } | McpServerInfo[]>('/api/mcp/servers');
    return Array.isArray(r) ? r : (r.servers ?? []);
  }
  async setMcpEnabled(name: string, enabled: boolean): Promise<void> {
    await this.req(`/api/mcp/servers/${encodeURIComponent(name)}/enabled`, {
      method: 'PUT',
      body: JSON.stringify({ enabled }),
    });
  }
  async removeMcpServer(name: string): Promise<void> {
    await this.req(`/api/mcp/servers/${encodeURIComponent(name)}`, { method: 'DELETE' });
  }
  async testMcpServer(name: string): Promise<{ ok: boolean; detail: string }> {
    const r = await this.req<Record<string, any>>(`/api/mcp/servers/${encodeURIComponent(name)}/test`, {
      method: 'POST',
    });
    const ok = r.ok === true || r.success === true || r.status === 'ok';
    const tools = Array.isArray(r.tools) ? r.tools.length : typeof r.tool_count === 'number' ? r.tool_count : undefined;
    return {
      ok,
      detail: r.error ?? r.detail ?? r.message ?? (ok ? (tools != null ? `${tools} tools` : 'reachable') : 'failed'),
    };
  }
  async getMcpCatalog(): Promise<CatalogEntryInfo[]> {
    const r = await this.req<{ entries: CatalogEntryInfo[] } | CatalogEntryInfo[]>('/api/mcp/catalog');
    return Array.isArray(r) ? r : (r.entries ?? []);
  }
  async installMcpCatalogEntry(name: string, env: Record<string, string>): Promise<void> {
    await this.req('/api/mcp/catalog/install', {
      method: 'POST',
      body: JSON.stringify({ name, env }),
    });
  }

  async listOauthProviders(): Promise<OauthProviderInfo[]> {
    const r = await this.req<{ providers: OauthProviderInfo[] } | OauthProviderInfo[]>('/api/providers/oauth');
    return Array.isArray(r) ? r : (r.providers ?? []);
  }
  /** Start an in-app auth flow; device-code flows return a code + URL to show. */
  async startOauth(providerId: string): Promise<OauthStartResult> {
    const r = await this.req<Record<string, any>>(`/api/providers/oauth/${encodeURIComponent(providerId)}/start`, {
      method: 'POST',
    });
    return {
      sessionId: r.session_id ?? r.sessionId ?? '',
      userCode: r.user_code ?? r.userCode,
      verificationUri: r.verification_uri_complete ?? r.verification_uri ?? r.url ?? r.verification_url,
    };
  }
  async pollOauth(providerId: string, sessionId: string): Promise<{ status: string; error?: string }> {
    const r = await this.req<Record<string, any>>(
      `/api/providers/oauth/${encodeURIComponent(providerId)}/poll/${encodeURIComponent(sessionId)}`,
    );
    return { status: String(r.status ?? 'pending'), error: r.error_message ?? undefined };
  }
  async logoutOauth(providerId: string): Promise<void> {
    await this.req(`/api/providers/oauth/${encodeURIComponent(providerId)}`, { method: 'DELETE' });
  }

  // ---- Messaging platforms (Telegram / Discord / Slack / WhatsApp / Signal) ----

  async getMessagingPlatforms(): Promise<MessagingPlatform[]> {
    const r = await this.req<{ platforms: MessagingPlatform[] } | MessagingPlatform[]>(
      '/api/messaging/platforms',
    );
    return Array.isArray(r) ? r : (r.platforms ?? []);
  }
  async testMessagingPlatform(id: string): Promise<{ ok: boolean; platform?: string; error?: string }> {
    return this.req(`/api/messaging/platforms/${encodeURIComponent(id)}/test`, { method: 'POST' });
  }

  // ---- Logs ----

  async getLogs(opts?: { file?: string; lines?: number; level?: string }): Promise<string[]> {
    const q = new URLSearchParams();
    if (opts?.file) q.set('file', opts.file);
    q.set('lines', String(opts?.lines ?? 200));
    if (opts?.level && opts.level !== 'ALL') q.set('level', opts.level);
    const r = await this.req<{ lines: string[] }>(`/api/logs?${q.toString()}`);
    return r?.lines ?? [];
  }

  // ---- Analytics & system ----

  async getUsage(): Promise<Record<string, any>> {
    return this.req<Record<string, any>>('/api/analytics/usage');
  }
  async getSystemStats(): Promise<Record<string, any>> {
    return this.req<Record<string, any>>('/api/system/stats');
  }
  async getSessionStats(): Promise<Record<string, any>> {
    return this.req<Record<string, any>>('/api/sessions/stats');
  }

  // ---- Voice transcription (Telegram-connector parity) ----

  async transcribeAudio(dataUrl: string, mime?: string): Promise<string> {
    const r = await this.req<{ transcript?: string; text?: string }>('/api/audio/transcribe', {
      method: 'POST',
      body: JSON.stringify({ data_url: dataUrl, mime_type: mime }),
    });
    return (r?.transcript ?? r?.text ?? '').trim();
  }
  /** TTS via the gateway's configured voice chain; returns a playable data URL. */
  async speakText(text: string, options?: SpeakTextOptions): Promise<string> {
    const r = await this.req<Record<string, any>>('/api/audio/speak', {
      method: 'POST',
      body: JSON.stringify({ ...(options ?? {}), text }),
    });
    return r?.data_url ?? r?.audio ?? r?.url ?? '';
  }

  // ---- Gateway control ----

  async gatewayAction(action: 'restart' | 'start' | 'stop'): Promise<void> {
    await this.req(`/api/gateway/${action}`, { method: 'POST' });
  }
  async checkUpdate(): Promise<{ current?: string; latest?: string; update_available?: boolean }> {
    return this.req('/api/hermes/update/check');
  }

  // ---- Models ----

  async listModels(): Promise<ModelOption[]> {
    // Dashboard exposes /api/model/options; fall back to the OpenAI /v1/models
    // shape for api_server deployments.
    let items: any[] = [];
    try {
      const r = await this.req<any>('/api/model/options');
      if (Array.isArray(r?.providers)) {
        // Dashboard shape: { providers: [{ slug, name, models: [...] }] }.
        // Flatten every provider's models, stamping the provider so the picker
        // can show "MiniMax-M3 · minimax". Providers with no models (not
        // authenticated) contribute nothing.
        items = r.providers.flatMap((p: any) =>
          (p?.models ?? []).map((m: any) => {
            const base = typeof m === 'string' ? { id: m } : { ...m };
            return { ...base, provider: base.provider ?? p.slug ?? p.name };
          }),
        );
      } else {
        items = r?.options ?? r?.models ?? r?.data ?? (Array.isArray(r) ? r : []);
      }
    } catch {
      const r = await this.req<{ data?: any[]; models?: any[] }>('/v1/models');
      items = r?.data ?? r?.models ?? [];
    }
    return items.map((m: any) =>
      typeof m === 'string'
        ? { id: m, label: m }
        : {
            id: m.id ?? m.model ?? m.name ?? String(m),
            provider: m.provider ?? m.owned_by,
            label: m.label ?? m.name ?? m.id,
            context: m.context_length ?? m.context,
          },
    );
  }
  async setSessionModel(sessionId: string, model: string): Promise<void> {
    await this.req(`/api/sessions/${sessionId}`, {
      method: 'PATCH',
      body: JSON.stringify({ model }),
    });
  }
}
