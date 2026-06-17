// src/backends/registry.ts
//
// The capability registry: maps BackendKind → manifest, builds an adapter for a
// connection, and provides the capability-gating helpers the UI uses to decide
// hide / disable / fallback. Adding a backend = registering one manifest here.

import type { Connection } from '@/api/connection';
import { hermesManifest, HERMES_BASE_CAPS } from './hermes';
import { nemoclawManifest, NEMOCLAW_BASE_CAPS } from './nemoclaw';
import { openclawManifest, OPENCLAW_BASE_CAPS } from './openclaw';
import { nullclawManifest, NULLCLAW_BASE_CAPS } from './nullclaw';
import type {
  AgentBackend,
  BackendCapabilities,
  BackendKind,
  BackendManifest,
  ProbeResult,
} from './types';

/* ────────────────────────────────────────────────────────────────────────── *
 * Manifest registry. One entry per supported backend. Open for extension:
 * register a new manifest here and it becomes constructible + detectable.
 * Hermes talks to exactly ONE backend at a time; the active connection picks it.
 * ────────────────────────────────────────────────────────────────────────── */

const MANIFESTS: Partial<Record<BackendKind, BackendManifest>> = {
  hermes: hermesManifest,
  nemoclaw: nemoclawManifest,
  openclaw: openclawManifest,
  nullclaw: nullclawManifest,
};

/** The fallback backend used when a connection names none / an unknown kind. */
export const DEFAULT_BACKEND_KIND: BackendKind = 'hermes';

/* ────────────────────────────────────────────────────────────────────────── *
 * Default capability sets — the pre-connect (static) claim per backend kind.
 * Read by a backend-picker UI before any connection exists; the live adapter's
 * `capabilities` refines these at connect() time.
 * ────────────────────────────────────────────────────────────────────────── */

export const DEFAULT_CAPABILITIES: Partial<Record<BackendKind, BackendCapabilities>> = {
  hermes: HERMES_BASE_CAPS,
  nemoclaw: NEMOCLAW_BASE_CAPS,
  openclaw: OPENCLAW_BASE_CAPS,
  nullclaw: NULLCLAW_BASE_CAPS,
};

/** Static capability claim for a kind (defaults to Hermes', the fullest). */
export function baseCapabilitiesFor(kind: BackendKind = DEFAULT_BACKEND_KIND): BackendCapabilities {
  return MANIFESTS[kind]?.baseCapabilities ?? HERMES_BASE_CAPS;
}

/** All registered manifests (for a backend-picker UI). */
export function listBackends(): BackendManifest[] {
  return Object.values(MANIFESTS).filter((m): m is BackendManifest => m != null);
}

/** Build an adapter for an explicit backend kind (default 'hermes'). */
export function createBackend(
  connection: Connection,
  kind: BackendKind = DEFAULT_BACKEND_KIND,
): AgentBackend {
  const m = MANIFESTS[kind] ?? MANIFESTS[DEFAULT_BACKEND_KIND]!;
  return m.create(connection);
}

/**
 * The connection's declared backend, if any. `Connection` does not (yet) carry a
 * `backendKind` field, so we read it defensively: a future migration can add the
 * field without breaking this call site. Unknown / absent → the default kind.
 */
export function backendKindFor(connection: Connection): BackendKind {
  const declared = (connection as Connection & { backendKind?: BackendKind }).backendKind;
  if (declared && MANIFESTS[declared]) return declared;
  return DEFAULT_BACKEND_KIND;
}

/**
 * Resolve the AgentBackend for a connection from its declared backend kind,
 * defaulting to Hermes. Single entry point the provider uses to turn a stored
 * connection into a live adapter.
 */
export function resolveBackend(connection: Connection): AgentBackend {
  return createBackend(connection, backendKindFor(connection));
}

/**
 * Auto-detect which backend an endpoint speaks by probing each manifest in
 * priority order; first `ok`/`auth-required` wins. Falls back to Hermes (the
 * dashboard `/api/...` dialect) when nothing self-identifies.
 */
export async function detectBackend(
  connection: Connection,
): Promise<{ kind: BackendKind; probe: ProbeResult }> {
  const order: BackendKind[] = ['hermes', 'nemoclaw', 'openclaw', 'nullclaw'];
  let last: ProbeResult | undefined;
  for (const kind of order) {
    const m = MANIFESTS[kind];
    if (!m) continue;
    const probe = await m.detect(connection).catch(
      (e): ProbeResult => ({
        ok: false,
        kind: 'unreachable',
        error: String(e?.message ?? e),
      }),
    );
    last = probe;
    if (probe.ok || probe.kind === 'auth-required') return { kind, probe };
  }
  return { kind: DEFAULT_BACKEND_KIND, probe: last ?? { ok: false, kind: 'unreachable' } };
}

/* ────────────────────────────────────────────────────────────────────────── *
 * Capability-gating helpers — the UI's single read path.
 * Three legal degradation modes: 'show' | 'disable' | 'hide'.
 * ────────────────────────────────────────────────────────────────────────── */

export type DegradeMode = 'show' | 'disable' | 'hide';

/** True if a whole dimension is present (not false/absent). */
export function has<K extends keyof BackendCapabilities>(caps: BackendCapabilities, dim: K): boolean {
  const v = caps[dim];
  return v !== false && v != null;
}

/** Read a sub-flag, returning a default when the dimension is absent. */
export function sub<K extends keyof BackendCapabilities, R>(
  caps: BackendCapabilities,
  dim: K,
  pick: (d: Exclude<BackendCapabilities[K], false>) => R,
  fallback: R,
): R {
  const v = caps[dim];
  if (v === false || v == null) return fallback;
  return pick(v as Exclude<BackendCapabilities[K], false>);
}

/**
 * Resolve a tab/screen to a degradation mode.
 * Whole tabs hide when absent (an empty tab is worse than no tab).
 */
export function tabMode(caps: BackendCapabilities, dim: keyof BackendCapabilities): DegradeMode {
  return has(caps, dim) ? 'show' : 'hide';
}

/**
 * Resolve an in-context action (fork/rename/interrupt/trigger/test).
 * Disable-with-reason if the host surface is still shown; else hide.
 */
export function actionMode(supported: boolean, hostSurfaceShown: boolean): DegradeMode {
  if (supported) return 'show';
  return hostSurfaceShown ? 'disable' : 'hide';
}
