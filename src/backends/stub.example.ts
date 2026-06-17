// src/backends/stub.example.ts
//
// TEMPLATE for a new backend adapter (nemoclaw / openclaw / nullclaw).
// Copy to e.g. nemoclaw.ts, set kind, and implement only what the backend
// supports. Everything you set to `false` in capabilities is hidden by the UI;
// you may then OMIT the corresponding method (it's optional on AgentBackend).
//
// The ONLY hard requirements for working chat:
//   transport.rest (always) + (transport.ws || transport.sse || REST poll),
//   streaming (or one-shot reply), sessions.create + getMessages + list,
//   submitPrompt, the core events, and approvals (if the backend gates tools).

import type { Connection } from '@/api/connection';
import type { SessionInfo, SessionMessage } from '@/api/types';
import type {
  AgentBackend,
  AgentEvent,
  BackendCapabilities,
  BackendConnState,
  BackendManifest,
  CoreAgentEventName,
  ProbeResult,
  Unsubscribe,
} from './types';

/** A deliberately reduced backend: REST+SSE, text-only streaming, no cron/skills. */
const NEMOCLAW_BASE_CAPS: BackendCapabilities = {
  transport: { ws: false, sse: true, rest: true, ticketAuth: false },
  streaming: { text: true, thinking: false, tools: true, status: false },
  sessions: {
    list: true,
    history: true,
    create: true,
    rename: false,
    delete: true,
    sources: ['app'],
    crossSurface: false,
  },
  sessionFork: false,
  search: false, // → UI falls back to client-side filter
  cron: false, // → Jobs tab hidden
  skills: false, // → Skills tab hidden
  approvals: {
    // tool gating, only once|deny
    inline: true,
    choices: ['once', 'deny'],
    channels: ['rest'],
    escalations: [],
  },
  subagents: false,
  voiceInput: { sendAudio: false, transcribe: true, formats: ['m4a'] }, // record→transcribe→send text
  attachments: { image: true, file: false },
  artifacts: { kinds: ['image', 'markdown'], inlineRender: true }, // others → link chip
  models: { list: true, perSession: false, providers: false, context: false },
  logs: false,
  analytics: false,
  messagingPlatforms: false,
  gatewayControl: false,
  slashCommands: false, // → "/" affordance hidden
  interrupt: false, // → stop button hidden
  autoApprove: false, // → yolo toggle hidden
};

export class NemoclawBackend implements AgentBackend {
  readonly kind = 'nemoclaw' as const;
  readonly connection: Connection;
  capabilities =
    typeof structuredClone === 'function'
      ? structuredClone(NEMOCLAW_BASE_CAPS)
      : (JSON.parse(JSON.stringify(NEMOCLAW_BASE_CAPS)) as BackendCapabilities);

  constructor(connection: Connection) {
    this.connection = connection;
  }

  async probe(): Promise<ProbeResult> {
    /* GET <base>/health → classify */
    return { ok: true, kind: 'ok', backend: 'nemoclaw' };
  }
  async connect(): Promise<void> {
    /* open SSE; refine caps from handshake */
  }
  close(): void {}
  reconnect(): void {}
  state(): BackendConnState {
    return 'open';
  }
  onState(_cb: (s: BackendConnState) => void): Unsubscribe {
    return () => {};
  }

  // Core event stream: TRANSLATE this backend's SSE frames into the neutral
  // event names (message.delta, tool.start, approval.request, message.complete…)
  // so the existing useChatSession reducer folds them with zero changes.
  onEvent(_name: CoreAgentEventName | string | '*', _cb: (e: AgentEvent) => void): Unsubscribe {
    return () => {};
  }
  async attachSession(_id: string): Promise<void> {}

  async listSessions(): Promise<SessionInfo[]> {
    return [];
  }
  async getMessages(_id: string): Promise<SessionMessage[]> {
    return [];
  }
  async createSession(): Promise<{ sessionId: string }> {
    return { sessionId: '' };
  }
  async deleteSession(_id: string): Promise<void> {}

  async submitPrompt(_sessionId: string, _text: string): Promise<void> {}
  // submitPromptRich omitted → UI auto-uses submitPrompt (text fallback).
  // interrupt, execSlash, listJobs, listSkills, listSubagents, getLogs, …
  // ALL omitted because their capabilities are false; the UI never calls them.

  async transcribeAudio(_dataUrl: string, _mime?: string): Promise<string> {
    return '';
  }
}

export const nemoclawManifest: BackendManifest = {
  kind: 'nemoclaw',
  label: 'Nemoclaw',
  baseCapabilities: NEMOCLAW_BASE_CAPS,
  create: (c) => new NemoclawBackend(c),
  detect: (c) => new NemoclawBackend(c).probe(),
};
