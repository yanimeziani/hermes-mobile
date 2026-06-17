/**
 * AI provider choice — "Hermes included" by default, bring-your-own
 * OpenAI / MiniMax subscription as an alternative.
 *
 * Product contract (STACK.md §5): Hermes is the default inference provider
 * and the only one metered against the monthly task allowance. A client who
 * connects their own provider account pays that provider directly and their
 * BYO usage never consumes Hermes tasks. OAuth subscription sign-in is the
 * end state (upstream already ships a ChatGPT-subscription adapter); pasting
 * an API key is the v1 path.
 *
 * Pure module (no RN imports) so node --test can exercise it directly —
 * persistence lives in aiProviderStorage.ts.
 */

export type AiProviderId = 'gateway' | 'openai' | 'minimax';

export interface AiProviderSpec {
  id: AiProviderId;
  label: string;
  description: string;
  /** Whether the user must supply a credential for this provider. */
  needsKey: boolean;
  keyPlaceholder?: string;
  /** Hermes-side env var this credential maps to (control-plane apply contract). */
  envVar?: string;
  /** OAuth subscription sign-in state: shipped later, declared now (honest UI). */
  oauth: 'planned';
}

export const AI_PROVIDERS: readonly AiProviderSpec[] = [
  {
    id: 'gateway',
    label: 'Agent default',
    description: "Use the model your gateway is already configured with.",
    needsKey: false,
    oauth: 'planned',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    description: 'Use your own OpenAI account. Billed by OpenAI, not Hermes.',
    needsKey: true,
    keyPlaceholder: 'sk-…',
    envVar: 'OPENAI_API_KEY',
    oauth: 'planned',
  },
  {
    id: 'minimax',
    label: 'MiniMax',
    description: 'Use your own MiniMax account. Billed by MiniMax, not Hermes.',
    needsKey: true,
    keyPlaceholder: 'MiniMax API key',
    envVar: 'MINIMAX_API_KEY',
    oauth: 'planned',
  },
] as const;

export function isAiProviderId(value: unknown): value is AiProviderId {
  return value === 'gateway' || value === 'openai' || value === 'minimax';
}

export function providerSpec(id: AiProviderId): AiProviderSpec {
  const spec = AI_PROVIDERS.find((p) => p.id === id);
  if (!spec) throw new Error(`unknown provider: ${id}`);
  return spec;
}

export interface AiProviderChoice {
  provider: AiProviderId;
  /** Present only for providers with needsKey. Never logged, never in URLs. */
  apiKey?: string;
}

export type KeyValidation = { ok: true } | { ok: false; reason: string };

/**
 * Cheap client-side sanity check before saving — catches pasted whitespace,
 * truncated keys and obviously-wrong formats. The server remains the source
 * of truth (a key is only proven by a successful completion).
 */
export function validateProviderKey(provider: AiProviderId, rawKey: string): KeyValidation {
  const spec = providerSpec(provider);
  if (!spec.needsKey) return { ok: true };
  const key = rawKey.trim();
  if (!key) return { ok: false, reason: 'Paste your API key first.' };
  if (/\s/.test(key)) return { ok: false, reason: 'That key contains spaces — check the paste.' };
  if (key.length < 20) return { ok: false, reason: 'That key looks too short.' };
  if (provider === 'openai' && !key.startsWith('sk-')) {
    return { ok: false, reason: 'OpenAI keys start with “sk-”.' };
  }
  return { ok: true };
}

/** Serialize a choice for secure storage. Round-trips through parseChoice. */
export function serializeChoice(choice: AiProviderChoice): string {
  return JSON.stringify({ provider: choice.provider, apiKey: choice.apiKey ?? null });
}

export function parseChoice(raw: string | null | undefined): AiProviderChoice {
  if (!raw) return { provider: 'gateway' };
  try {
    const o = JSON.parse(raw) as Record<string, unknown>;
    if (!isAiProviderId(o.provider)) return { provider: 'gateway' };
    const apiKey = typeof o.apiKey === 'string' && o.apiKey ? o.apiKey : undefined;
    if (providerSpec(o.provider).needsKey && !apiKey) return { provider: 'gateway' };
    return { provider: o.provider, apiKey };
  } catch {
    return { provider: 'gateway' };
  }
}

/** Redact a stored key for display: `sk-…h2Qa` style, never the middle. */
export function redactKey(key: string): string {
  const k = key.trim();
  if (k.length <= 8) return '••••';
  return `${k.slice(0, 3)}…${k.slice(-4)}`;
}

/**
 * The control-plane apply contract (W2): body for
 * `PUT /v1/instances/:id/provider`. Kept here so app and contracts evolve
 * together; until the endpoint ships, callers show the stored-not-applied
 * state instead of pretending.
 */
export function providerApplyRequest(choice: AiProviderChoice): {
  provider: AiProviderId;
  envVar?: string;
  apiKey?: string;
} {
  const spec = providerSpec(choice.provider);
  return spec.needsKey
    ? { provider: choice.provider, envVar: spec.envVar, apiKey: choice.apiKey }
    : { provider: choice.provider };
}
