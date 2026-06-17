/**
 * chatStore — ONE always-on event folder for every chat session, owned by the
 * connection (HermesProvider binds it to the live gateway socket), not by
 * whichever screen happens to be mounted.
 *
 * Why this exists: folding used to live inside `useChatSession`, so the moment
 * you navigated away from a chat its subscription died — deltas for that
 * session (and for every session driven from Telegram/CLI/cron) fell on the
 * floor, and returning to the chat re-hydrated from REST, which doesn't
 * contain a still-streaming reply. Net effect: "leave an incomplete chat and
 * its last state is gone." The store folds events for ALL sessions for the
 * whole life of the socket, so every chat is exactly as live as the one on
 * screen; `useChatSession` is now just a subscriber.
 *
 * Kept deliberately free of React/React Native imports so it runs under plain
 * node for tests.
 */

// Relative .ts imports (not the @/ alias) so this module loads under plain
// node for scripts/test-ui-helpers.mjs as well as under Metro.
import { extractArtifacts } from '../api/artifacts.ts';
import { cacheTurns, cachedTurns, reconcileHydration } from './chatTurns.ts';
import type { GatewayClient } from '../api/gateway.ts';
import type {
  ApprovalBlock,
  ApprovalChoice,
  Block,
  GatewayEvent,
  SessionMessage,
  TextBlock,
  ThinkingBlock,
  ToolBlock,
  Turn,
} from '../api/types.ts';

let uid = 0;
const nextId = (p: string) => `${p}_${Date.now().toString(36)}_${++uid}`;

export interface SessionChatState {
  turns: Turn[];
  busy: boolean;
  pendingApproval: ApprovalBlock | null;
}

export interface PendingApprovalItem {
  sessionId: string;
  turnId: string;
  createdAt: number;
  block: ApprovalBlock;
}

const EMPTY_STATE: SessionChatState = { turns: [], busy: false, pendingApproval: null };

/** Sessions whose stream has been silent this long are treated as no longer
 *  busy when reconciling REST history (a stuck flag must never block catch-up
 *  forever; a long-running tool re-asserts busy on its next event). */
const BUSY_STALE_MS = 120_000;

/** In-memory cap; evicts least-recently-touched idle sessions. */
const MAX_SESSIONS = 32;

export class ChatStore {
  private sessions = new Map<string, SessionChatState>();
  private drafts = new Map<string, Turn>();
  private listeners = new Map<string, Set<() => void>>();
  private lastEventAt = new Map<string, number>();
  /** Where events that carry no session_id are folded — the chat the user is
   *  looking at / last prompted. */
  private focusId: string | null = null;
  /** live gateway sid → canonical (persisted/route) session id. session.resume
   *  gives a takeover a fresh live sid; its events must fold into the chat the
   *  user actually has open. */
  private aliases = new Map<string, string>();
  /** canonical id → live sid, for sessions whose live binding we already know
   *  (a chat just created via session.create has no DB row to resume yet). */
  private liveIds = new Map<string, string>();
  private globalListeners = new Set<() => void>();
  private version = 0;
  private baseUrl = '';
  private offEvent: (() => void) | null = null;
  private offState: (() => void) | null = null;

  /** Attach to the app's single live socket. Rebinding replaces the previous
   *  gateway (connection switch); folded session state survives in memory. */
  bindGateway(gateway: GatewayClient, baseUrl: string): void {
    this.unbindGateway();
    this.baseUrl = baseUrl;
    this.offEvent = gateway.on('*', (ev) => this.fold(ev));
    // After a reconnect, re-attach every session that was mid-stream so its
    // live events resume without the user having to re-open the chat.
    this.offState = gateway.onState((st) => {
      if (st !== 'open') return;
      for (const [id, s] of this.sessions) {
        if (s.busy || id === this.focusId) void gateway.attachSession(id);
      }
    });
  }

  unbindGateway(): void {
    this.offEvent?.();
    this.offState?.();
    this.offEvent = null;
    this.offState = null;
  }

  setFocus(sessionId: string | null): void {
    this.focusId = sessionId ? this.canon(sessionId) : null;
  }

  /** Route events arriving under a resumed live sid to the canonical chat. */
  aliasSession(liveId: string, canonicalId: string): void {
    if (!liveId || liveId === canonicalId) return;
    this.aliases.set(liveId, canonicalId);
    // Anything folded under the live id before the alias landed (a race of
    // milliseconds) belongs to the canonical entry; drop the stray shell.
    this.sessions.delete(liveId);
    this.drafts.delete(liveId);
    this.lastEventAt.delete(liveId);
  }

  /** Record (and alias) the live sid serving a canonical session id. */
  setLiveId(canonicalId: string, liveId: string): void {
    if (!canonicalId || !liveId) return;
    this.liveIds.set(canonicalId, liveId);
    this.aliasSession(liveId, canonicalId);
  }

  liveIdFor(canonicalId: string): string | undefined {
    return this.liveIds.get(canonicalId);
  }

  private canon(id: string): string {
    return this.aliases.get(id) ?? id;
  }

  // ---- Subscription (useSyncExternalStore-shaped) ----

  state(sessionId: string | null): SessionChatState {
    if (!sessionId) return EMPTY_STATE;
    return this.ensure(this.canon(sessionId));
  }

  subscribe(sessionId: string, cb: () => void): () => void {
    const id = this.canon(sessionId);
    let set = this.listeners.get(id);
    if (!set) {
      set = new Set();
      this.listeners.set(id, set);
    }
    set.add(cb);
    return () => {
      set!.delete(cb);
      if (set!.size === 0) this.listeners.delete(id);
    };
  }

  subscribeAll(cb: () => void): () => void {
    this.globalListeners.add(cb);
    return () => this.globalListeners.delete(cb);
  }

  snapshotVersion(): number {
    return this.version;
  }

  // ---- History hydration ----

  /** Fold freshly-fetched REST history in additively (see reconcileHydration).
   *  Uses the session's true busy flag — accurate even while unmounted — with
   *  a staleness escape hatch so a dead stream can't pin state forever. */
  hydrate(sessionId: string, hydrated: Turn[]): void {
    const silentFor = Date.now() - (this.lastEventAt.get(sessionId) ?? 0);
    this.mutate(sessionId, (st) => {
      const busy = st.busy && silentFor < BUSY_STALE_MS;
      const turns = reconcileHydration(st.turns, hydrated, { busy });
      if (turns === st.turns && busy === st.busy) return st;
      return { ...st, busy, turns };
    });
  }

  // ---- Local actions (driven by useChatSession) ----

  beginSend(sessionId: string, userTurn: Turn): void {
    this.touch(sessionId);
    this.mutate(sessionId, (st) => ({ ...st, turns: [...st.turns, userTurn], busy: true }));
  }

  appendSystemTurn(sessionId: string, text: string): void {
    this.mutate(sessionId, (st) => ({
      ...st,
      busy: false,
      turns: [
        ...st.turns,
        {
          id: nextId('sys'),
          role: 'system' as const,
          blocks: [{ kind: 'text' as const, id: nextId('txt'), text }],
          createdAt: Date.now(),
          complete: true,
        },
      ],
    }));
  }

  setBusy(sessionId: string, busy: boolean): void {
    this.mutate(sessionId, (st) => (st.busy === busy ? st : { ...st, busy }));
  }

  resolveApproval(sessionId: string, blockId: string, choice: ApprovalChoice): void {
    // The approval usually lives in the in-flight draft. Resolve it THERE too,
    // or the next stream delta re-mirrors the stale draft into the turn list
    // and resurrects the unresolved card (the "buttons stay after approving" bug).
    const draft = this.drafts.get(sessionId);
    if (draft?.blocks.some((b) => b.kind === 'approval' && b.id === blockId)) {
      this.drafts.set(sessionId, {
        ...draft,
        blocks: draft.blocks.map((b) =>
          b.kind === 'approval' && b.id === blockId ? ({ ...b, resolved: choice } as ApprovalBlock) : b,
        ),
      });
    }
    this.mutate(sessionId, (st) => ({
      ...st,
      pendingApproval: st.pendingApproval?.id === blockId ? null : st.pendingApproval,
      turns: st.turns.map((t) => ({
        ...t,
        blocks: t.blocks.map((b) =>
          b.kind === 'approval' && b.id === blockId ? ({ ...b, resolved: choice } as ApprovalBlock) : b,
        ),
      })),
    }));
  }

  /** Every unresolved approval in the transcript, oldest first — feeds the
   *  chat's sticky approval dock so nothing needs scrolling back to answer. */
  pendingApprovals(sessionId: string): ApprovalBlock[] {
    return this.state(sessionId).turns.flatMap((t) =>
      t.blocks.filter((b): b is ApprovalBlock => b.kind === 'approval' && !b.resolved),
    );
  }

  /** Every unresolved approval across every live folded session. This powers
   *  the global approvals inbox so a gate in another chat is never buried. */
  pendingApprovalsAcrossSessions(): PendingApprovalItem[] {
    const pending: PendingApprovalItem[] = [];
    for (const [sessionId, st] of this.sessions) {
      for (const turn of st.turns) {
        for (const block of turn.blocks) {
          if (block.kind === 'approval' && !block.resolved) {
            pending.push({ sessionId, turnId: turn.id, createdAt: turn.createdAt, block });
          }
        }
      }
    }
    return pending.sort((a, b) => a.createdAt - b.createdAt || a.sessionId.localeCompare(b.sessionId));
  }

  /** Interrupt: seal whatever was streaming so it stays in the transcript. */
  finishDraft(sessionId: string): void {
    const draft = this.drafts.get(sessionId);
    if (draft) {
      draft.complete = true;
      this.commitDraft(sessionId);
    } else {
      this.setBusy(sessionId, false);
    }
  }

  // ---- Event folding ----

  fold(ev: GatewayEvent): void {
    const id = ev.session_id ? this.canon(ev.session_id) : this.focusId;
    if (!id) return;
    this.touch(id);
    const p: any = ev.payload ?? {};
    switch (ev.type) {
      case 'message.delta':
        this.updateDraft(id, (t) => {
          const last = t.blocks[t.blocks.length - 1];
          if (last && last.kind === 'text') (last as TextBlock).text += p.text ?? '';
          else t.blocks.push({ kind: 'text', id: nextId('txt'), text: p.text ?? '' });
        });
        break;
      case 'thinking.delta':
      case 'reasoning.delta':
        this.updateDraft(id, (t) => {
          const last = t.blocks[t.blocks.length - 1];
          if (last && last.kind === 'thinking') (last as ThinkingBlock).text += p.text ?? p.delta ?? '';
          else t.blocks.push({ kind: 'thinking', id: nextId('think'), text: p.text ?? p.delta ?? '' });
        });
        break;
      case 'tool.start':
        this.updateDraft(id, (t) => {
          t.blocks.push({
            kind: 'tool',
            id: nextId('tool'),
            callId: p.call_id,
            name: p.name ?? 'tool',
            args: p.args,
            preview: p.preview,
            status: 'running',
            startedAt: Date.now(),
          });
        });
        break;
      case 'tool.progress':
      case 'tool.generating':
        this.updateDraft(id, (t) => {
          const tool = findRunningTool(t, p.call_id, p.name);
          if (tool) tool.streaming = (tool.streaming ?? '') + (p.text ?? '');
        });
        break;
      case 'tool.complete':
        this.updateDraft(id, (t) => {
          const tool = findRunningTool(t, p.call_id, p.name);
          if (tool) {
            tool.status = p.is_error ? 'error' : 'done';
            tool.result = p.summary ?? p.result;
            tool.diff = p.diff;
            tool.isError = p.is_error;
            tool.endedAt = Date.now();
            // surface artifacts hiding in tool results
            const blob = [p.result, p.summary, p.output, p.artifacts, p.files].filter(Boolean);
            const { artifacts } = extractArtifacts(blob, this.baseUrl);
            for (const a of artifacts) t.blocks.push(a);
          }
        });
        break;
      case 'approval.request':
      case 'sudo.request': {
        const block: ApprovalBlock = {
          kind: 'approval',
          id: nextId('appr'),
          approvalId: p.approval_id ?? p.request_id ?? nextId('aid'),
          toolName: p.tool_name ?? p.name ?? 'action',
          command: p.command ?? (p.args ? JSON.stringify(p.args) : undefined),
          reason: p.reason,
          choices: (p.choices as ApprovalChoice[]) ?? ['once', 'session', 'always', 'deny'],
        };
        this.updateDraft(id, (t) => t.blocks.push(block));
        this.mutate(id, (st) => ({ ...st, pendingApproval: block }));
        break;
      }
      case 'message.complete':
      case 'background.complete':
        if (this.drafts.get(id)) {
          const draft = this.drafts.get(id)!;
          draft.blocks = surfaceArtifactsInBlocks(draft.blocks, this.baseUrl);
          draft.complete = true;
          this.commitDraft(id);
        } else {
          this.setBusy(id, false);
        }
        break;
      case 'error':
        this.updateDraft(id, (t) =>
          t.blocks.push({
            kind: 'text',
            id: nextId('err'),
            // Plain language + a next step, not a bare stack-trace line.
            text: p.message
              ? `⚠️ The agent hit a problem: ${p.message}\n\nYou can send your message again, or check the agent is online.`
              : '⚠️ The agent ran into a problem and stopped. Send your message again, or check the agent is online.',
          }),
        );
        this.commitDraft(id);
        break;
    }
  }

  // ---- Internals ----

  private ensure(sessionId: string): SessionChatState {
    let st = this.sessions.get(sessionId);
    if (!st) {
      // Seed from the module LRU so history survives store/connection rebuilds.
      st = { turns: cachedTurns(sessionId), busy: false, pendingApproval: null };
      this.sessions.set(sessionId, st);
      this.evict();
    }
    return st;
  }

  private mutate(sessionId: string, fn: (st: SessionChatState) => SessionChatState): void {
    const cur = this.ensure(sessionId);
    const next = fn(cur);
    if (next === cur) return;
    this.sessions.set(sessionId, next);
    cacheTurns(sessionId, next.turns);
    this.version += 1;
    this.notify(sessionId);
    this.notifyAll();
  }

  private updateDraft(sessionId: string, mut: (t: Turn) => void): void {
    let draft = this.drafts.get(sessionId);
    if (!draft) {
      draft = { id: nextId('asst'), role: 'assistant', blocks: [], createdAt: Date.now(), complete: false };
    }
    mut(draft);
    const copy = { ...draft, blocks: [...draft.blocks] };
    this.drafts.set(sessionId, copy);
    this.mutate(sessionId, (st) => {
      const replaced = st.turns.some((t) => t.id === copy.id);
      const turns = replaced ? st.turns.map((t) => (t.id === copy.id ? copy : t)) : [...st.turns, copy];
      return { ...st, turns, busy: true };
    });
  }

  private commitDraft(sessionId: string): void {
    const draft = this.drafts.get(sessionId);
    if (!draft) return;
    this.drafts.delete(sessionId);
    this.mutate(sessionId, (st) => ({
      ...st,
      busy: false,
      turns: [...st.turns.filter((t) => t.id !== draft.id), draft],
    }));
  }

  private touch(sessionId: string): void {
    this.lastEventAt.set(sessionId, Date.now());
  }

  private notify(sessionId: string): void {
    const set = this.listeners.get(sessionId);
    if (set) for (const cb of [...set]) cb();
  }

  private notifyAll(): void {
    for (const cb of [...this.globalListeners]) cb();
  }

  private evict(): void {
    if (this.sessions.size <= MAX_SESSIONS) return;
    let oldestId: string | null = null;
    let oldestAt = Infinity;
    for (const [id, st] of this.sessions) {
      if (st.busy || id === this.focusId || this.listeners.has(id)) continue;
      const at = this.lastEventAt.get(id) ?? 0;
      if (at < oldestAt) {
        oldestAt = at;
        oldestId = id;
      }
    }
    if (oldestId) {
      this.sessions.delete(oldestId);
      this.drafts.delete(oldestId);
      this.lastEventAt.delete(oldestId);
    }
  }
}

/** The app-wide store. A singleton (not per-connection) so chat state survives
 *  connection switches and screens can subscribe before the socket exists. */
export const chatStore = new ChatStore();

function findRunningTool(t: Turn, callId?: string, name?: string): ToolBlock | undefined {
  return [...t.blocks]
    .reverse()
    .find(
      (b): b is ToolBlock =>
        b.kind === 'tool' && (callId ? b.callId === callId : b.name === name) && b.status === 'running',
    );
}

export function surfaceArtifactsInBlocks(blocks: Block[], baseUrl: string): Block[] {
  const out: Block[] = [];
  const seen = new Set<string>();
  for (const block of blocks) {
    if (block.kind === 'artifact') {
      seen.add(block.uri);
      out.push(block);
      continue;
    }
    if (block.kind !== 'text') {
      out.push(block);
      continue;
    }
    const { text, artifacts } = extractArtifacts(block.text, baseUrl);
    if (text) out.push({ ...block, text });
    for (const artifact of artifacts) {
      if (seen.has(artifact.uri)) continue;
      seen.add(artifact.uri);
      out.push(artifact);
    }
  }
  return out;
}

function contentText(content: SessionMessage['content']): string {
  if (!content) return '';
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map(contentText).filter(Boolean).join('\n');
  if (typeof content !== 'object') return '';

  const type = typeof content.type === 'string' ? content.type : '';
  if (type === 'text' && typeof content.text === 'string') return content.text;
  if (typeof content.transcript === 'string') return content.transcript;
  if (typeof content.caption === 'string') return content.caption;
  if (typeof content.text === 'string' && !/^(https?:|data:|file:|content:)/i.test(content.text)) return content.text;
  return '';
}

function resultText(content: SessionMessage['content']): string | undefined {
  if (!content) return undefined;
  if (typeof content === 'string') return content;
  const text = contentText(content);
  return text || JSON.stringify(content);
}

/** REST messages → renderable Turns (history hydration). */
export function turnsFromMessages(msgs: SessionMessage[], baseUrl: string): Turn[] {
  const turns: Turn[] = [];
  for (const m of msgs) {
    if (m.role === 'tool') {
      // attach to the most recent assistant turn as a completed tool block
      const last = [...turns].reverse().find((t) => t.role === 'assistant');
      const tool: ToolBlock = {
        kind: 'tool',
        id: nextId('tool'),
        callId: m.tool_call_id,
        name: m.tool_name ?? 'tool',
        result: resultText(m.content),
        status: 'done',
        startedAt: m.timestamp ?? Date.now(),
        endedAt: m.timestamp ?? Date.now(),
      };
      const { artifacts } = extractArtifacts(m.content, baseUrl);
      if (last) {
        last.blocks.push(tool, ...artifacts);
      } else {
        turns.push({
          id: nextId('asst'),
          role: 'assistant',
          blocks: [tool, ...artifacts],
          createdAt: tool.startedAt,
          complete: true,
        });
      }
      continue;
    }
    const blocks: Block[] = [];
    if (m.reasoning) blocks.push({ kind: 'thinking', id: nextId('think'), text: m.reasoning });
    if (m.content) {
      const { text, artifacts } = extractArtifacts(m.content, baseUrl);
      const visibleText = typeof m.content === 'string' ? text : contentText(m.content);
      if (visibleText) blocks.push({ kind: 'text', id: nextId('txt'), text: visibleText });
      blocks.push(...artifacts);
    }
    if (m.tool_calls?.length) {
      for (const tc of m.tool_calls) {
        let args: Record<string, any> | undefined;
        try {
          args = JSON.parse(tc.function.arguments);
        } catch {
          args = undefined;
        }
        blocks.push({
          kind: 'tool',
          id: nextId('tool'),
          callId: tc.id,
          name: tc.function.name,
          args,
          status: 'done',
          startedAt: m.timestamp ?? Date.now(),
          endedAt: m.timestamp ?? Date.now(),
        });
      }
    }
    if (!blocks.length) continue;
    turns.push({
      id: nextId(m.role),
      role: m.role,
      blocks,
      createdAt: m.timestamp ?? Date.now(),
      complete: true,
    });
  }
  return turns;
}
