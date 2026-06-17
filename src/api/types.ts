/**
 * Data contracts mirrored from the Hermes Agent gateway.
 *
 * Sources in the Hermes codebase:
 *   - REST + SSE:    gateway/platforms/api_server.py
 *   - WS JSON-RPC:   web/src/lib/gatewayClient.ts  (the existing web UI client)
 *   - Storage model: hermes_state.py (sessions / messages tables)
 */

export type SessionSource =
  | 'cli'
  | 'api'
  | 'telegram'
  | 'discord'
  | 'slack'
  | 'whatsapp'
  | 'signal'
  | 'cron'
  | 'mobile'
  | (string & {});

export interface SessionInfo {
  id: string;
  source: SessionSource | null;
  model: string | null;
  title: string | null;
  started_at: number | null;
  ended_at: number | null;
  last_active?: number | null;
  is_active?: boolean;
  message_count: number;
  tool_call_count: number;
  input_tokens: number;
  output_tokens: number;
  preview?: string | null;
  parent_session_id?: string | null;
  estimated_cost_usd?: number | null;
}

export type Role = 'user' | 'assistant' | 'system' | 'tool';

export interface ToolCallRef {
  id: string;
  type?: 'function';
  function: { name: string; arguments: string };
}

export interface SessionMessage {
  role: Role;
  content: string | Record<string, any> | any[] | null;
  tool_calls?: ToolCallRef[];
  tool_name?: string;
  tool_call_id?: string;
  reasoning?: string | null;
  timestamp?: number;
  finish_reason?: string | null;
}

/**
 * Live event names emitted over the gateway WebSocket (JSON-RPC `event`
 * notifications). Mirrors web/src/lib/gatewayClient.ts.
 */
export type GatewayEventName =
  | 'gateway.ready'
  | 'session.info'
  | 'message.start'
  | 'message.delta'
  | 'message.complete'
  | 'thinking.delta'
  | 'reasoning.delta'
  | 'reasoning.available'
  | 'status.update'
  | 'tool.start'
  | 'tool.progress'
  | 'tool.generating'
  | 'tool.complete'
  | 'clarify.request'
  | 'approval.request'
  | 'sudo.request'
  | 'secret.request'
  | 'background.complete'
  | 'subagent.update'
  | 'error';

export interface GatewayEvent<P = any> {
  type: GatewayEventName;
  session_id?: string;
  payload?: P;
}

// ---- Event payload shapes (best-effort, tolerant of extra fields) ----

export interface MessageDeltaPayload {
  text: string;
}
export interface ToolStartPayload {
  name: string;
  call_id?: string;
  args?: Record<string, any>;
  preview?: string;
}
export interface ToolProgressPayload {
  call_id?: string;
  text?: string;
  name?: string;
}
export interface ToolCompletePayload {
  name?: string;
  call_id?: string;
  summary?: string;
  result?: string;
  is_error?: boolean;
  diff?: string;
  duration?: number;
}
export interface ApprovalRequestPayload {
  approval_id: string;
  tool_name: string;
  command?: string;
  reason?: string;
  args?: Record<string, any>;
  choices?: ApprovalChoice[];
}
export type ApprovalChoice = 'once' | 'session' | 'always' | 'deny';

export interface ClarifyRequestPayload {
  prompt: string;
  request_id?: string;
}

// ---- Chat-turn view model (what the UI renders) ----

export type BlockKind = 'text' | 'thinking' | 'tool' | 'approval' | 'artifact';

export interface TextBlock {
  kind: 'text';
  id: string;
  text: string;
}
export interface ThinkingBlock {
  kind: 'thinking';
  id: string;
  text: string;
}
export interface ToolBlock {
  kind: 'tool';
  id: string;
  callId?: string;
  name: string;
  args?: Record<string, any>;
  preview?: string;
  streaming?: string;
  result?: string;
  diff?: string;
  isError?: boolean;
  status: 'running' | 'done' | 'error';
  startedAt: number;
  endedAt?: number;
}
export interface ApprovalBlock {
  kind: 'approval';
  id: string;
  approvalId: string;
  toolName: string;
  command?: string;
  reason?: string;
  choices: ApprovalChoice[];
  resolved?: ApprovalChoice;
}
export interface ArtifactBlock {
  kind: 'artifact';
  id: string;
  mime: ArtifactKind;
  uri: string;
  caption?: string;
}

export type Block =
  | TextBlock
  | ThinkingBlock
  | ToolBlock
  | ApprovalBlock
  | ArtifactBlock;

export type ArtifactKind =
  | 'image'
  | 'video'
  | 'audio'
  | 'html'
  | 'markdown'
  | 'pdf'
  | 'document'
  | 'spreadsheet'
  | 'presentation'
  | 'text'
  | 'archive'
  | 'code'
  | 'file';

export interface Turn {
  id: string;
  role: Role;
  blocks: Block[];
  createdAt: number;
  complete: boolean;
}

// ---- Subagents (delegate_task) ----
export interface SubagentRecord {
  subagent_id: string;
  parent_id?: string;
  depth: number;
  goal: string;
  model?: string;
  started_at: number;
  tool_count?: number;
  status: 'running' | 'completed' | 'failed';
}

// ---- Scheduled jobs (cron) ----
export interface ScheduleSpec {
  kind: 'once' | 'interval' | 'cron';
  run_at?: string;
  minutes?: number;
  expr?: string;
  display?: string;
}
export interface CronJob {
  id: string;
  name: string;
  prompt: string;
  schedule: ScheduleSpec;
  schedule_display?: string;
  enabled: boolean;
  state: 'scheduled' | 'paused' | 'completed';
  model?: string;
  toolset?: string;
  created_at?: number;
  last_run_at?: string | null;
  last_run_output?: string;
  error?: string | null;
  run_count?: number;
}

// ---- Skills ----
export interface Skill {
  name: string;
  description?: string;
  tags?: string[];
  enabled?: boolean;
  requires?: string[];
}

// ---- Models ----
export interface ModelOption {
  id: string;
  provider?: string;
  label?: string;
  context?: number;
}

// ---- Messaging platforms (the connectors Hermes replaces) ----
export interface MessagingPlatform {
  id: string;
  name?: string;
  platform?: string;
  enabled?: boolean;
  configured?: boolean;
  connected?: boolean;
  status?: string;
  detail?: string;
  username?: string;
}
