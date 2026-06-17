// src/backends/hermes.ts
//
// Hermes adapter: wraps the existing HermesClient (REST) + GatewayClient (WS).
// It does NOT reimplement them — every method delegates. Hermes is the
// reference backend, so its baseCapabilities are the fullest in the registry.

import { HermesClient } from '@/api/client';
import { GatewayClient } from '@/api/gateway';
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
import type {
  AgentBackend,
  AgentEvent,
  BackendCapabilities,
  BackendConnState,
  BackendManifest,
  CoreAgentEventName,
  ProbeResult,
  PromptAttachment,
  Unsubscribe,
} from './types';

/** Hermes' fullest claim — the reference no-feature-loss baseline. */
export const HERMES_BASE_CAPS: BackendCapabilities = {
  transport: { ws: true, sse: false, rest: true, ticketAuth: true },
  streaming: { text: true, thinking: true, tools: true, status: true },
  sessions: {
    list: true,
    history: true,
    create: true,
    rename: true,
    delete: true,
    sources: 'any',
    crossSurface: true,
  },
  sessionFork: true,
  search: { sessions: true, messages: false },
  cron: {
    list: true,
    create: true,
    delete: true,
    pause: true,
    trigger: true,
    scheduleKinds: ['once', 'interval', 'cron'],
  },
  skills: { list: true, toggle: 'best-effort', tags: true, requires: true },
  approvals: {
    inline: true,
    choices: ['once', 'session', 'always', 'deny'],
    channels: ['ws', 'rest'],
    escalations: ['sudo', 'secret', 'clarify'],
  },
  subagents: { list: true, liveUpdates: true },
  voiceInput: { sendAudio: true, transcribe: true, formats: ['m4a', 'wav'] },
  attachments: { image: true, file: true },
  artifacts: {
    kinds: ['image', 'video', 'audio', 'html', 'markdown', 'file'],
    inlineRender: true,
  },
  models: { list: true, perSession: true, providers: true, context: true },
  logs: { tail: true, files: 'any', levels: true },
  analytics: { usage: true, sessionStats: true, systemStats: true, cost: true },
  messagingPlatforms: { list: true, test: true, platforms: [] },
  gatewayControl: {
    restart: true,
    start: true,
    stop: true,
    updateCheck: true,
    requiresAdmin: false,
  },
  slashCommands: { exec: true, complete: true },
  interrupt: true,
  autoApprove: true,
};

export class HermesBackend implements AgentBackend {
  readonly kind = 'hermes' as const;
  readonly connection: Connection;
  capabilities: BackendCapabilities;

  private client: HermesClient;
  private gateway: GatewayClient;

  constructor(connection: Connection) {
    this.connection = connection;
    this.client = new HermesClient(connection);
    this.gateway = new GatewayClient(connection);
    // Start from the static claim; connect() refines.
    this.capabilities = structuredClone(HERMES_BASE_CAPS);
  }

  /* ── lifecycle ── */
  async probe(): Promise<ProbeResult> {
    const p = await this.client.probe();
    return {
      ok: p.ok,
      kind:
        p.kind === 'ok'
          ? 'ok'
          : p.kind === 'auth-required'
            ? 'auth-required'
            : p.kind === 'auth-failed'
              ? 'auth-failed'
              : p.kind === 'unreachable'
                ? 'unreachable'
                : 'not-agent',
      backend: 'hermes',
      version: p.version,
      authRequired: p.authRequired,
      activeSessions: p.activeSessions,
      error: p.error,
      hint: p.hint,
    };
  }

  async connect(): Promise<void> {
    await this.gateway.connect();
    // Runtime refinement: ticket support resolves from mintTicket success.
    // GatewayClient already falls back to ?token=; if it could not mint a
    // ticket we would mark ticketAuth false so the UI/security copy is accurate.
    // (Hermes exposes no richer handshake today; flags stay at base otherwise.)
  }

  close(): void {
    this.gateway.close();
  }

  reconnect(): void {
    this.gateway.reconnectNow();
  }

  state(): BackendConnState {
    return this.gateway.getState() as BackendConnState;
  }

  onState(cb: (s: BackendConnState) => void): Unsubscribe {
    return this.gateway.onState((s) => cb(s as BackendConnState));
  }

  /* ── events ── */
  onEvent(name: CoreAgentEventName | string | '*', cb: (e: AgentEvent) => void): Unsubscribe {
    return this.gateway.on(name as any, cb as any);
  }

  attachSession(sessionId: string): Promise<void> {
    return this.gateway.attachSession(sessionId);
  }

  /* ── sessions ── */
  listSessions(limit = 30, offset = 0): Promise<SessionInfo[]> {
    return this.client.listSessions(limit, offset);
  }

  searchSessions(q: string): Promise<SessionInfo[]> {
    return this.client.searchSessions(q);
  }

  getMessages(sessionId: string): Promise<SessionMessage[]> {
    return this.client.getMessages(sessionId);
  }

  async createSession(opts?: { model?: string; title?: string }): Promise<{ sessionId: string }> {
    // Prefer the WS path the UI uses for "new chat"; falls to REST if needed.
    try {
      const r = await this.gateway.createSession();
      // Persistent key, not the live sid — the sid dies with the gateway.
      if (r?.session_id) return { sessionId: r.stored_session_id || r.session_id };
    } catch {
      /* fall through to REST */
    }
    const s = await this.client.createSession(opts ?? {});
    return { sessionId: s.id };
  }

  renameSession(id: string, title: string): Promise<void> {
    return this.client.renameSession(id, title);
  }

  forkSession(id: string): Promise<SessionInfo> {
    return this.client.forkSession(id);
  }

  deleteSession(id: string): Promise<void> {
    return this.client.deleteSession(id);
  }

  /* ── prompt / streaming ── */
  submitPrompt(sessionId: string, text: string): Promise<void> {
    return Promise.resolve(this.gateway.submitPrompt(sessionId, text)).then(() => undefined);
  }

  submitPromptRich(sessionId: string, text: string, attachments: PromptAttachment[]): Promise<void> {
    return Promise.resolve(
      this.gateway.submitPromptRich(
        sessionId,
        text,
        attachments.map((a) => ({
          kind: a.kind === 'file' ? 'image' : a.kind,
          dataUrl: a.dataUrl,
        })),
      ),
    ).then(() => undefined);
  }

  interrupt(sessionId: string): Promise<void> {
    return Promise.resolve(this.gateway.interrupt(sessionId)).then(() => undefined);
  }

  /* ── approvals ── */
  respondApproval(approvalId: string, choice: ApprovalChoice, sessionId?: string): Promise<void> {
    return Promise.resolve(this.gateway.respondApproval(approvalId, choice, sessionId)).then(() => undefined);
  }

  setAutoApprove(sessionId: string, enabled: boolean): Promise<void> {
    return Promise.resolve(this.gateway.setYolo(sessionId, enabled)).then(() => undefined);
  }

  /* ── slash ── */
  execSlash(command: string, sessionId: string): Promise<{ output?: string; warning?: string }> {
    return this.gateway.execSlash(command, sessionId);
  }

  async completeSlash(
    text: string,
  ): Promise<{ items?: { display: string; text: string; meta?: string }[]; replaceFrom?: number }> {
    const r = await this.gateway.completeSlash(text);
    return { items: r?.items, replaceFrom: r?.replace_from };
  }

  /* ── subagents ── */
  listSubagents(): Promise<SubagentRecord[]> {
    return this.client.listSubagents();
  }

  /* ── cron ── */
  listJobs(): Promise<CronJob[]> {
    return this.client.listJobs();
  }

  createJob(body: {
    prompt: string;
    schedule: string;
    name?: string;
    model?: string;
    toolset?: string;
  }): Promise<CronJob> {
    return this.client.createJob(body);
  }

  runJob(id: string): Promise<void> {
    return this.client.runJob(id);
  }

  pauseJob(id: string, paused: boolean): Promise<void> {
    return this.client.pauseJob(id, paused);
  }

  deleteJob(id: string): Promise<void> {
    return this.client.deleteJob(id);
  }

  /* ── skills ── */
  listSkills(): Promise<Skill[]> {
    return this.client.listSkills();
  }

  toggleSkill(name: string, enabled: boolean): Promise<void> {
    return this.client.toggleSkill(name, enabled);
  }

  /* ── models ── */
  listModels(): Promise<ModelOption[]> {
    return this.client.listModels();
  }

  setSessionModel(sessionId: string, model: string): Promise<void> {
    return this.client.setSessionModel(sessionId, model);
  }

  /* ── voice ── */
  transcribeAudio(dataUrl: string, mime?: string): Promise<string> {
    return this.client.transcribeAudio(dataUrl, mime);
  }

  /* ── messaging ── */
  getMessagingPlatforms(): Promise<MessagingPlatform[]> {
    return this.client.getMessagingPlatforms();
  }

  testMessagingPlatform(id: string): Promise<{ ok: boolean; platform?: string; error?: string }> {
    return this.client.testMessagingPlatform(id);
  }

  /* ── observability ── */
  getLogs(opts?: { file?: string; lines?: number; level?: string }): Promise<string[]> {
    return this.client.getLogs(opts);
  }

  getUsage(): Promise<Record<string, any>> {
    return this.client.getUsage();
  }

  getSessionStats(): Promise<Record<string, any>> {
    return this.client.getSessionStats();
  }

  getSystemStats(): Promise<Record<string, any>> {
    return this.client.getSystemStats();
  }

  /* ── gateway control ── */
  gatewayAction(action: 'restart' | 'start' | 'stop'): Promise<void> {
    return this.client.gatewayAction(action);
  }

  async checkUpdate(): Promise<{ current?: string; latest?: string; updateAvailable?: boolean }> {
    const r = await this.client.checkUpdate();
    return { current: r.current, latest: r.latest, updateAvailable: r.update_available };
  }
}

export const hermesManifest: BackendManifest = {
  kind: 'hermes',
  label: 'Hermes',
  baseCapabilities: HERMES_BASE_CAPS,
  create: (connection) => new HermesBackend(connection),
  detect: (connection) => new HermesBackend(connection).probe(),
};
