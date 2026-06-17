// src/backends/types.ts
//
// Universal agent-backend abstraction for Hermes.
//
// Hermes is the reference interface for MANY self-hosted agent gateways. Every
// backend (Hermes today; nemoclaw/openclaw/nullclaw next) is reached through ONE
// `AgentBackend` adapter that exposes (a) a `capabilities` descriptor and (b) a
// backend-neutral method surface. The UI reads `capabilities.<dimension>` BEFORE
// rendering and degrades per sub-flag — it never calls a method blindly and never
// drives UI from try/catch. Adapters resolve all uncertainty at connect() time so
// the UI sees settled booleans.
//
// This file defines the contract only. Concrete adapters live alongside
// (hermes.ts, etc.) and the registry (registry.ts) selects one per connection.

import type {
  ApprovalChoice,
  ArtifactKind,
  CronJob,
  GatewayEvent,
  MessagingPlatform,
  ModelOption,
  SessionInfo,
  SessionMessage,
  SessionSource,
  Skill,
  SubagentRecord,
} from '@/api/types';
import type { Connection } from '@/api/connection';

/* ────────────────────────────────────────────────────────────────────────── *
 * Backend identity
 * ────────────────────────────────────────────────────────────────────────── */

export type BackendKind = 'hermes' | 'nemoclaw' | 'openclaw' | 'nullclaw';

/** Result of a cheap reachability/classification probe (mirrors HermesClient.probe). */
export type ProbeKind =
  | 'ok'
  | 'auth-required'
  | 'auth-failed'
  | 'not-agent' // reachable but not a recognized agent gateway
  | 'unreachable';

export interface ProbeResult {
  ok: boolean;
  kind: ProbeKind;
  backend?: BackendKind; // which adapter claims this endpoint
  version?: string;
  authRequired?: boolean;
  activeSessions?: number;
  error?: string;
  hint?: string;
}

/* ────────────────────────────────────────────────────────────────────────── *
 * Capability descriptor
 *
 * Convention for every dimension:
 *   - `false` / absent  → unsupported. UI hides or disables.
 *   - sub-object        → supported, with granular flags describing WHICH parts.
 * Granularity is per sub-flag so a weak backend loses the MINIMUM surface area.
 * `'best-effort'` means "advertised, but the adapter only optimistically applies
 * it" (e.g. Hermes skill toggle) — UI should treat success as non-guaranteed.
 * ────────────────────────────────────────────────────────────────────────── */

export type Tri = boolean | 'best-effort';

export interface TransportCaps {
  ws: boolean; // bidirectional socket → true live streaming
  sse: boolean; // server-sent events fallback
  rest: true; // every backend has at least request/response
  ticketAuth: boolean; // short-lived WS ticket minting (keeps token out of URL)
}

export interface StreamingCaps {
  text: boolean; // message.delta token stream
  thinking: boolean; // thinking.delta / reasoning.delta
  tools: boolean; // tool.start/progress/complete lifecycle
  status: boolean; // status.update line
}

export interface SessionCaps {
  list: boolean;
  history: boolean;
  create: boolean;
  rename: boolean;
  delete: boolean;
  /** which surfaces a session may originate from; 'any' = unconstrained. */
  sources: SessionSource[] | 'any';
  crossSurface: boolean; // sessions started elsewhere (telegram/cron/cli) appear here
}

export interface SearchCaps {
  sessions: boolean; // server-side session search
  messages: boolean; // message-level full text
}

export interface CronCaps {
  list: boolean;
  create: boolean;
  delete: boolean;
  pause: boolean;
  trigger: boolean;
  scheduleKinds: ('once' | 'interval' | 'cron')[];
}

export interface SkillsCaps {
  list: boolean;
  toggle: Tri; // Hermes: 'best-effort' (PATCH→POST fallback, may no-op)
  tags: boolean;
  requires: boolean;
}

export interface ApprovalCaps {
  inline: boolean; // in-chat approval blocks
  choices: ApprovalChoice[]; // subset of once|session|always|deny
  channels: ('ws' | 'rest')[]; // respond transport(s); adapter picks
  escalations: ('sudo' | 'secret' | 'clarify')[];
}

export interface SubagentCaps {
  list: boolean; // REST snapshot
  liveUpdates: boolean; // subagent.update stream
}

export interface VoiceCaps {
  sendAudio: boolean; // raw audio multimodal block
  transcribe: boolean; // server transcription → text
  formats: string[]; // e.g. ['m4a','wav']
}

export interface AttachmentCaps {
  image: boolean;
  file: boolean;
  maxBytes?: number;
}

export interface ArtifactCaps {
  kinds: ArtifactKind[]; // which rich outputs render inline
  inlineRender: boolean; // false → always link/chip, never embed
}

export interface ModelCaps {
  list: boolean;
  perSession: boolean; // switch model per chat
  providers: boolean; // provider grouping/badges
  context: boolean; // context-window hint available
}

export interface LogCaps {
  tail: boolean;
  files: string[] | 'any';
  levels: boolean;
}

export interface AnalyticsCaps {
  usage: boolean;
  sessionStats: boolean;
  systemStats: boolean;
  cost: boolean;
}

export interface MessagingCaps {
  list: boolean;
  test: boolean;
  platforms: string[]; // telegram|discord|slack|whatsapp|signal|...
}

export interface GatewayControlCaps {
  restart: boolean;
  start: boolean;
  stop: boolean;
  updateCheck: boolean;
  requiresAdmin: boolean;
}

export interface SlashCaps {
  exec: boolean;
  complete: boolean; // autocomplete popover
}

export interface BackendCapabilities {
  transport: TransportCaps;
  streaming: StreamingCaps | false;
  sessions: SessionCaps | false;
  sessionFork: boolean;
  search: SearchCaps | false;
  cron: CronCaps | false;
  skills: SkillsCaps | false;
  approvals: ApprovalCaps | false;
  subagents: SubagentCaps | false;
  voiceInput: VoiceCaps | false;
  attachments: AttachmentCaps | false;
  artifacts: ArtifactCaps | false;
  models: ModelCaps | false;
  logs: LogCaps | false;
  analytics: AnalyticsCaps | false;
  messagingPlatforms: MessagingCaps | false;
  gatewayControl: GatewayControlCaps | false;
  slashCommands: SlashCaps | false;
  interrupt: boolean;
  autoApprove: boolean; // "yolo"
}

/* ────────────────────────────────────────────────────────────────────────── *
 * Live event stream abstraction
 *
 * The WS event vocabulary is the real coupling surface. Every backend MUST
 * normalize its stream into this neutral envelope. We keep the field names
 * identical to the Hermes `GatewayEvent` so the existing useChatSession reducer
 * folds them unchanged; non-Hermes adapters TRANSLATE into these names.
 * ────────────────────────────────────────────────────────────────────────── */

/** Neutral connection state machine (superset of GatewayClient's). */
export type BackendConnState = 'idle' | 'connecting' | 'open' | 'closed' | 'error';

/** A normalized live event. `type` is a neutral event name (see AgentEventName). */
export type AgentEvent = GatewayEvent;

/**
 * The irreducible core every chat-capable backend must emit (or the chat
 * surface degrades to nothing). Names mirror Hermes so no reducer change is
 * needed. Optional/extended events beyond this set degrade by absence.
 */
export type CoreAgentEventName =
  | 'message.start'
  | 'message.delta'
  | 'thinking.delta'
  | 'reasoning.delta'
  | 'tool.start'
  | 'tool.progress'
  | 'tool.complete'
  | 'approval.request'
  | 'message.complete'
  | 'background.complete'
  | 'error';

export type Unsubscribe = () => void;

/** Prompt attachment, backend-neutral (adapter decides wire encoding). */
export interface PromptAttachment {
  kind: 'image' | 'audio' | 'file';
  /** base64 data URL (already encoded by the caller via lib/files). */
  dataUrl: string;
  mime?: string;
  name?: string;
}

/* ────────────────────────────────────────────────────────────────────────── *
 * Typed unsupported-capability error
 *
 * Thrown by an adapter ONLY if the UI calls a guarded method without checking
 * the flag (a programming error). Normal degradation never reaches a throw —
 * the UI reads capabilities first.
 * ────────────────────────────────────────────────────────────────────────── */

export class CapabilityUnsupportedError extends Error {
  constructor(
    public readonly backend: BackendKind,
    public readonly capability: keyof BackendCapabilities | string,
  ) {
    super(`Backend "${backend}" does not support capability "${capability}".`);
    this.name = 'CapabilityUnsupportedError';
  }
}

/* ────────────────────────────────────────────────────────────────────────── *
 * The AgentBackend interface — the FULL union of operations the UI needs.
 *
 * Method names are backend-neutral. Every method whose dimension is optional is
 * guarded: the UI must consult `capabilities` first. Optional methods may be
 * absent on a given adapter (use `?`) OR throw CapabilityUnsupportedError.
 * ────────────────────────────────────────────────────────────────────────── */

export interface AgentBackend {
  readonly kind: BackendKind;
  readonly connection: Connection;

  /**
   * Resolved at connect() time (static manifest merged with runtime probe).
   * Read-only to the UI; stable for the life of the connection.
   */
  readonly capabilities: BackendCapabilities;

  /* ── lifecycle ── */
  /** Cheap reachability + classification. Never throws. */
  probe(): Promise<ProbeResult>;
  /** Opens transport (WS if available) and REFINES capabilities via probe. */
  connect(): Promise<void>;
  close(): void;
  /** Immediate reconnect (used on app-foreground). */
  reconnect(): void;
  /** Current transport state + immediate-fire subscription. */
  state(): BackendConnState;
  onState(cb: (s: BackendConnState) => void): Unsubscribe;

  /* ── live event stream (core) ── */
  /** Subscribe to a specific neutral event name, or '*' for all. */
  onEvent(name: CoreAgentEventName | string | '*', cb: (e: AgentEvent) => void): Unsubscribe;
  /** Re-bind a (re)connected stream to a session so live events resume. */
  attachSession(sessionId: string): Promise<void>;

  /* ── sessions ── */
  listSessions(limit?: number, offset?: number): Promise<SessionInfo[]>;
  searchSessions?(q: string): Promise<SessionInfo[]>;
  getMessages(sessionId: string): Promise<SessionMessage[]>;
  createSession(opts?: { model?: string; title?: string }): Promise<SessionInfo | { sessionId: string }>;
  renameSession?(id: string, title: string): Promise<void>;
  forkSession?(id: string): Promise<SessionInfo>;
  deleteSession?(id: string): Promise<void>;

  /* ── prompt / streaming (core) ── */
  submitPrompt(sessionId: string, text: string): Promise<void>;
  /** Multimodal; adapter falls back to text-only when attachments unsupported. */
  submitPromptRich?(sessionId: string, text: string, attachments: PromptAttachment[]): Promise<void>;
  interrupt?(sessionId: string): Promise<void>;

  /* ── approvals (human-in-the-loop) ── */
  respondApproval?(approvalId: string, choice: ApprovalChoice, sessionId?: string): Promise<void>;
  setAutoApprove?(sessionId: string, enabled: boolean): Promise<void>;

  /* ── slash commands ── */
  execSlash?(command: string, sessionId: string): Promise<{ output?: string; warning?: string }>;
  completeSlash?(
    text: string,
  ): Promise<{ items?: { display: string; text: string; meta?: string }[]; replaceFrom?: number }>;

  /* ── subagents ── */
  listSubagents?(): Promise<SubagentRecord[]>;

  /* ── cron / scheduled runs ── */
  listJobs?(): Promise<CronJob[]>;
  createJob?(body: {
    prompt: string;
    schedule: string;
    name?: string;
    model?: string;
    toolset?: string;
  }): Promise<CronJob>;
  runJob?(id: string): Promise<void>;
  pauseJob?(id: string, paused: boolean): Promise<void>;
  deleteJob?(id: string): Promise<void>;

  /* ── skills ── */
  listSkills?(): Promise<Skill[]>;
  toggleSkill?(name: string, enabled: boolean): Promise<void>;

  /* ── models ── */
  listModels?(): Promise<ModelOption[]>;
  setSessionModel?(sessionId: string, model: string): Promise<void>;

  /* ── voice ── */
  transcribeAudio?(dataUrl: string, mime?: string): Promise<string>;

  /* ── messaging platforms / connectors ── */
  getMessagingPlatforms?(): Promise<MessagingPlatform[]>;
  testMessagingPlatform?(id: string): Promise<{ ok: boolean; platform?: string; error?: string }>;

  /* ── observability ── */
  getLogs?(opts?: { file?: string; lines?: number; level?: string }): Promise<string[]>;
  getUsage?(): Promise<Record<string, any>>;
  getSessionStats?(): Promise<Record<string, any>>;
  getSystemStats?(): Promise<Record<string, any>>;

  /* ── gateway control ── */
  gatewayAction?(action: 'restart' | 'start' | 'stop'): Promise<void>;
  checkUpdate?(): Promise<{ current?: string; latest?: string; updateAvailable?: boolean }>;
}

/* ────────────────────────────────────────────────────────────────────────── *
 * Manifest = static claim of an adapter type, before any connection.
 * Used by the registry to pick an adapter and seed capabilities.
 * ────────────────────────────────────────────────────────────────────────── */

export interface BackendManifest {
  kind: BackendKind;
  label: string;
  /** Static (pre-connect) capability claim; refined by connect()/probe. */
  baseCapabilities: BackendCapabilities;
  /** Factory: build an adapter bound to a connection. */
  create(connection: Connection): AgentBackend;
  /** Cheap detection used by registry.detect() to auto-pick a backend. */
  detect(connection: Connection): Promise<ProbeResult>;
}
