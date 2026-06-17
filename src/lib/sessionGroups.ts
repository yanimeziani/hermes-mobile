import type { SessionInfo } from '@/api/types';

/**
 * Strip leaked model reasoning from human-facing text. Backends sometimes
 * title/preview sessions with the raw transcript head, which can open with a
 * `<think>…</think>` block (or an unterminated `<think>` head) — internal
 * monologue no human should read in a list row.
 */
export function stripThinking(text: string | null | undefined): string {
  if (!text) return '';
  let out = text.replace(/<think>[\s\S]*?<\/think>/gi, ' ');
  const open = out.search(/<think>/i);
  if (open >= 0) out = out.slice(0, open);
  return out.replace(/\s+/g, ' ').trim();
}

export type SessionListItem =
  | { kind: 'section'; key: string; title: string; count: number }
  | { kind: 'session'; key: string; session: SessionInfo };

export type SessionListScope = 'all' | 'chats' | 'scheduled';

export function sessionListCounts(sessions: SessionInfo[]) {
  return {
    chats: sessions.filter((session) => session.source !== 'cron').length,
    scheduled: sessions.filter((session) => session.source === 'cron').length,
  };
}

export function groupSessionsForList(sessions: SessionInfo[], scope: SessionListScope = 'all'): SessionListItem[] {
  const chats = sessions.filter((session) => session.source !== 'cron');
  const scheduled = sessions.filter((session) => session.source === 'cron');
  const items: SessionListItem[] = [];

  if (scope !== 'scheduled' && chats.length > 0) {
    items.push({ kind: 'section', key: 'section:chats', title: 'Chats', count: chats.length });
    items.push(...chats.map((session) => ({ kind: 'session' as const, key: session.id, session })));
  }

  if (scope !== 'chats' && scheduled.length > 0) {
    items.push({
      kind: 'section',
      key: 'section:scheduled',
      title: 'Scheduled runs',
      count: scheduled.length,
    });
    items.push(...scheduled.map((session) => ({ kind: 'session' as const, key: session.id, session })));
  }

  return items;
}
