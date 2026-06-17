// src/backends/openclaw.ts
//
// openclaw adapter — JSON-RPC over a single WebSocket (default port 18789).
// Spec: docs/backends/openclaw.md (mirrored from packages/gateway-protocol/).
//
// Wire frames:
//   req   { type:'req',   id, method, params }
//   res   { type:'res',   id, ok, payload?, error?:{code,message,retryable,retryAfterMs} }
//   event { type:'event', event, payload, seq, stateVersion? }
//
// Handshake: `connect` → hello-ok { features:{methods,events}, snapshot:{sessions} }.
// `features.methods` refines capabilities at runtime so the UI sees settled
// booleans that match THIS server build, not just the static claim.
//
// Streaming translation (openclaw → neutral AgentEvent names):
//   chat state:'delta'            → message.delta / thinking.delta
//   chat state:'final'            → message.complete
//   chat state:'error'            → error
//   chat state:'aborted'          → message.complete (aborted)
//   session.tool                  → tool.start / tool.progress / tool.complete
//   exec.approval.requested       → approval.request
//
// Auth: Connection.token rides in the `connect` frame's `auth.token` — never in
// the URL (same token-out-of-URLs rule as the Hermes ticket flow).

import type { Connection } from '@/api/connection';
import type {
  ApprovalChoice,
  CronJob,
  MessagingPlatform,
  ModelOption,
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
  type PromptAttachment,
  type Unsubscribe,
} from './types';

/* ────────────────────────────────────────────────────────────────────────── *
 * Static capability claim — openclaw is the richest non-Hermes backend.
 * Every dimension is enabled; sub-flags track exactly what the spec documents.
 * connect() refines from `features.methods`.
 * ────────────────────────────────────────────────────────────────────────── */

export const OPENCLAW_BASE_CAPS: BackendCapabilities = {
  transport: { ws: true, sse: true, rest: true, ticketAuth: false },
  streaming: { text: true, thinking: true, tools: true, status: true },
  sessions: {
    list: true,
    history: true,
    create: true,
    rename: true, // sessions.patch
    delete: true,
    sources: 'any',
    crossSurface: true, // chat.history + sessions.messages.subscribe takeover
  },
  sessionFork: true, // sessions.compaction.branch
  search: { sessions: true, messages: false }, // sessions.list {search}
  cron: {
    list: true,
    create: true,
    delete: true,
    pause: true, // cron.update {enabled}
    trigger: true, // cron.run
    scheduleKinds: ['once', 'interval', 'cron'],
  },
  // skills.status/search exist; no documented toggle method → 'best-effort' is
  // wrong here, the surface is read-only. toggleSkill throws.
  skills: { list: true, toggle: false, tags: true, requires: true },
  approvals: {
    inline: true,
    choices: ['once', 'always', 'deny'], // exec.approval.resolve decisions
    channels: ['ws'],
    escalations: [],
  },
  subagents: { list: true, liveUpdates: false },
  // "Talk" voice surface: raw audio rides as a rich-message block; no server
  // transcription RPC is documented.
  voiceInput: { sendAudio: true, transcribe: false, formats: ['m4a', 'wav'] },
  attachments: { image: true, file: true },
  artifacts: {
    kinds: ['image', 'video', 'audio', 'html', 'markdown', 'file'],
    inlineRender: true,
  },
  models: { list: true, perSession: true, providers: true, context: true },
  logs: { tail: true, files: 'any', levels: false },
  analytics: { usage: true, sessionStats: false, systemStats: true, cost: true },
  messagingPlatforms: { list: true, test: false, platforms: [] },
  gatewayControl: false,
  slashCommands: false,
  interrupt: true, // chat.abort
  autoApprove: false,
};

/* ── wire types (tolerant) ───────────────────────────────────────────────── */

interface ResFrame {
  type: 'res';
  id: number | string;
  ok: boolean;
  payload?: any;
  error?: { code?: string; message?: string; retryable?: boolean; retryAfterMs?: number };
}

interface EventFrame {
  type: 'event';
  event: string;
  payload?: any;
  seq?: number;
  stateVersion?: number;
}

type Pending = {
  resolve: (v: any) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

const PROTOCOL_VERSION = 1;
const DEFAULT_PORT = 18789;
const REQUEST_TIMEOUT_MS = 30_000;
const HANDSHAKE_TIMEOUT_MS = 15_000;
const MAX_BACKOFF_MS = 15_000;

function cloneCaps(caps: BackendCapabilities): BackendCapabilities {
  return typeof structuredClone === 'function'
    ? structuredClone(caps)
    : (JSON.parse(JSON.stringify(caps)) as BackendCapabilities);
}

/** http(s)://host[:port] → ws(s)://host:port/ (default 18789 when unspecified). */
function wsUrlFromBase(baseUrl: string): string {
  const m = /^(https?):\/\/([^/?#]+)/i.exec(baseUrl.trim());
  if (!m) return `ws://${baseUrl.replace(/\/+$/, '')}:${DEFAULT_PORT}/`;
  const scheme = m[1].toLowerCase() === 'https' ? 'wss' : 'ws';
  const hostport = m[2].includes(':') ? m[2] : `${m[2]}:${DEFAULT_PORT}`;
  return `${scheme}://${hostport}/`;
}

/* ── normalizers (openclaw payloads → Hermes view types, tolerant) ───────── */

function asArray(v: any, key: string): any[] {
  if (Array.isArray(v)) return v;
  if (v && Array.isArray(v[key])) return v[key];
  return [];
}

function toSessionInfo(s: any): SessionInfo {
  return {
    id: String(s?.key ?? s?.sessionKey ?? s?.id ?? ''),
    source: s?.source ?? s?.surface ?? s?.channel ?? null,
    model: s?.model ?? null,
    title: s?.title ?? s?.displayName ?? s?.label ?? null,
    started_at: s?.createdAt ?? s?.started_at ?? null,
    ended_at: s?.endedAt ?? s?.ended_at ?? null,
    last_active: s?.updatedAt ?? s?.lastActive ?? s?.last_active ?? null,
    is_active: s?.active ?? s?.is_active,
    message_count: Number(s?.messageCount ?? s?.message_count ?? 0),
    tool_call_count: Number(s?.toolCallCount ?? s?.tool_call_count ?? 0),
    input_tokens: Number(s?.inputTokens ?? s?.input_tokens ?? 0),
    output_tokens: Number(s?.outputTokens ?? s?.output_tokens ?? 0),
    preview: s?.preview ?? s?.lastMessage ?? null,
    parent_session_id: s?.parentKey ?? s?.parent_session_id ?? null,
  };
}

function toSessionMessage(m: any): SessionMessage {
  return {
    role: (m?.role ?? 'assistant') as SessionMessage['role'],
    content: m?.content ?? m?.text ?? null,
    tool_calls: m?.tool_calls ?? m?.toolCalls,
    tool_name: m?.tool_name ?? m?.toolName,
    tool_call_id: m?.tool_call_id ?? m?.toolCallId,
    reasoning: m?.reasoning ?? m?.thinking ?? null,
    timestamp: m?.timestamp ?? m?.createdAt,
    finish_reason: m?.finish_reason ?? m?.stopReason ?? null,
  };
}

function toCronJob(j: any): CronJob {
  const sched = j?.schedule;
  const schedule =
    sched && typeof sched === 'object'
      ? sched
      : { kind: 'cron' as const, expr: typeof sched === 'string' ? sched : undefined };
  const enabled = j?.enabled !== false;
  return {
    id: String(j?.id ?? j?.jobId ?? ''),
    name: j?.name ?? j?.title ?? '',
    prompt: j?.prompt ?? j?.message ?? j?.payload?.message ?? '',
    schedule,
    schedule_display: j?.scheduleDisplay ?? schedule?.display,
    enabled,
    state: j?.state ?? (enabled ? 'scheduled' : 'paused'),
    model: j?.model,
    toolset: j?.toolset,
    created_at: j?.createdAt ?? j?.created_at,
    last_run_at: j?.lastRunAt ?? j?.last_run_at ?? null,
    last_run_output: j?.lastRunOutput ?? j?.last_run_output,
    error: j?.error ?? null,
    run_count: j?.runCount ?? j?.run_count,
  };
}

function toSkill(s: any): Skill {
  return {
    name: String(s?.name ?? s?.id ?? ''),
    description: s?.description ?? s?.summary,
    tags: s?.tags,
    enabled: s?.enabled ?? s?.active,
    requires: s?.requires ?? s?.requirements,
  };
}

function toModelOption(m: any): ModelOption {
  if (typeof m === 'string') return { id: m };
  return {
    id: String(m?.id ?? m?.model ?? m?.name ?? ''),
    provider: m?.provider,
    label: m?.label ?? m?.displayName ?? m?.name,
    context: m?.context ?? m?.contextWindow ?? m?.context_window,
  };
}

/* ────────────────────────────────────────────────────────────────────────── */

export class OpenclawBackend implements AgentBackend {
  readonly kind = 'openclaw' as const;
  readonly connection: Connection;
  capabilities: BackendCapabilities;

  private ws: WebSocket | null = null;
  private connState: BackendConnState = 'idle';
  private stateListeners = new Set<(s: BackendConnState) => void>();
  private eventListeners = new Map<string, Set<(e: AgentEvent) => void>>();

  private reqId = 0;
  private idemCounter = 0;
  private pending = new Map<number | string, Pending>();

  private closedByUser = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  /** Resolves when the current socket completes the `connect` handshake. */
  private openPromise: Promise<void> | null = null;

  /** Advertised by hello-ok; null until the first handshake completes. */
  private serverMethods: Set<string> | null = null;
  private snapshotSessions: SessionInfo[] = [];
  private attachedSessionId: string | null = null;

  constructor(connection: Connection) {
    this.connection = connection;
    this.capabilities = cloneCaps(OPENCLAW_BASE_CAPS);
  }

  /* ── lifecycle ─────────────────────────────────────────────────────────── */

  async probe(): Promise<ProbeResult> {
    // Cheap REST classification: openclaw exposes GET /v1/models.
    try {
      const res = await fetch(`${this.connection.baseUrl.replace(/\/+$/, '')}/v1/models`, {
        headers: { Authorization: `Bearer ${this.connection.token}` },
      });
      if (res.status === 401) return { ok: false, kind: 'auth-failed', backend: 'openclaw' };
      if (res.status === 403) return { ok: false, kind: 'auth-required', backend: 'openclaw' };
      if (res.ok) {
        return { ok: true, kind: 'ok', backend: 'openclaw' };
      }
      return {
        ok: false,
        kind: 'not-agent',
        error: `HTTP ${res.status}`,
        hint: 'Endpoint reachable but does not answer like an openclaw gateway.',
      };
    } catch (e: any) {
      return { ok: false, kind: 'unreachable', error: String(e?.message ?? e) };
    }
  }

  connect(): Promise<void> {
    this.closedByUser = false;
    if (this.openPromise && (this.connState === 'connecting' || this.connState === 'open')) {
      return this.openPromise;
    }
    this.openPromise = this.openSocket();
    return this.openPromise;
  }

  close(): void {
    this.closedByUser = true;
    this.clearReconnect();
    this.teardownSocket();
    this.setState('closed');
  }

  reconnect(): void {
    this.closedByUser = false;
    this.clearReconnect();
    this.reconnectAttempts = 0;
    this.teardownSocket();
    this.openPromise = this.openSocket();
    this.openPromise.catch(() => {});
  }

  state(): BackendConnState {
    return this.connState;
  }

  onState(cb: (s: BackendConnState) => void): Unsubscribe {
    this.stateListeners.add(cb);
    cb(this.connState); // immediate fire, matching GatewayClient semantics
    return () => this.stateListeners.delete(cb);
  }

  /* ── socket plumbing ───────────────────────────────────────────────────── */

  private setState(s: BackendConnState) {
    if (this.connState === s) return;
    this.connState = s;
    for (const cb of this.stateListeners) {
      try {
        cb(s);
      } catch {
        /* listener errors never break the adapter */
      }
    }
  }

  private teardownSocket() {
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onopen = null as any;
      ws.onmessage = null as any;
      ws.onerror = null as any;
      ws.onclose = null as any;
      try {
        ws.close();
      } catch {
        /* already closed */
      }
    }
    this.failAllPending(new Error('connection closed'));
  }

  private failAllPending(err: Error) {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
  }

  private openSocket(): Promise<void> {
    this.setState('connecting');
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const settle = (err?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(handshakeTimer);
        if (err) reject(err);
        else resolve();
      };

      let ws: WebSocket;
      try {
        ws = new WebSocket(wsUrlFromBase(this.connection.baseUrl));
      } catch (e: any) {
        this.setState('error');
        this.scheduleReconnect();
        reject(new Error(String(e?.message ?? e)));
        return;
      }
      this.ws = ws;

      const handshakeTimer = setTimeout(() => {
        settle(new Error('openclaw handshake timed out'));
        try {
          ws.close();
        } catch {
          /* noop */
        }
      }, HANDSHAKE_TIMEOUT_MS);

      ws.onopen = () => {
        // Handshake: auth.token rides in the frame, never in the URL.
        const id = ++this.reqId;
        const frame = {
          type: 'req',
          id,
          method: 'connect',
          params: {
            minProtocol: PROTOCOL_VERSION,
            maxProtocol: PROTOCOL_VERSION,
            client: {
              id: this.connection.id,
              displayName: 'Hermes',
              version: '1.0.0',
              platform: 'mobile',
            },
            caps: ['streaming', 'rich_messages', 'artifacts'],
            auth: { token: this.connection.token },
          },
        };
        this.pending.set(id, {
          resolve: (hello: any) => {
            this.onHello(hello);
            settle();
          },
          reject: (e) => settle(e),
          timer: setTimeout(() => {
            this.pending.delete(id);
            settle(new Error('openclaw connect RPC timed out'));
          }, HANDSHAKE_TIMEOUT_MS),
        });
        try {
          ws.send(JSON.stringify(frame));
        } catch (e: any) {
          settle(new Error(String(e?.message ?? e)));
        }
      };

      ws.onmessage = (ev: any) => {
        let frame: any;
        try {
          frame = JSON.parse(String(ev?.data ?? ''));
        } catch {
          return; // ignore non-JSON ticks
        }
        this.handleFrame(frame);
      };

      ws.onerror = () => {
        // onclose follows; classify there.
      };

      ws.onclose = () => {
        const wasOpen = this.connState === 'open';
        this.ws = null;
        this.failAllPending(new Error('connection closed'));
        if (this.closedByUser) {
          this.setState('closed');
          return;
        }
        this.setState(wasOpen ? 'closed' : 'error');
        settle(new Error('socket closed before handshake'));
        this.scheduleReconnect();
      };
    });
  }

  private scheduleReconnect() {
    if (this.closedByUser || this.reconnectTimer) return;
    this.reconnectAttempts++;
    const delay = Math.min(1000 * 2 ** this.reconnectAttempts, MAX_BACKOFF_MS);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.openPromise = this.openSocket();
      this.openPromise.catch(() => {});
    }, delay);
  }

  private clearReconnect() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private onHello(hello: any) {
    this.reconnectAttempts = 0;
    const methods: string[] | undefined = hello?.features?.methods;
    if (Array.isArray(methods)) {
      this.serverMethods = new Set(methods);
      this.refineCapabilities();
    }
    const snap = hello?.snapshot?.sessions;
    if (Array.isArray(snap)) this.snapshotSessions = snap.map(toSessionInfo);
    this.setState('open');
    // Re-handshake path: resume the live stream for the attached session.
    if (this.attachedSessionId) {
      void this.attachSession(this.attachedSessionId).catch(() => {});
    }
  }

  /** True when the server either advertises `method` or sent no method list. */
  private hasMethod(method: string): boolean {
    return this.serverMethods ? this.serverMethods.has(method) : true;
  }

  /** Settle capability booleans against the hello-ok method list. */
  private refineCapabilities() {
    const caps = this.capabilities;
    const has = (m: string) => this.hasMethod(m);

    if (caps.sessions) {
      caps.sessions.list = has('sessions.list');
      caps.sessions.history = has('chat.history');
      caps.sessions.create = has('sessions.create');
      caps.sessions.rename = has('sessions.patch');
      caps.sessions.delete = has('sessions.delete');
      caps.search = caps.sessions.list ? caps.search : false;
    }
    caps.sessionFork = has('sessions.compaction.branch');
    if (!has('cron.list')) caps.cron = false;
    else if (caps.cron) {
      caps.cron.create = has('cron.add');
      caps.cron.delete = has('cron.remove');
      caps.cron.pause = has('cron.update');
      caps.cron.trigger = has('cron.run');
    }
    if (!has('skills.status')) caps.skills = false;
    if (!has('exec.approval.resolve')) caps.approvals = false;
    if (!has('subagents.list')) caps.subagents = false;
    if (!has('models.list')) caps.models = false;
    else if (caps.models) caps.models.perSession = has('sessions.patch');
    if (!has('logs.tail')) caps.logs = false;
    if (caps.analytics) {
      caps.analytics.usage = has('usage.status');
      caps.analytics.cost = has('usage.cost');
      caps.analytics.systemStats = has('status') || has('health');
      if (!caps.analytics.usage && !caps.analytics.cost && !caps.analytics.systemStats) {
        caps.analytics = false;
      }
    }
    if (!has('channels.status')) caps.messagingPlatforms = false;
    caps.interrupt = has('chat.abort');
  }

  /* ── frame dispatch ────────────────────────────────────────────────────── */

  private handleFrame(frame: any) {
    if (!frame || typeof frame !== 'object') return;
    if (frame.type === 'res') {
      const res = frame as ResFrame;
      const p = this.pending.get(res.id);
      if (!p) return;
      this.pending.delete(res.id);
      clearTimeout(p.timer);
      if (res.ok) p.resolve(res.payload);
      else {
        const err = new Error(res.error?.message ?? `openclaw error (${res.error?.code ?? 'unknown'})`);
        (err as any).code = res.error?.code;
        (err as any).retryable = res.error?.retryable;
        p.reject(err);
      }
      return;
    }
    if (frame.type === 'event') {
      this.translateEvent(frame as EventFrame);
      return;
    }
    // Some builds emit the hello as its own frame kind; tolerate it.
    if (frame.type === 'hello-ok') this.onHello(frame.payload ?? frame);
  }

  private emit(type: string, sessionId: string | undefined, payload: any) {
    const e: AgentEvent = {
      type: type as AgentEvent['type'],
      session_id: sessionId,
      payload,
    };
    for (const key of [type, '*']) {
      const set = this.eventListeners.get(key);
      if (!set) continue;
      for (const cb of set) {
        try {
          cb(e);
        } catch {
          /* listener errors never break the stream */
        }
      }
    }
  }

  /** Normalize openclaw's native event vocabulary into the core AgentEvent names. */
  private translateEvent(frame: EventFrame) {
    const p = frame.payload ?? {};
    const sid: string | undefined = p.sessionKey ?? p.sessionId ?? p.session_id ?? undefined;

    switch (frame.event) {
      case 'chat': {
        switch (p.state) {
          case 'delta': {
            const thinking = p.deltaThinking ?? p.thinkingText;
            if (typeof thinking === 'string' && thinking.length > 0) {
              this.emit('thinking.delta', sid, { text: thinking });
            }
            if (typeof p.deltaText === 'string' && p.deltaText.length > 0) {
              this.emit('message.delta', sid, { text: p.deltaText });
            }
            return;
          }
          case 'final':
            this.emit('message.complete', sid, {
              message: p.message,
              stop_reason: p.stopReason,
              usage: p.usage,
            });
            return;
          case 'aborted':
            this.emit('message.complete', sid, { aborted: true, run_id: p.runId });
            return;
          case 'error':
            this.emit('error', sid, {
              message: p.errorMessage ?? 'openclaw chat error',
              kind: p.errorKind,
            });
            return;
          default:
            return;
        }
      }

      case 'session.tool': {
        const phase = String(p.phase ?? p.state ?? p.status ?? '').toLowerCase();
        const base = {
          name: p.name ?? p.tool ?? p.toolName,
          call_id: p.callId ?? p.call_id ?? p.toolCallId,
        };
        if (phase === 'start' || phase === 'started' || phase === 'begin') {
          this.emit('tool.start', sid, { ...base, args: p.args ?? p.input, preview: p.preview });
        } else if (
          phase === 'complete' ||
          phase === 'completed' ||
          phase === 'done' ||
          phase === 'end' ||
          phase === 'result' ||
          phase === 'error' ||
          p.result !== undefined ||
          p.isError !== undefined
        ) {
          this.emit('tool.complete', sid, {
            ...base,
            result: typeof p.result === 'string' ? p.result : p.result != null ? JSON.stringify(p.result) : undefined,
            summary: p.summary,
            is_error: p.isError ?? p.is_error ?? phase === 'error',
            duration: p.durationMs ?? p.duration,
          });
        } else {
          this.emit('tool.progress', sid, { ...base, text: p.text ?? p.output ?? p.progress });
        }
        return;
      }

      case 'exec.approval.requested':
        this.emit('approval.request', sid, {
          approval_id: String(p.id ?? p.approvalId ?? p.requestId ?? ''),
          tool_name: p.tool ?? p.toolName ?? 'exec',
          command: p.command ?? p.cmd,
          reason: p.reason ?? p.explanation,
          args: p.args,
          choices: ['once', 'always', 'deny'] satisfies ApprovalChoice[],
        });
        return;

      default:
        // Non-core events (sessions.changed, cron, exec.approval.resolved, …)
        // pass through under their native names; '*' subscribers can use them
        // and unknown names degrade by absence in the reducer.
        this.emit(frame.event, sid, p);
        return;
    }
  }

  /* ── RPC helper ────────────────────────────────────────────────────────── */

  private async ensureOpen(): Promise<void> {
    if (this.connState === 'open') return;
    if (this.openPromise) {
      await this.openPromise;
      return;
    }
    await this.connect();
  }

  private async call<T = any>(method: string, params?: Record<string, any>): Promise<T> {
    await this.ensureOpen();
    const ws = this.ws;
    if (!ws || this.connState !== 'open') throw new Error('openclaw gateway is not connected');
    const id = ++this.reqId;
    const result = new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve,
        reject,
        timer: setTimeout(() => {
          this.pending.delete(id);
          reject(new Error(`openclaw RPC "${method}" timed out`));
        }, REQUEST_TIMEOUT_MS),
      });
    });
    ws.send(JSON.stringify({ type: 'req', id, method, params: params ?? {} }));
    return result;
  }

  /** Every mutation carries an idempotencyKey (spec requirement). */
  private idem(): string {
    return `hermes_${Date.now().toString(36)}_${(++this.idemCounter).toString(36)}`;
  }

  /* ── live event stream ─────────────────────────────────────────────────── */

  onEvent(name: CoreAgentEventName | string | '*', cb: (e: AgentEvent) => void): Unsubscribe {
    let set = this.eventListeners.get(name);
    if (!set) {
      set = new Set();
      this.eventListeners.set(name, set);
    }
    set.add(cb);
    return () => {
      set!.delete(cb);
      if (set!.size === 0) this.eventListeners.delete(name);
    };
  }

  async attachSession(sessionId: string): Promise<void> {
    this.attachedSessionId = sessionId;
    if (!this.hasMethod('sessions.messages.subscribe')) return;
    try {
      await this.call('sessions.messages.subscribe', { sessionKey: sessionId });
    } catch {
      // Subscription is an optimization (cross-surface takeover); chat events
      // for prompts we send still arrive. Never fail the attach.
    }
  }

  /* ── sessions ──────────────────────────────────────────────────────────── */

  async listSessions(limit = 30, offset = 0): Promise<SessionInfo[]> {
    try {
      const payload = await this.call('sessions.list', { limit, offset });
      return asArray(payload, 'sessions').map(toSessionInfo);
    } catch (e) {
      // hello-ok snapshot is a usable fallback for the first paint.
      if (this.snapshotSessions.length > 0 && offset === 0) return this.snapshotSessions;
      throw e;
    }
  }

  async searchSessions(q: string): Promise<SessionInfo[]> {
    const payload = await this.call('sessions.list', { limit: 50, offset: 0, search: q });
    return asArray(payload, 'sessions').map(toSessionInfo);
  }

  async getMessages(sessionId: string): Promise<SessionMessage[]> {
    const payload = await this.call('chat.history', { sessionKey: sessionId, limit: 200 });
    return asArray(payload, 'messages').map(toSessionMessage);
  }

  async createSession(opts?: { model?: string; title?: string }): Promise<{ sessionId: string }> {
    const payload = await this.call('sessions.create', {
      ...(opts?.model ? { model: opts.model } : {}),
      ...(opts?.title ? { title: opts.title } : {}),
      idempotencyKey: this.idem(),
    });
    const key = payload?.key ?? payload?.sessionKey ?? payload?.id ?? payload?.session?.key;
    return { sessionId: String(key ?? '') };
  }

  async renameSession(id: string, title: string): Promise<void> {
    await this.call('sessions.patch', { sessionKey: id, title, idempotencyKey: this.idem() });
  }

  async forkSession(id: string): Promise<SessionInfo> {
    const payload = await this.call('sessions.compaction.branch', {
      sessionKey: id,
      idempotencyKey: this.idem(),
    });
    return toSessionInfo(payload?.session ?? payload);
  }

  async deleteSession(id: string): Promise<void> {
    await this.call('sessions.delete', { sessionKey: id, idempotencyKey: this.idem() });
  }

  /* ── prompt / streaming ────────────────────────────────────────────────── */

  async submitPrompt(sessionId: string, text: string): Promise<void> {
    await this.call('chat.send', {
      sessionKey: sessionId,
      message: text,
      idempotencyKey: this.idem(),
    });
  }

  async submitPromptRich(
    sessionId: string,
    text: string,
    attachments: PromptAttachment[],
  ): Promise<void> {
    if (!attachments.length) return this.submitPrompt(sessionId, text);
    // rich_messages cap: OpenAI-style content blocks.
    const blocks: any[] = [];
    if (text) blocks.push({ type: 'text', text });
    for (const a of attachments) {
      if (a.kind === 'audio') {
        blocks.push({ type: 'input_audio', input_audio: { data: a.dataUrl, format: a.mime } });
      } else {
        blocks.push({ type: 'image_url', image_url: { url: a.dataUrl }, name: a.name });
      }
    }
    await this.call('chat.send', {
      sessionKey: sessionId,
      message: blocks,
      idempotencyKey: this.idem(),
    });
  }

  async interrupt(sessionId: string): Promise<void> {
    await this.call('chat.abort', { sessionKey: sessionId, idempotencyKey: this.idem() });
  }

  /* ── approvals ─────────────────────────────────────────────────────────── */

  async respondApproval(approvalId: string, choice: ApprovalChoice, _sessionId?: string): Promise<void> {
    const decision =
      choice === 'deny' ? 'deny' : choice === 'always' ? 'allow-always' : 'allow-once';
    await this.call('exec.approval.resolve', {
      id: approvalId,
      decision,
      idempotencyKey: this.idem(),
    });
  }

  /* ── subagents ─────────────────────────────────────────────────────────── */

  async listSubagents(): Promise<SubagentRecord[]> {
    if (!this.capabilities.subagents) throw new CapabilityUnsupportedError('openclaw', 'subagents');
    const payload = await this.call('subagents.list', {});
    return asArray(payload, 'subagents').map((s: any) => ({
      subagent_id: String(s?.id ?? s?.subagent_id ?? ''),
      parent_id: s?.parentId ?? s?.parent_id,
      depth: Number(s?.depth ?? 0),
      goal: s?.goal ?? s?.task ?? '',
      model: s?.model,
      started_at: Number(s?.startedAt ?? s?.started_at ?? 0),
      tool_count: s?.toolCount ?? s?.tool_count,
      status: (s?.status ?? 'running') as SubagentRecord['status'],
    }));
  }

  /* ── cron ──────────────────────────────────────────────────────────────── */

  async listJobs(): Promise<CronJob[]> {
    if (!this.capabilities.cron) throw new CapabilityUnsupportedError('openclaw', 'cron');
    const payload = await this.call('cron.list', {});
    return asArray(payload, 'jobs').map(toCronJob);
  }

  async createJob(body: {
    prompt: string;
    schedule: string;
    name?: string;
    model?: string;
    toolset?: string;
  }): Promise<CronJob> {
    if (!this.capabilities.cron) throw new CapabilityUnsupportedError('openclaw', 'cron');
    const payload = await this.call('cron.add', {
      name: body.name,
      prompt: body.prompt,
      schedule: body.schedule,
      model: body.model,
      toolset: body.toolset,
      idempotencyKey: this.idem(),
    });
    return toCronJob(payload?.job ?? payload);
  }

  async runJob(id: string): Promise<void> {
    if (!this.capabilities.cron) throw new CapabilityUnsupportedError('openclaw', 'cron');
    await this.call('cron.run', { id, idempotencyKey: this.idem() });
  }

  async pauseJob(id: string, paused: boolean): Promise<void> {
    if (!this.capabilities.cron) throw new CapabilityUnsupportedError('openclaw', 'cron');
    await this.call('cron.update', { id, enabled: !paused, idempotencyKey: this.idem() });
  }

  async deleteJob(id: string): Promise<void> {
    if (!this.capabilities.cron) throw new CapabilityUnsupportedError('openclaw', 'cron');
    await this.call('cron.remove', { id, idempotencyKey: this.idem() });
  }

  /* ── skills ────────────────────────────────────────────────────────────── */

  async listSkills(): Promise<Skill[]> {
    if (!this.capabilities.skills) throw new CapabilityUnsupportedError('openclaw', 'skills');
    const payload = await this.call('skills.status', {});
    return asArray(payload, 'skills').map(toSkill);
  }

  async toggleSkill(_name: string, _enabled: boolean): Promise<void> {
    // skills surface is read-only on openclaw (status/search only).
    throw new CapabilityUnsupportedError('openclaw', 'skills.toggle');
  }

  /* ── models ────────────────────────────────────────────────────────────── */

  async listModels(): Promise<ModelOption[]> {
    if (!this.capabilities.models) throw new CapabilityUnsupportedError('openclaw', 'models');
    const payload = await this.call('models.list', {});
    return asArray(payload, 'models').map(toModelOption);
  }

  async setSessionModel(sessionId: string, model: string): Promise<void> {
    await this.call('sessions.patch', { sessionKey: sessionId, model, idempotencyKey: this.idem() });
  }

  /* ── messaging platforms ───────────────────────────────────────────────── */

  async getMessagingPlatforms(): Promise<MessagingPlatform[]> {
    if (!this.capabilities.messagingPlatforms) {
      throw new CapabilityUnsupportedError('openclaw', 'messagingPlatforms');
    }
    const payload = await this.call('channels.status', {});
    const items = asArray(payload, 'channels');
    return items.map((c: any) => ({
      id: String(c?.id ?? c?.channel ?? c?.name ?? ''),
      name: c?.name ?? c?.label,
      platform: c?.platform ?? c?.channel ?? c?.id,
      enabled: c?.enabled,
      configured: c?.configured,
      connected: c?.connected ?? c?.linked,
      status: c?.status,
      detail: c?.detail ?? c?.summary,
    }));
  }

  /* ── observability ─────────────────────────────────────────────────────── */

  async getLogs(opts?: { file?: string; lines?: number; level?: string }): Promise<string[]> {
    if (!this.capabilities.logs) throw new CapabilityUnsupportedError('openclaw', 'logs');
    const payload = await this.call('logs.tail', {
      ...(opts?.file ? { file: opts.file } : {}),
      lines: opts?.lines ?? 200,
    });
    const lines = asArray(payload, 'lines');
    return lines.map((l: any) => (typeof l === 'string' ? l : JSON.stringify(l)));
  }

  async getUsage(): Promise<Record<string, any>> {
    if (!this.capabilities.analytics) throw new CapabilityUnsupportedError('openclaw', 'analytics');
    const status = await this.call('usage.status', {});
    if (this.hasMethod('usage.cost')) {
      try {
        const cost = await this.call('usage.cost', {});
        return { ...(status ?? {}), cost };
      } catch {
        /* cost is additive */
      }
    }
    return status ?? {};
  }

  async getSystemStats(): Promise<Record<string, any>> {
    if (!this.capabilities.analytics) throw new CapabilityUnsupportedError('openclaw', 'analytics');
    const method = this.hasMethod('status') ? 'status' : 'health';
    const payload = await this.call(method, {});
    return payload ?? {};
  }
}

/* ────────────────────────────────────────────────────────────────────────── */

export const openclawManifest: BackendManifest = {
  kind: 'openclaw',
  label: 'Openclaw',
  baseCapabilities: OPENCLAW_BASE_CAPS,
  create: (connection) => new OpenclawBackend(connection),
  detect: (connection) => new OpenclawBackend(connection).probe(),
};
