// src/backends/nemoclaw.ts
//
// nemoclaw adapter — the graceful-degradation extreme AND the generic
// "any OpenAI-compatible endpoint" backend. (Spec: docs/backends/nemoclaw.md.)
//
// The only client-facing surface is `POST {base}/v1/chat/completions` (OpenAI
// format, optional SSE streaming, static Bearer key). There is no session,
// cron, skill, approval, log, or analytics API — every one of those dimensions
// is `false` in capabilities and its guarded method throws
// CapabilityUnsupportedError (reaching a throw is a programming error; the UI
// reads capabilities first).
//
// Chat still works through ONE synthetic local session (`nemoclaw_local`):
//   - listSessions  → the synthetic session
//   - getMessages   → the locally-accumulated in-memory history
//   - submitPrompt  → append user msg, stream the reply (message.delta /
//                     message.complete), append assistant msg
//
// Streaming: React Native's fetch does NOT reliably expose streaming response
// bodies, but XMLHttpRequest fires `onprogress` with the growing responseText —
// so SSE is parsed incrementally off an XHR buffer. When XHR is unavailable
// the adapter falls back to a non-streaming fetch (one delta + complete).

import type { Connection } from '@/api/connection';
import type { ModelOption, SessionInfo, SessionMessage } from '@/api/types';
import {
  CapabilityUnsupportedError,
  type AgentBackend,
  type AgentEvent,
  type BackendCapabilities,
  type BackendConnState,
  type BackendManifest,
  type CoreAgentEventName,
  type ProbeResult,
  type Unsubscribe,
} from './types';

/* ────────────────────────────────────────────────────────────────────────── *
 * Capabilities — the degradation extreme.
 * ────────────────────────────────────────────────────────────────────────── */

export const NEMOCLAW_BASE_CAPS: BackendCapabilities = {
  // No WS, no ticket minting; SSE is the streaming transport (over XHR).
  transport: { ws: false, sse: true, rest: true, ticketAuth: false },
  // Text token stream only; no thinking/tool/status events on this API.
  streaming: { text: true, thinking: false, tools: false, status: false },
  // One synthetic LOCAL session so the chat surface stays alive. The server
  // has no session API: nothing cross-surface, no rename/delete/search.
  sessions: {
    list: true,
    history: true,
    create: true, // "new chat" = reset the local transcript
    rename: false,
    delete: false,
    sources: ['mobile'],
    crossSurface: false,
  },
  sessionFork: false,
  search: false,
  cron: false,
  skills: false,
  approvals: false,
  subagents: false,
  voiceInput: false,
  attachments: false,
  artifacts: false,
  // `model` request param works; no per-session switching, no provider info.
  models: { list: true, perSession: false, providers: false, context: false },
  logs: false,
  analytics: false,
  messagingPlatforms: false,
  gatewayControl: false,
  slashCommands: false,
  interrupt: false,
  autoApprove: false,
};

const LOCAL_SESSION_ID = 'nemoclaw_local';

/* ────────────────────────────────────────────────────────────────────────── *
 * Small SSE incremental parser. Feed it the growing buffer; it returns the
 * `data:` payload strings of every COMPLETE line not yet consumed.
 * ────────────────────────────────────────────────────────────────────────── */

class SseLineParser {
  private consumed = 0;

  /** Parse newly-arrived text out of the full accumulated buffer. */
  next(buffer: string): string[] {
    const out: string[] = [];
    // Only complete lines (terminated by \n) are safe to parse.
    const lastNewline = buffer.lastIndexOf('\n');
    if (lastNewline < this.consumed) return out;
    const chunk = buffer.slice(this.consumed, lastNewline + 1);
    this.consumed = lastNewline + 1;
    for (const raw of chunk.split('\n')) {
      const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data) out.push(data);
    }
    return out;
  }
}

function deltaTextOf(data: string): { text?: string; done: boolean } {
  if (data === '[DONE]') return { done: true };
  try {
    const j = JSON.parse(data);
    const choice = j?.choices?.[0];
    const text = choice?.delta?.content ?? choice?.message?.content;
    const done = choice?.finish_reason != null;
    return { text: typeof text === 'string' && text.length > 0 ? text : undefined, done };
  } catch {
    return { done: false }; // tolerate malformed keep-alives
  }
}

/* ────────────────────────────────────────────────────────────────────────── */

type Listener = (e: AgentEvent) => void;

export class NemoclawBackend implements AgentBackend {
  readonly kind = 'nemoclaw' as const;
  readonly connection: Connection;
  capabilities: BackendCapabilities;

  private _state: BackendConnState = 'idle';
  private stateSubs = new Set<(s: BackendConnState) => void>();
  private listeners = new Map<string, Set<Listener>>();

  /** Locally-accumulated transcript for the single synthetic session. */
  private history: SessionMessage[] = [];
  private startedAt = Date.now();
  private busy = false;
  private activeXhr: XMLHttpRequest | null = null;

  /** Model used in the request `model` param; null until known. */
  private model: string | null;

  constructor(connection: Connection) {
    this.connection = connection;
    this.capabilities =
      typeof structuredClone === 'function'
        ? structuredClone(NEMOCLAW_BASE_CAPS)
        : (JSON.parse(JSON.stringify(NEMOCLAW_BASE_CAPS)) as BackendCapabilities);
    // A future Connection migration may carry a preferred model; read defensively.
    this.model = (connection as Connection & { model?: string }).model ?? null;
  }

  /* ── URL / auth plumbing ── */

  /** Base with `/v1` exactly once: users may enter host, host/v1, or host/. */
  private v1Base(): string {
    const base = this.connection.baseUrl.replace(/\/+$/, '');
    return /\/v1$/i.test(base) ? base : `${base}/v1`;
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    const token = this.connection.token?.trim();
    if (token) h.Authorization = `Bearer ${token}`; // absent key ⇒ open server
    return h;
  }

  /* ── lifecycle ── */

  async probe(): Promise<ProbeResult> {
    // Cheap classification: GET /v1/models. Plain NemoClaw may 404 it (which
    // still proves the server is reachable + speaks HTTP under our auth), while
    // generic OpenAI-compatible servers answer with a model list we harvest.
    try {
      const res = await fetch(`${this.v1Base()}/models`, { headers: this.headers() });
      if (res.status === 401 || res.status === 403) {
        const token = this.connection.token?.trim();
        return {
          ok: false,
          kind: token ? 'auth-failed' : 'auth-required',
          backend: 'nemoclaw',
          authRequired: true,
          hint: token ? 'API key rejected.' : 'This endpoint requires an API key.',
        };
      }
      if (res.ok) {
        try {
          const j = await res.json();
          const first = Array.isArray(j?.data) ? j.data[0]?.id : undefined;
          if (!this.model && typeof first === 'string' && first) this.model = first;
        } catch {
          /* non-JSON body — fine, reachability is what matters */
        }
        return { ok: true, kind: 'ok', backend: 'nemoclaw' };
      }
      // 404/405 etc: reachable HTTP server without a models route — assume the
      // chat/completions surface exists (NemoClaw exposes only that).
      return { ok: true, kind: 'ok', backend: 'nemoclaw', hint: `GET /v1/models → ${res.status}` };
    } catch (e: any) {
      return {
        ok: false,
        kind: 'unreachable',
        backend: 'nemoclaw',
        error: String(e?.message ?? e),
      };
    }
  }

  async connect(): Promise<void> {
    this.setState('connecting');
    const p = await this.probe();
    this.setState(p.ok ? 'open' : 'error');
  }

  close(): void {
    if (this.activeXhr) {
      try {
        this.activeXhr.abort();
      } catch {
        /* already settled */
      }
      this.activeXhr = null;
    }
    this.setState('closed');
  }

  reconnect(): void {
    void this.connect();
  }

  state(): BackendConnState {
    return this._state;
  }

  onState(cb: (s: BackendConnState) => void): Unsubscribe {
    this.stateSubs.add(cb);
    cb(this._state); // immediate-fire per contract
    return () => this.stateSubs.delete(cb);
  }

  private setState(s: BackendConnState): void {
    this._state = s;
    for (const cb of this.stateSubs) cb(s);
  }

  /* ── events ── */

  onEvent(name: CoreAgentEventName | string | '*', cb: Listener): Unsubscribe {
    let set = this.listeners.get(name);
    if (!set) {
      set = new Set();
      this.listeners.set(name, set);
    }
    set.add(cb);
    return () => set!.delete(cb);
  }

  private emit(e: AgentEvent): void {
    for (const cb of this.listeners.get(e.type) ?? []) cb(e);
    for (const cb of this.listeners.get('*') ?? []) cb(e);
  }

  async attachSession(_sessionId: string): Promise<void> {
    // Single local session; nothing to re-bind on the server.
  }

  /* ── sessions (synthetic) ── */

  private syntheticSession(): SessionInfo {
    const lastUser = [...this.history].reverse().find((m) => m.role === 'user');
    return {
      id: LOCAL_SESSION_ID,
      source: 'mobile',
      model: this.model,
      title: this.connection.label || 'Nemoclaw chat',
      started_at: Math.floor(this.startedAt / 1000),
      ended_at: null,
      last_active: this.history.length
        ? (this.history[this.history.length - 1].timestamp ?? null)
        : null,
      is_active: this.busy,
      message_count: this.history.length,
      tool_call_count: 0,
      input_tokens: 0,
      output_tokens: 0,
      preview: typeof lastUser?.content === 'string' ? lastUser.content : null,
    };
  }

  async listSessions(_limit?: number, _offset?: number): Promise<SessionInfo[]> {
    return [this.syntheticSession()];
  }

  async getMessages(sessionId: string): Promise<SessionMessage[]> {
    if (sessionId !== LOCAL_SESSION_ID) return [];
    return [...this.history];
  }

  async createSession(opts?: { model?: string; title?: string }): Promise<{ sessionId: string }> {
    // There is only one session; "new chat" resets the local transcript.
    this.history = [];
    this.startedAt = Date.now();
    if (opts?.model) this.model = opts.model;
    return { sessionId: LOCAL_SESSION_ID };
  }

  /* ── prompt / streaming (core) ── */

  async submitPrompt(sessionId: string, text: string): Promise<void> {
    const sid = sessionId || LOCAL_SESSION_ID;
    const now = Math.floor(Date.now() / 1000);
    this.history.push({ role: 'user', content: text, timestamp: now });
    this.busy = true;
    this.emit({ type: 'message.start', session_id: sid });

    const messages = this.history
      .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .map((m) => ({ role: m.role, content: m.content as string }));
    const body: Record<string, any> = { messages, stream: true };
    if (this.model) body.model = this.model;

    try {
      const full =
        typeof XMLHttpRequest !== 'undefined'
          ? await this.streamViaXhr(body, sid)
          : await this.completeViaFetch(body, sid);
      this.history.push({
        role: 'assistant',
        content: full,
        timestamp: Math.floor(Date.now() / 1000),
      });
      this.busy = false;
      this.emit({ type: 'message.complete', session_id: sid, payload: { text: full } });
    } catch (e: any) {
      this.busy = false;
      this.emit({
        type: 'error',
        session_id: sid,
        payload: { message: String(e?.message ?? e) },
      });
      this.emit({ type: 'message.complete', session_id: sid });
    }
  }

  // submitPromptRich omitted: attachments=false → UI falls back to submitPrompt.

  /** SSE over XHR `onprogress`: RN fetch can't stream bodies, XHR can. */
  private streamViaXhr(body: Record<string, any>, sid: string): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      this.activeXhr = xhr;
      const parser = new SseLineParser();
      let full = '';
      let done = false;
      let settled = false;

      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        if (this.activeXhr === xhr) this.activeXhr = null;
        if (err) reject(err);
        else resolve(full);
      };

      const pump = () => {
        if (done || xhr.responseText == null) return;
        for (const data of parser.next(xhr.responseText)) {
          const { text, done: isDone } = deltaTextOf(data);
          if (text) {
            full += text;
            this.emit({ type: 'message.delta', session_id: sid, payload: { text } });
          }
          if (isDone) done = true;
        }
      };

      xhr.open('POST', `${this.v1Base()}/chat/completions`, true);
      const headers = this.headers();
      for (const k of Object.keys(headers)) xhr.setRequestHeader(k, headers[k]);
      xhr.setRequestHeader('Accept', 'text/event-stream');

      xhr.onprogress = pump;
      xhr.onreadystatechange = () => {
        if (xhr.readyState !== 4) return;
        if (xhr.status >= 200 && xhr.status < 300) {
          pump(); // drain any tail the last onprogress missed
          finish();
        } else if (xhr.status === 0) {
          finish(new Error('Network error reaching the endpoint.'));
        } else {
          const detail = (xhr.responseText || '').slice(0, 300);
          finish(new Error(`HTTP ${xhr.status}${detail ? `: ${detail}` : ''}`));
        }
      };
      xhr.onerror = () => finish(new Error('Network error reaching the endpoint.'));
      xhr.onabort = () => finish(); // close(): keep whatever streamed so far

      xhr.send(JSON.stringify(body));
    });
  }

  /** Non-stream fallback when XHR is unavailable: one delta + complete. */
  private async completeViaFetch(body: Record<string, any>, sid: string): Promise<string> {
    const res = await fetch(`${this.v1Base()}/chat/completions`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ ...body, stream: false }),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 300);
      throw new Error(`HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
    }
    const j = await res.json();
    const text: string = j?.choices?.[0]?.message?.content ?? '';
    if (typeof j?.model === 'string' && j.model && !this.model) this.model = j.model;
    if (text) this.emit({ type: 'message.delta', session_id: sid, payload: { text } });
    return text;
  }

  /* ── models ── */

  async listModels(): Promise<ModelOption[]> {
    // No reliable list endpoint on NemoClaw: a single entry when known, else [].
    return this.model ? [{ id: this.model }] : [];
  }

  /* ── everything else: unsupported by design ──
   * Capability flags are false; reaching these throws (programming error). */

  searchSessions(_q: string): Promise<SessionInfo[]> {
    throw new CapabilityUnsupportedError(this.kind, 'search');
  }
  renameSession(_id: string, _title: string): Promise<void> {
    throw new CapabilityUnsupportedError(this.kind, 'sessions.rename');
  }
  forkSession(_id: string): Promise<SessionInfo> {
    throw new CapabilityUnsupportedError(this.kind, 'sessionFork');
  }
  deleteSession(_id: string): Promise<void> {
    throw new CapabilityUnsupportedError(this.kind, 'sessions.delete');
  }
  interrupt(_sessionId: string): Promise<void> {
    throw new CapabilityUnsupportedError(this.kind, 'interrupt');
  }
  respondApproval(): Promise<void> {
    throw new CapabilityUnsupportedError(this.kind, 'approvals');
  }
  setAutoApprove(): Promise<void> {
    throw new CapabilityUnsupportedError(this.kind, 'autoApprove');
  }
  execSlash(): Promise<{ output?: string; warning?: string }> {
    throw new CapabilityUnsupportedError(this.kind, 'slashCommands');
  }
  completeSlash(): Promise<{
    items?: { display: string; text: string; meta?: string }[];
    replaceFrom?: number;
  }> {
    throw new CapabilityUnsupportedError(this.kind, 'slashCommands');
  }
  listSubagents(): Promise<never[]> {
    throw new CapabilityUnsupportedError(this.kind, 'subagents');
  }
  listJobs(): Promise<never[]> {
    throw new CapabilityUnsupportedError(this.kind, 'cron');
  }
  createJob(): Promise<never> {
    throw new CapabilityUnsupportedError(this.kind, 'cron');
  }
  runJob(): Promise<void> {
    throw new CapabilityUnsupportedError(this.kind, 'cron');
  }
  pauseJob(): Promise<void> {
    throw new CapabilityUnsupportedError(this.kind, 'cron');
  }
  deleteJob(): Promise<void> {
    throw new CapabilityUnsupportedError(this.kind, 'cron');
  }
  listSkills(): Promise<never[]> {
    throw new CapabilityUnsupportedError(this.kind, 'skills');
  }
  toggleSkill(): Promise<void> {
    throw new CapabilityUnsupportedError(this.kind, 'skills');
  }
  setSessionModel(): Promise<void> {
    throw new CapabilityUnsupportedError(this.kind, 'models.perSession');
  }
  transcribeAudio(): Promise<string> {
    throw new CapabilityUnsupportedError(this.kind, 'voiceInput');
  }
  getMessagingPlatforms(): Promise<never[]> {
    throw new CapabilityUnsupportedError(this.kind, 'messagingPlatforms');
  }
  testMessagingPlatform(): Promise<{ ok: boolean; platform?: string; error?: string }> {
    throw new CapabilityUnsupportedError(this.kind, 'messagingPlatforms');
  }
  getLogs(): Promise<string[]> {
    throw new CapabilityUnsupportedError(this.kind, 'logs');
  }
  getUsage(): Promise<Record<string, any>> {
    throw new CapabilityUnsupportedError(this.kind, 'analytics');
  }
  getSessionStats(): Promise<Record<string, any>> {
    throw new CapabilityUnsupportedError(this.kind, 'analytics');
  }
  getSystemStats(): Promise<Record<string, any>> {
    throw new CapabilityUnsupportedError(this.kind, 'analytics');
  }
  gatewayAction(): Promise<void> {
    throw new CapabilityUnsupportedError(this.kind, 'gatewayControl');
  }
  checkUpdate(): Promise<{ current?: string; latest?: string; updateAvailable?: boolean }> {
    throw new CapabilityUnsupportedError(this.kind, 'gatewayControl');
  }
}

export const nemoclawManifest: BackendManifest = {
  kind: 'nemoclaw',
  label: 'Nemoclaw (OpenAI-compatible)',
  baseCapabilities: NEMOCLAW_BASE_CAPS,
  create: (connection) => new NemoclawBackend(connection),
  detect: (connection) => new NemoclawBackend(connection).probe(),
};
