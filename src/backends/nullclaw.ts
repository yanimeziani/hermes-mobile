// src/backends/nullclaw.ts
//
// nullclaw adapter — Zig-core agent gateway (github.com/nullclaw/nullclaw).
// Spec: docs/backends/nullclaw.md. REST on :3000 (health, pair, cron CRUD,
// media transcribe, logout) + a typed-envelope WebSocket at ws(s)://host/.
//
// Wire envelope (both directions): { v:1, type, session_id, request_id?, payload }.
// Server events are TRANSLATED into the neutral AgentEvent names so the
// existing useChatSession reducer folds them with zero changes:
//   assistant_chunk    → message.delta
//   assistant_final    → message.complete
//   tool_call          → tool.start
//   tool_result        → tool.complete
//   approval_request   → approval.request
//   error              → error
//
// Auth: `Connection.token` stores the nullclaw access_token (obtained out of
// band via the pairing flow — see the static `pairWithCode` helper). The token
// rides as `Authorization: Bearer` on REST and on the WS upgrade headers
// (nullclaw's documented WS auth; it has no ticket endpoint).
//
// TODO(e2e): nullclaw optionally end-to-end encrypts WS payloads — client
// X25519 keypair → ECDH with the `e2e.agent_pub` returned by /pair →
// SHA-256("webchannel-e2e-v1" || shared_secret) as the ChaCha20-Poly1305 key;
// frames then carry { e2e: { nonce, ciphertext } } instead of plaintext
// payloads (decrypt-fail → pass through plaintext). This adapter currently
// speaks PLAINTEXT mode only; wire the keypair + AEAD before exposing
// nullclaw connections over untrusted transports.

import type { Connection } from '@/api/connection';
import type {
  ApprovalChoice,
  ApprovalRequestPayload,
  CronJob,
  ScheduleSpec,
  SessionInfo,
  SessionMessage,
  Skill,
  SubagentRecord,
} from '@/api/types';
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
 * Static capability claim
 *
 * Per the spec: streaming / sessions / cron / approvals supported;
 * skills / subagents / logs / analytics absent from the client surface
 * (core-only); voice is best-effort via server transcription (the
 * /media/transcribe endpoint streams SSE chunks — treat success as
 * non-guaranteed). nullclaw has no session listing/history REST surface:
 * sessions exist as WS attach targets only, so list/history degrade to empty
 * and create mints a client-side id (the server adopts whatever session_id
 * the first frame carries).
 * ────────────────────────────────────────────────────────────────────────── */

export const NULLCLAW_BASE_CAPS: BackendCapabilities = {
  transport: { ws: true, sse: false, rest: true, ticketAuth: false },
  streaming: { text: true, thinking: false, tools: true, status: false },
  sessions: {
    list: false, // no /sessions REST surface — listSessions() returns []
    history: false, // no message-history endpoint — getMessages() returns []
    create: true, // client-minted session_id; server attaches on first frame
    rename: false,
    delete: false,
    sources: ['mobile', 'cron'],
    crossSurface: false,
  },
  sessionFork: false,
  search: false, // → UI falls back to client-side filter
  cron: {
    list: true,
    create: true,
    delete: true,
    pause: true, // /cron/pause + /cron/resume
    trigger: false, // no run-now endpoint
    scheduleKinds: ['once', 'cron'], // delay (one-shot) | expression (cron)
  },
  skills: false, // core-only; not exposed to clients
  approvals: {
    inline: true,
    choices: ['once', 'deny'], // wire is a boolean `approved`
    channels: ['ws'],
    escalations: [],
  },
  subagents: false,
  // Best-effort: record → /media/transcribe (SSE) → send as text.
  voiceInput: { sendAudio: false, transcribe: true, formats: ['m4a', 'wav'] },
  attachments: false, // no multimodal blocks documented → text-only prompts
  artifacts: { kinds: ['markdown'], inlineRender: true },
  models: false, // model is config/cron-level, not per-session
  logs: false,
  analytics: false,
  messagingPlatforms: false, // channels exist core-side; no client list/test API
  gatewayControl: false,
  slashCommands: false,
  interrupt: false,
  autoApprove: false,
};

/* ── wire types ── */

interface NullclawFrame {
  v: number;
  type: string;
  session_id?: string;
  agent_id?: string;
  request_id?: string;
  payload?: any;
}

const WIRE_VERSION = 1;
const BACKOFF_BASE_MS = 1_000;
const BACKOFF_MAX_MS = 30_000;

function cloneCaps(caps: BackendCapabilities): BackendCapabilities {
  return typeof structuredClone === 'function'
    ? structuredClone(caps)
    : (JSON.parse(JSON.stringify(caps)) as BackendCapabilities);
}

function localSessionId(): string {
  return 'nc_' + Date.now().toString(36) + '_' + Math.floor(Math.random() * 1e9).toString(36);
}

/** Strip the `data:<mime>;base64,` prefix from a data URL. */
function base64Of(dataUrl: string): string {
  const i = dataUrl.indexOf('base64,');
  return i >= 0 ? dataUrl.slice(i + 'base64,'.length) : dataUrl;
}

/** Defensive normalization of a nullclaw cron record into the app's CronJob. */
function toCronJob(raw: any): CronJob {
  const expr: string | undefined =
    typeof raw?.expression === 'string' ? raw.expression : typeof raw?.expr === 'string' ? raw.expr : undefined;
  const delay: number | undefined = typeof raw?.delay === 'number' ? raw.delay : undefined;
  const schedule: ScheduleSpec = expr
    ? { kind: 'cron', expr, display: expr }
    : { kind: 'once', display: delay != null ? `in ${delay}s` : undefined };
  const paused = raw?.paused === true || raw?.state === 'paused' || raw?.enabled === false;
  return {
    id: String(raw?.id ?? ''),
    name: String(raw?.name ?? raw?.prompt ?? '').slice(0, 80),
    prompt: String(raw?.prompt ?? ''),
    schedule,
    schedule_display: schedule.display,
    enabled: !paused,
    state: paused ? 'paused' : raw?.state === 'completed' ? 'completed' : 'scheduled',
    model: typeof raw?.model === 'string' ? raw.model : undefined,
    created_at: typeof raw?.created_at === 'number' ? raw.created_at : undefined,
    last_run_at: raw?.last_run_at ?? null,
    error: raw?.error ?? null,
    run_count: typeof raw?.run_count === 'number' ? raw.run_count : undefined,
  };
}

export class NullclawBackend implements AgentBackend {
  readonly kind = 'nullclaw' as const;
  readonly connection: Connection;
  capabilities: BackendCapabilities;

  private ws: WebSocket | null = null;
  private connState: BackendConnState = 'idle';
  private stateHandlers = new Set<(s: BackendConnState) => void>();
  private eventHandlers = new Map<string, Set<(e: AgentEvent) => void>>();
  private currentSessionId: string | null = null;
  private intentionalClose = false;
  private everConnected = false; // reconnect only after a successful pair/chat
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private seq = 0;

  constructor(connection: Connection) {
    this.connection = connection;
    this.capabilities = cloneCaps(NULLCLAW_BASE_CAPS);
  }

  /* ── pairing (out-of-scope for the live adapter; token assumed present) ── */

  /**
   * One-time pairing: exchange the 6-digit code shown by the nullclaw host for
   * a long-lived access_token. Store the result in `Connection.token`.
   */
  static async pairWithCode(baseUrl: string, code: string): Promise<string> {
    const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/pair`, {
      method: 'POST',
      headers: { 'X-Pairing-Code': code },
    });
    if (!res.ok) throw new Error(`Pairing failed (HTTP ${res.status})`);
    const body: any = await res.json().catch(() => null);
    const token = body?.access_token;
    if (typeof token !== 'string' || !token) throw new Error('Pairing response missing access_token');
    // body.e2e?.agent_pub is intentionally ignored — see the E2E TODO above.
    return token;
  }

  /* ── REST plumbing ── */

  private base(): string {
    return this.connection.baseUrl.replace(/\/+$/, '');
  }

  private authHeaders(): Record<string, string> {
    return this.connection.token ? { Authorization: `Bearer ${this.connection.token}` } : {};
  }

  private async rest<T = any>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
    const res = await fetch(`${this.base()}${path}`, {
      method: init?.method ?? 'GET',
      headers: {
        ...this.authHeaders(),
        ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`nullclaw ${init?.method ?? 'GET'} ${path} failed (HTTP ${res.status})${text ? `: ${text.slice(0, 200)}` : ''}`);
    }
    const text = await res.text();
    try {
      return JSON.parse(text) as T;
    } catch {
      return text as unknown as T;
    }
  }

  /* ── lifecycle ── */

  async probe(): Promise<ProbeResult> {
    try {
      const res = await fetch(`${this.base()}/health`);
      if (res.ok) {
        const body: any = await res.json().catch(() => null);
        return {
          ok: true,
          kind: 'ok',
          backend: 'nullclaw',
          version: typeof body?.version === 'string' ? body.version : undefined,
          authRequired: true, // everything except /health is bearer-gated
        };
      }
      if (res.status === 401 || res.status === 403) {
        return { ok: false, kind: 'auth-required', backend: 'nullclaw', authRequired: true };
      }
      return {
        ok: false,
        kind: 'not-agent',
        error: `HTTP ${res.status} from /health`,
        hint: 'Endpoint reachable but does not look like a nullclaw gateway.',
      };
    } catch (e: any) {
      return { ok: false, kind: 'unreachable', error: String(e?.message ?? e) };
    }
  }

  connect(): Promise<void> {
    this.intentionalClose = false;
    this.clearReconnectTimer();
    this.setState('connecting');

    const wsBase = this.base().replace(/^http/i, 'ws');
    // Auth: nullclaw accepts the bearer token via the HTTP Authorization header
    // on the upgrade request (preferred — tokens in URLs leak into proxy/access
    // logs; see the Hermes ws-ticket precedent in api/gateway.ts), and the
    // protocol additionally carries access_token in-band on every user_message.
    // RN's WebSocket supports handshake headers via the non-standard 3rd arg.
    const url = `${wsBase}/`;

    return new Promise<void>((resolve, reject) => {
      try {
        const ws = new (WebSocket as any)(url, undefined, {
          headers: { Authorization: `Bearer ${this.connection.token}` },
        }) as WebSocket;
        this.ws = ws;
        let settled = false;

        ws.onopen = () => {
          this.everConnected = true;
          this.reconnectAttempts = 0;
          this.setState('open');
          if (!settled) {
            settled = true;
            resolve();
          }
        };
        ws.onmessage = (e: { data: unknown }) => {
          if (typeof e.data === 'string') this.dispatch(e.data);
        };
        ws.onerror = () => {
          this.setState('error');
          if (!settled) {
            settled = true;
            reject(new Error('nullclaw WebSocket error'));
          }
        };
        ws.onclose = () => {
          this.setState('closed');
          if (!settled) {
            settled = true;
            reject(new Error('nullclaw WebSocket closed during connect'));
          }
          if (!this.intentionalClose) this.scheduleReconnect();
        };
      } catch (e) {
        this.setState('error');
        reject(e);
      }
    });
  }

  close(): void {
    this.intentionalClose = true;
    this.clearReconnectTimer();
    try {
      this.ws?.close();
    } catch {
      /* already closed */
    }
    this.ws = null;
    this.setState('closed');
  }

  reconnect(): void {
    this.clearReconnectTimer();
    this.reconnectAttempts = 0;
    try {
      this.ws?.close();
    } catch {
      /* ignore */
    }
    void this.connect().catch(() => {
      /* scheduleReconnect handles retries via onclose */
    });
  }

  state(): BackendConnState {
    return this.connState;
  }

  onState(cb: (s: BackendConnState) => void): Unsubscribe {
    this.stateHandlers.add(cb);
    cb(this.connState);
    return () => this.stateHandlers.delete(cb);
  }

  private setState(s: BackendConnState) {
    this.connState = s;
    this.stateHandlers.forEach((cb) => cb(s));
  }

  /** Exponential backoff: base 1s, doubling, capped at 30s, with jitter.
   *  Only retries once a session was actually established (paired/chatting). */
  private scheduleReconnect() {
    if (this.intentionalClose || !this.everConnected || this.reconnectTimer) return;
    const exp = Math.min(BACKOFF_BASE_MS * 2 ** this.reconnectAttempts, BACKOFF_MAX_MS);
    const delay = exp + Math.floor(Math.random() * 0.25 * exp); // + jitter
    this.reconnectAttempts++;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect().catch(() => {
        /* onclose schedules the next attempt */
      });
    }, delay);
  }

  private clearReconnectTimer() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  /* ── event stream: translate nullclaw envelopes → neutral AgentEvents ── */

  private dispatch(raw: string) {
    let frame: NullclawFrame;
    try {
      frame = JSON.parse(raw) as NullclawFrame;
    } catch {
      return;
    }
    if (frame?.v !== WIRE_VERSION || typeof frame.type !== 'string') return;

    const sid = frame.session_id;
    const p = frame.payload ?? {};

    switch (frame.type) {
      case 'assistant_chunk':
        this.emit({ type: 'message.delta', session_id: sid, payload: { text: String(p.content ?? '') } });
        break;
      case 'assistant_final':
        this.emit({ type: 'message.complete', session_id: sid, payload: { text: String(p.content ?? '') } });
        break;
      case 'tool_call':
        this.emit({
          type: 'tool.start',
          session_id: sid,
          payload: {
            name: String(p.name ?? 'tool'),
            call_id: frame.request_id,
            args: typeof p.arguments === 'object' && p.arguments != null ? p.arguments : undefined,
            preview: typeof p.arguments === 'string' ? p.arguments : undefined,
          },
        });
        break;
      case 'tool_result':
        this.emit({
          type: 'tool.complete',
          session_id: sid,
          payload: {
            call_id: frame.request_id,
            result: typeof p.result === 'string' ? p.result : p.result != null ? JSON.stringify(p.result) : undefined,
            is_error: p.ok === false,
            summary: p.ok === false && p.error != null ? String(p.error) : undefined,
          },
        });
        break;
      case 'approval_request': {
        const payload: ApprovalRequestPayload = {
          approval_id: frame.request_id ?? `apr_${++this.seq}`,
          tool_name: String(p.action ?? 'action'),
          reason: p.reason != null ? String(p.reason) : undefined,
          choices: ['once', 'deny'],
        };
        this.emit({ type: 'approval.request', session_id: sid, payload });
        break;
      }
      case 'error':
        // Error codes per spec: `unauthorized` → re-pair; `e2e_required` →
        // regenerate keypair (E2E unimplemented — see TODO); `pairing_*`.
        this.emit({
          type: 'error',
          session_id: sid,
          payload: { message: String(p.message ?? 'nullclaw error'), code: p.code },
        });
        break;
      default:
        // Unknown frame types degrade by absence.
        break;
    }
  }

  private emit(ev: AgentEvent) {
    this.eventHandlers.get(ev.type)?.forEach((cb) => cb(ev));
    this.eventHandlers.get('*')?.forEach((cb) => cb(ev));
  }

  onEvent(name: CoreAgentEventName | string | '*', cb: (e: AgentEvent) => void): Unsubscribe {
    let set = this.eventHandlers.get(name);
    if (!set) {
      set = new Set();
      this.eventHandlers.set(name, set);
    }
    set.add(cb);
    return () => set!.delete(cb);
  }

  async attachSession(sessionId: string): Promise<void> {
    // nullclaw attaches lazily: the server adopts whatever session_id the next
    // client frame carries, so attaching is just remembering the target.
    this.currentSessionId = sessionId;
  }

  /* ── outbound frames ── */

  private send(type: string, payload: Record<string, any>, sessionId?: string): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('nullclaw gateway not connected');
    }
    const frame: NullclawFrame = {
      v: WIRE_VERSION,
      type,
      session_id: sessionId ?? this.currentSessionId ?? undefined,
      request_id: `req_${++this.seq}`,
      payload,
    };
    this.ws.send(JSON.stringify(frame));
  }

  /* ── sessions ── */

  async listSessions(_limit?: number, _offset?: number): Promise<SessionInfo[]> {
    // capabilities.sessions.list === false; documented degradation = empty.
    return [];
  }

  async getMessages(_sessionId: string): Promise<SessionMessage[]> {
    // capabilities.sessions.history === false; documented degradation = empty.
    return [];
  }

  async createSession(_opts?: { model?: string; title?: string }): Promise<{ sessionId: string }> {
    // No create endpoint: mint a client-side id; the gateway binds it when the
    // first user_message frame carries it.
    const sessionId = localSessionId();
    this.currentSessionId = sessionId;
    return { sessionId };
  }

  /* ── prompt / streaming ── */

  async submitPrompt(sessionId: string, text: string): Promise<void> {
    // TODO(e2e): in encrypted mode this payload becomes { e2e:{nonce,ciphertext} }.
    this.send('user_message', { access_token: this.connection.token, content: text }, sessionId);
  }

  // submitPromptRich omitted: capabilities.attachments === false, so the UI
  // falls back to submitPrompt (text-only) automatically.

  /* ── approvals ── */

  async respondApproval(approvalId: string, choice: ApprovalChoice, sessionId?: string): Promise<void> {
    // nullclaw's wire is a boolean; only 'deny' maps to false ('once' → true).
    const frame: NullclawFrame = {
      v: WIRE_VERSION,
      type: 'approval_response',
      session_id: sessionId ?? this.currentSessionId ?? undefined,
      request_id: approvalId, // correlates with the approval_request frame
      payload: { access_token: this.connection.token, approved: choice !== 'deny' },
    };
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('nullclaw gateway not connected');
    }
    this.ws.send(JSON.stringify(frame));
  }

  /* ── cron / scheduled runs ── */

  async listJobs(): Promise<CronJob[]> {
    const body: any = await this.rest('/cron');
    const items: any[] = Array.isArray(body) ? body : Array.isArray(body?.jobs) ? body.jobs : [];
    return items.map(toCronJob);
  }

  async createJob(body: {
    prompt: string;
    schedule: string;
    name?: string;
    model?: string;
    toolset?: string;
  }): Promise<CronJob> {
    // nullclaw takes `expression` (cron) OR `delay` (one-shot seconds).
    const numeric = /^\d+$/.test(body.schedule.trim());
    const wire: Record<string, any> = {
      prompt: body.prompt,
      ...(numeric ? { delay: Number(body.schedule.trim()) } : { expression: body.schedule }),
      ...(body.name ? { name: body.name } : {}),
      ...(body.model ? { model: body.model } : {}),
    };
    const res: any = await this.rest('/cron/add', { method: 'POST', body: wire });
    const job = toCronJob(res?.job ?? res ?? {});
    if (!job.id) job.id = String(res?.id ?? localSessionId());
    if (!job.prompt) job.prompt = body.prompt;
    if (!job.name) job.name = body.name ?? body.prompt.slice(0, 80);
    return job;
  }

  async runJob(_id: string): Promise<void> {
    // No run-now endpoint; capabilities.cron.trigger === false guards this.
    throw new CapabilityUnsupportedError('nullclaw', 'cron.trigger');
  }

  async pauseJob(id: string, paused: boolean): Promise<void> {
    await this.rest(paused ? '/cron/pause' : '/cron/resume', { method: 'POST', body: { id } });
  }

  async deleteJob(id: string): Promise<void> {
    await this.rest('/cron/remove', { method: 'POST', body: { id } });
  }

  /* ── unsupported dimensions (flags are false; throws guard misuse) ── */

  async listSkills(): Promise<Skill[]> {
    throw new CapabilityUnsupportedError('nullclaw', 'skills');
  }

  async toggleSkill(_name: string, _enabled: boolean): Promise<void> {
    throw new CapabilityUnsupportedError('nullclaw', 'skills');
  }

  async listSubagents(): Promise<SubagentRecord[]> {
    throw new CapabilityUnsupportedError('nullclaw', 'subagents');
  }

  async getLogs(_opts?: { file?: string; lines?: number; level?: string }): Promise<string[]> {
    throw new CapabilityUnsupportedError('nullclaw', 'logs');
  }

  async getUsage(): Promise<Record<string, any>> {
    throw new CapabilityUnsupportedError('nullclaw', 'analytics');
  }

  async getSessionStats(): Promise<Record<string, any>> {
    throw new CapabilityUnsupportedError('nullclaw', 'analytics');
  }

  async getSystemStats(): Promise<Record<string, any>> {
    throw new CapabilityUnsupportedError('nullclaw', 'analytics');
  }

  /* ── voice (best-effort transcription) ── */

  async transcribeAudio(dataUrl: string, mime?: string): Promise<string> {
    // /media/transcribe replies with SSE chunks. RN's fetch buffers the whole
    // body, so we parse the completed stream: concatenate every `data:` line
    // (JSON {text|chunk|content} or raw text). Best-effort by design.
    const res = await fetch(`${this.base()}/media/transcribe`, {
      method: 'POST',
      headers: { ...this.authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ audio_base64: base64Of(dataUrl), mime_type: mime ?? 'audio/m4a' }),
    });
    if (!res.ok) throw new Error(`nullclaw transcription failed (HTTP ${res.status})`);
    const text = await res.text();
    let out = '';
    for (const line of text.split('\n')) {
      const t = line.trim();
      if (!t.startsWith('data:')) continue;
      const data = t.slice('data:'.length).trim();
      if (!data || data === '[DONE]') continue;
      try {
        const j: any = JSON.parse(data);
        out += String(j?.text ?? j?.chunk ?? j?.content ?? '');
      } catch {
        out += data;
      }
    }
    // Non-SSE fallback: a plain JSON or text body.
    if (!out && text.trim()) {
      try {
        const j: any = JSON.parse(text);
        out = String(j?.text ?? j?.transcript ?? '');
      } catch {
        out = text.trim();
      }
    }
    return out;
  }
}

export const nullclawManifest: BackendManifest = {
  kind: 'nullclaw',
  label: 'nullclaw',
  baseCapabilities: NULLCLAW_BASE_CAPS,
  create: (connection) => new NullclawBackend(connection),
  detect: (connection) => new NullclawBackend(connection).probe(),
};
