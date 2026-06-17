/**
 * GatewayClient — newline-delimited JSON-RPC 2.0 over WebSocket to the Hermes
 * gateway (`/api/ws`). This is the same protocol the official web UI speaks
 * (web/src/lib/gatewayClient.ts): you make RPC requests (session.create,
 * prompt.submit, slash.exec, complete.slash, approval.respond, command.dispatch)
 * and you subscribe to `event` notifications (message.delta, tool.*,
 * thinking.delta, approval.request, …).
 *
 * Designed for mobile: auto-reconnect with backoff, heartbeat, and an
 * app-state aware reconnect so a backgrounded phone re-attaches cleanly.
 */

import { Platform } from 'react-native';

import type { Connection } from './connection';
import type { GatewayEvent, GatewayEventName } from './types';

export type ConnectionState = 'idle' | 'connecting' | 'open' | 'closed' | 'error';

interface Pending {
  resolve: (v: any) => void;
  reject: (e: any) => void;
  timer: ReturnType<typeof setTimeout>;
}

type EventHandler = (ev: GatewayEvent) => void;
type StateHandler = (s: ConnectionState) => void;

export class GatewayClient {
  private ws: WebSocket | null = null;
  private seq = 0;
  private pending = new Map<string, Pending>();
  private eventHandlers = new Map<GatewayEventName | '*', Set<EventHandler>>();
  private stateHandlers = new Set<StateHandler>();
  private state: ConnectionState = 'idle';
  private reconnectAttempts = 0;
  private intentionalClose = false;
  private heartbeat?: ReturnType<typeof setInterval>;
  private buffer = '';
  /** Set when the gateway answered the ticket mint with a non-OK status, so
   *  every subsequent (re)connect skips that wasted HTTP round trip. Cleared
   *  if a fallback connect never opens — maybe the ticket WAS required. */
  private ticketUnsupported = false;
  /** Sessions the user put in YOLO. Gateway-side yolo is in-memory per
   *  session — a gateway restart silently drops it, which is how very long
   *  autonomous runs used to die at their next approval. We keep the intent
   *  here and re-assert it on every (re)connect and session takeover. */
  private yoloSessions = new Set<string>();

  constructor(private conn: Connection) {}

  getState(): ConnectionState {
    return this.state;
  }

  /** Auth headers — the long-lived token only ever travels in a header, never a URL.
   *  Sent in both forms so we attach to the dashboard (X-Hermes-Session-Token)
   *  or the api_server (Authorization: Bearer) without a configured mode. */
  private authHeaders(): Record<string, string> {
    const h: Record<string, string> = {};
    if (!this.conn.token) return h;
    h['Authorization'] = `Bearer ${this.conn.token}`;
    h['X-Hermes-Session-Token'] = this.conn.token;
    return h;
  }

  /**
   * Mint a short-lived, single-use WebSocket ticket (token sent in a header,
   * not a URL). This is how the Hermes web UI authenticates the socket; only
   * the disposable ticket ends up in the WS URL. Returns null if the gateway
   * doesn't expose the endpoint, in which case we fall back to a token query.
   */
  private async mintTicket(): Promise<string | null> {
    if (this.ticketUnsupported) return null;
    try {
      // Time-boxed: a slow/hanging ticket endpoint must not stall the socket.
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 4_000);
      const res = await fetch(`${this.conn.baseUrl}/api/auth/ws-ticket`, {
        method: 'POST',
        headers: this.authHeaders(),
        // Web cookie mode (Sign in with Google): no token, but the same-origin
        // session cookie authorizes the ticket mint — so send it.
        ...(Platform.OS === 'web' && !this.conn.token ? { credentials: 'include' as const } : {}),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (!res.ok) {
        this.ticketUnsupported = true;
        return null;
      }
      const body = await res.json().catch(() => null);
      return body?.ticket ?? body?.value ?? null;
    } catch {
      return null; // network blip — don't cache, retry next connect
    }
  }

  private async wsUrl(): Promise<string> {
    const ws = this.conn.baseUrl.replace(/^http/i, 'ws');
    const base = `${ws}/api/ws`;

    // Native: the token rides the WS upgrade headers (set in connect()), and
    // managed Hermes agents authenticate the WS from that header. So we open
    // the socket DIRECTLY — no `/api/auth/ws-ticket` round trip on the critical
    // path to "connected" (it 401s on insecure-mode gateways anyway), and the
    // long-lived token never lands in the URL where it could leak into logs.
    if (Platform.OS !== 'web') return base;

    // Web can't set WS headers, so it still needs a credential in the URL:
    // a disposable single-use ticket if the gateway supports it, else the
    // legacy ?token= fallback.
    const ticket = await this.mintTicket();
    if (ticket) {
      const sep = base.includes('?') ? '&' : '?';
      return `${base}${sep}ticket=${encodeURIComponent(ticket)}`;
    }
    if (this.conn.token) {
      const sep = base.includes('?') ? '&' : '?';
      return `${base}${sep}token=${encodeURIComponent(this.conn.token)}`;
    }
    return base;
  }

  async connect(): Promise<void> {
    this.intentionalClose = false;
    this.setState('connecting');
    // Resolve auth (mint a ticket) BEFORE opening the socket, so the long-lived
    // token never lands in the WS URL.
    const url = await this.wsUrl();
    if (this.intentionalClose) throw new Error('Closed before connect');

    return new Promise<void>((resolve, reject) => {
      try {
        // RN's WebSocket accepts (url, protocols, { headers }); the Authorization
        // header is preferred and the URL only ever carries a disposable ticket.
        // On web, browsers can't send custom WS headers — and passing the RN
        // 3-arg form makes Chrome emit a non-empty Sec-WebSocket-Protocol that
        // servers don't echo, killing the handshake. Plain constructor there;
        // auth rides the ticket/token query instead.
        const ws =
          Platform.OS === 'web'
            ? new WebSocket(url)
            : new (WebSocket as any)(url, undefined, { headers: this.authHeaders() });
        this.ws = ws;
        let settled = false;
        let opened = false;

        ws.onopen = () => {
          opened = true;
          this.reconnectAttempts = 0;
          this.setState('open');
          this.startHeartbeat();
          this.reassertYolo();
          if (!settled) {
            settled = true;
            resolve();
          }
        };
        ws.onmessage = (e: { data: unknown }) => this.onRaw(typeof e.data === 'string' ? e.data : '');
        ws.onerror = () => {
          this.setState('error');
          if (!settled) {
            settled = true;
            reject(new Error('WebSocket error'));
          }
        };
        ws.onclose = () => {
          // Handshake never opened while skipping the ticket: stop assuming the
          // endpoint is unsupported — the next attempt re-tries minting.
          if (!opened) this.ticketUnsupported = false;
          this.stopHeartbeat();
          this.setState('closed');
          this.failAllPending(new Error('Connection closed'));
          if (!this.intentionalClose) this.scheduleReconnect();
        };
      } catch (e) {
        this.setState('error');
        reject(e);
      }
    });
  }

  private onRaw(chunk: string) {
    this.buffer += chunk;
    let nl: number;
    // Protocol is newline-delimited JSON; tolerate framed-per-message too.
    while ((nl = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, nl).trim();
      this.buffer = this.buffer.slice(nl + 1);
      if (line) this.dispatch(line);
    }
    if (this.buffer.trim() && this.buffer.length < 1_000_000) {
      // Try to parse a complete single object that arrived without a newline.
      const t = this.buffer.trim();
      if (t.startsWith('{') && t.endsWith('}')) {
        try {
          JSON.parse(t);
          this.dispatch(t);
          this.buffer = '';
        } catch {
          /* wait for more */
        }
      }
    }
  }

  private dispatch(line: string) {
    let msg: any;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    // RPC response
    if (msg.id !== undefined && (msg.result !== undefined || msg.error !== undefined)) {
      const key = String(msg.id);
      const p = this.pending.get(key);
      if (p) {
        clearTimeout(p.timer);
        this.pending.delete(key);
        if (msg.error) p.reject(new Error(msg.error?.message ?? 'RPC error'));
        else p.resolve(msg.result);
      }
      return;
    }
    // Event notification
    if (msg.method === 'event' && msg.params) {
      const ev = msg.params as GatewayEvent;
      this.emit(ev);
    }
  }

  request<T = any>(method: string, params: Record<string, any> = {}, timeoutMs = 30_000): Promise<T> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('Gateway not connected'));
    }
    const id = `m${++this.seq}`;
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`RPC ${method} timed out`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.ws!.send(payload);
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(e);
      }
    });
  }

  on(type: GatewayEventName | '*', cb: EventHandler): () => void {
    let set = this.eventHandlers.get(type);
    if (!set) {
      set = new Set();
      this.eventHandlers.set(type, set);
    }
    set.add(cb);
    return () => set!.delete(cb);
  }

  onState(cb: StateHandler): () => void {
    this.stateHandlers.add(cb);
    cb(this.state);
    return () => this.stateHandlers.delete(cb);
  }

  private emit(ev: GatewayEvent) {
    this.eventHandlers.get(ev.type)?.forEach((cb) => cb(ev));
    this.eventHandlers.get('*')?.forEach((cb) => cb(ev));
  }

  private setState(s: ConnectionState) {
    this.state = s;
    this.stateHandlers.forEach((cb) => cb(s));
  }

  private failAllPending(e: Error) {
    this.pending.forEach((p) => {
      clearTimeout(p.timer);
      p.reject(e);
    });
    this.pending.clear();
  }

  private startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeat = setInterval(() => {
      if (this.ws?.readyState !== WebSocket.OPEN) return;
      // Liveness PROBE, not a fire-and-forget frame. The old heartbeat sent a
      // `ping` method the gateway doesn't implement (it answered -32601 every
      // 25s) and ignored the reply — so a socket that's open but whose RPC pump
      // is wedged (observed in prod: the WS upgrade succeeds, gateway.ready and
      // every RPC response stop coming) looked "connected" forever and the chat
      // sat silent. `session.active_list` is a cheap, arg-less, read-only RPC; a
      // healthy gateway answers in ms. If it doesn't answer within the deadline,
      // the pump is dead — drop the socket so onclose schedules a reconnect
      // (which, behind a load balancer, may land on a healthy instance) and the
      // UI leaves the false "connected" state.
      this.request('session.active_list', {}, 12_000).catch(() => {
        if (this.intentionalClose) return;
        try {
          this.ws?.close();
        } catch {
          /* onclose schedules the reconnect */
        }
      });
    }, 25_000);
  }
  private stopHeartbeat() {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = undefined;
  }

  private scheduleReconnect() {
    this.reconnectAttempts++;
    const delay = Math.min(600 * 2 ** this.reconnectAttempts, 15_000);
    setTimeout(() => {
      if (!this.intentionalClose) this.connect().catch(() => {});
    }, delay);
  }

  /** Force an immediate reconnect (e.g. on app foreground). */
  reconnectNow() {
    if (this.state === 'open' || this.intentionalClose) return;
    this.reconnectAttempts = 0;
    this.connect().catch(() => {});
  }

  close() {
    this.intentionalClose = true;
    this.stopHeartbeat();
    this.failAllPending(new Error('Closed'));
    try {
      this.ws?.close();
    } catch {
      /* ignore */
    }
    this.ws = null;
    this.setState('idle');
  }

  // ---- Convenience RPCs (names from the web UI) ----

  /** NB: `session_id` is the LIVE sid (in-memory, dies with the gateway);
   *  `stored_session_id` is the persistent history key REST/session.list use.
   *  Navigate/cache by the stored key, prompt by the live sid. */
  /** `persona` (e.g. 'dev') opens the session in that world: the agent-core
   *  runtime pre-creates it with the persona's operating identity + toolset
   *  (Dev mode = the coding-agent loop). Gateways that ignore the param just
   *  mint a normal session. */
  createSession(closeOnDisconnect = false, persona?: string) {
    const params: Record<string, unknown> = { close_on_disconnect: closeOnDisconnect };
    if (persona) params.persona = persona;
    return this.request<{ session_id: string; stored_session_id?: string }>('session.create', params);
  }
  /**
   * Best-effort: tell the gateway this socket is now watching `sessionId`, so a
   * freshly (re)connected socket resumes receiving that session's live events —
   * the gap behind "chat goes quiet after the connection blips" and behind
   * passively watching a session driven from another surface. Gateways that
   * broadcast every session to every socket (no per-connection scoping) simply
   * reject these and we no-op. Errors are RPC responses, not socket closes, so
   * trying unknown method names here is safe.
   */
  attachSession(sessionId: string): Promise<void> {
    if (!sessionId || !this.ws || this.ws.readyState !== WebSocket.OPEN) return Promise.resolve();
    return this.request('session.attach', { session_id: sessionId })
      .catch(() => this.request('session.subscribe', { session_id: sessionId }))
      .then(() => undefined)
      .catch(() => undefined);
  }
  /**
   * Take over a persisted session (TUI / Telegram / cron / a previous app
   * run). Hermes' tui_gateway keeps only LIVE sessions addressable — RPCs
   * against a history key fail with "session not found". `session.resume`
   * rebuilds the agent around the stored transcript and returns the NEW live
   * `session_id`; all prompts/events use that id from then on (the official
   * desktop app does exactly this). Long timeout: resume builds an agent.
   */
  resumeSession(sessionId: string) {
    return this.request<{ session_id: string; resumed?: string; running?: boolean }>(
      'session.resume',
      { session_id: sessionId },
      60_000,
    );
  }
  submitPrompt(sessionId: string, text: string) {
    return this.request('prompt.submit', { session_id: sessionId, text });
  }
  /**
   * Prompt with attachments (images / voice memos).
   *
   * Images use Hermes' NATIVE attach pipeline: `image.attach_bytes` queues the
   * bytes in session["attached_images"], and the next `prompt.submit` feeds
   * them to the agent (vision pre-analysis / native image input). This is the
   * fix for "I attached a photo and the agent generated an unrelated image" —
   * the gateway IGNORES OpenAI-style `content` blocks on prompt.submit, so the
   * agent never saw the photo, only the text.
   *
   * Gateways without the attach RPC fall back to OpenAI-style content blocks
   * (some backends do consume those), and finally to plain text.
   */
  async submitPromptRich(
    sessionId: string,
    text: string,
    attachments: { kind: 'image' | 'audio'; dataUrl: string }[],
  ) {
    const audioOnly = !text.trim() && attachments.length > 0 && attachments.every((a) => a.kind === 'audio');
    const images = attachments.filter((a) => a.kind === 'image');
    const others = attachments.filter((a) => a.kind !== 'image');

    // 1) Native attach for images (accepts the data:image/...;base64, prefix).
    const unattached: typeof images = [];
    for (const img of images) {
      try {
        await this.request('image.attach_bytes', {
          session_id: sessionId,
          content_base64: img.dataUrl,
        });
      } catch {
        unattached.push(img); // gateway lacks the RPC — carry via content blocks
      }
    }

    // 2) Anything not natively attached rides as OpenAI-style content blocks.
    const content: any[] = [];
    if (text) content.push({ type: 'text', text });
    for (const a of unattached) content.push({ type: 'image_url', image_url: { url: a.dataUrl } });
    for (const a of others) content.push({ type: 'input_audio', input_audio: { data: a.dataUrl, format: 'm4a' } });

    const params: Record<string, any> = { session_id: sessionId, text };
    if (content.length > (text ? 1 : 0)) params.content = content;
    return this.request('prompt.submit', params).catch((e) => {
      if (audioOnly) throw e;
      return this.submitPrompt(sessionId, text || '(attachment)');
    });
  }
  execSlash(command: string, sessionId: string) {
    return this.request<{ output?: string; warning?: string }>('slash.exec', {
      command,
      session_id: sessionId,
    });
  }
  completeSlash(text: string) {
    return this.request<{ items?: { display: string; text: string; meta?: string }[]; replace_from?: number }>(
      'complete.slash',
      { text },
    );
  }
  respondApproval(approvalId: string, choice: string, sessionId?: string) {
    return this.request('approval.respond', { approval_id: approvalId, choice, session_id: sessionId });
  }
  dispatchCommand(name: string, arg: string, sessionId: string) {
    return this.request('command.dispatch', { name, arg, session_id: sessionId });
  }
  interrupt(sessionId: string) {
    return this.request('prompt.interrupt', { session_id: sessionId }).catch(() =>
      this.request('session.interrupt', { session_id: sessionId }),
    );
  }
  setYolo(sessionId: string, enabled: boolean) {
    if (enabled) this.yoloSessions.add(sessionId);
    else this.yoloSessions.delete(sessionId);
    // Best-effort: gateways expose this as a config/command. Try both shapes.
    return this.request('session.set_auto_approve', { session_id: sessionId, enabled }).catch(() =>
      this.execSlash(enabled ? '/yolo on' : '/yolo off', sessionId),
    );
  }
  /** The user's yolo intent for a session (what the UI should show). */
  isYolo(sessionId: string): boolean {
    return this.yoloSessions.has(sessionId);
  }
  /** Gateway restarts drop in-memory yolo; push the user's intent back so a
   *  long unattended run keeps auto-approving after every reconnect. */
  private reassertYolo() {
    for (const sid of this.yoloSessions) {
      this.request('session.set_auto_approve', { session_id: sid, enabled: true })
        .catch(() => this.execSlash('/yolo on', sid))
        .catch(() => {});
    }
  }
}
