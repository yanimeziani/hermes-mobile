/**
 * chatTurns — pure helpers + an in-memory cache that keep a chat's rendered
 * Turns alive across navigation and reconnects.
 *
 * Why this exists: a chat's Turns live only in `useChatSession` React state, so
 * leaving the screen destroys them. The ONLY rehydration path is REST
 * `GET /api/sessions/{id}/messages`. When that lags, returns empty, or the
 * session id the gateway actually persisted under differs from the one we
 * navigated to, the screen would blank out everything you just saw.
 *
 *  - `cacheTurns` / `cachedTurns` give an instant, lossless restore on return
 *    (module memory survives navigation; it's intentionally NOT persisted to
 *    disk — chat content can be sensitive and SecureStore is size-limited).
 *  - `reconcileHydration` makes a freshly-fetched REST history additive rather
 *    than destructive: it never blanks live state on an empty/lagging fetch and
 *    never wipes an in-flight stream.
 */

import type { Turn } from '@/api/types';

/** Cap so a long-lived app session can't grow the cache without bound. */
const MAX_CACHED_SESSIONS = 24;
const cache = new Map<string, Turn[]>();

export function cachedTurns(sessionId: string | null): Turn[] {
  if (!sessionId) return [];
  return cache.get(sessionId) ?? [];
}

export function cacheTurns(sessionId: string | null, turns: Turn[]): void {
  if (!sessionId) return;
  // Re-insert to mark most-recently-used, then evict the oldest if over cap.
  cache.delete(sessionId);
  cache.set(sessionId, turns);
  if (cache.size > MAX_CACHED_SESSIONS) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
}

export function clearCachedTurns(sessionId: string): void {
  cache.delete(sessionId);
}

/** A content fingerprint for matching locally-folded turns against their
 *  REST-persisted counterparts (local ids never match server history). Only
 *  visible text — falling back to tool names — participates: thinking blocks
 *  are excluded because a live stream's thinking structure (interleaved,
 *  trailing title-generation thoughts) never matches the persisted
 *  `reasoning` field, which would make every reply look unpersisted and
 *  duplicate it on hydration. */
export function turnSignature(t: Turn): string {
  const text = t.blocks
    .filter((b): b is Extract<Turn['blocks'][number], { kind: 'text' }> => b.kind === 'text')
    .map((b) => b.text)
    .join(' ');
  const body =
    text.trim() ||
    t.blocks
      .filter((b) => b.kind === 'tool')
      .map((b) => `[${(b as { name?: string }).name ?? 'tool'}]`)
      .join('');
  return `${t.role}|${body.replace(/\s+/g, ' ').trim().slice(0, 200)}`;
}

/**
 * Fold a freshly-fetched REST history into whatever the chat is currently
 * showing, without ever losing visible content:
 *
 *  - while a turn is streaming (`busy`), keep current — replacing now would drop
 *    the in-flight draft mid-render;
 *  - if the fetch came back empty, keep current — REST is lagging or returned
 *    nothing for a not-yet-persisted / id-mismatched session, and an empty list
 *    must never overwrite real history;
 *  - otherwise the fetched history is authoritative (it also catches up a
 *    session that advanced on another surface — CLI, Telegram, cron), EXCEPT
 *    that any trailing local turns the fetch doesn't contain yet are kept:
 *    Hermes persists a reply only on completion, so REST can race a few
 *    seconds behind what already streamed to the screen.
 */
export function reconcileHydration(
  current: Turn[],
  hydrated: Turn[],
  opts: { busy: boolean },
): Turn[] {
  if (opts.busy) return current;
  if (hydrated.length === 0) return current;
  if (current.length === 0) return hydrated;
  const persisted = new Set(hydrated.map(turnSignature));
  const tail: Turn[] = [];
  for (let i = current.length - 1; i >= 0; i--) {
    if (persisted.has(turnSignature(current[i]))) break;
    tail.unshift(current[i]);
  }
  return tail.length ? [...hydrated, ...tail] : hydrated;
}
