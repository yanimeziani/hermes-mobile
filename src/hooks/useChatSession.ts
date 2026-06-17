/**
 * useChatSession — a thin subscriber onto the app-wide chatStore for one
 * session, plus the user-initiated actions (send / approve / interrupt).
 *
 * Event folding does NOT live here: the chatStore is bound to the gateway by
 * HermesProvider and folds every session's events whether or not a chat screen
 * is mounted — leaving and returning to a chat never loses live state. This
 * hook only (a) exposes the store's state for one session, (b) hydrates from
 * REST history, (c) sends prompts.
 */

import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';

import { chatStore, turnsFromMessages } from '@/hooks/chatStore';
import { fileToDataUrl } from '@/lib/files';
import type { GatewayClient } from '@/api/gateway';
import { HermesClient } from '@/api/client';
import type { Connection } from '@/api/connection';
import type { ApprovalBlock, ApprovalChoice, Block, Turn } from '@/api/types';

let uid = 0;
const nextId = (p: string) => `${p}_${Date.now().toString(36)}_${++uid}`;

export function useChatSession(
  gateway: GatewayClient | null,
  connection: Connection | null,
  sessionId: string | null,
) {
  const baseUrl = connection?.baseUrl ?? '';

  const subscribe = useCallback(
    (cb: () => void) => (sessionId ? chatStore.subscribe(sessionId, cb) : () => {}),
    [sessionId],
  );
  const getSnapshot = useCallback(() => chatStore.state(sessionId), [sessionId]);
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  // This chat is what events lacking a session_id belong to while it's open.
  useEffect(() => {
    if (!sessionId) return;
    chatStore.setFocus(sessionId);
  }, [sessionId]);

  // ---- Hydrate history from REST ----
  // Folded in additively by the store (reconcileHydration): never blanks live
  // turns on an empty/lagging fetch, never wipes an in-flight stream, but does
  // catch up a session that advanced on another surface (CLI, Telegram, cron).
  const loadHistory = useCallback(() => {
    if (!connection || !sessionId) return;
    const client = new HermesClient(connection);
    client
      .getMessages(sessionId)
      .then((msgs) => chatStore.hydrate(sessionId, turnsFromMessages(msgs, baseUrl)))
      .catch(() => {});
  }, [connection, sessionId, baseUrl]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  // ---- Live takeover ----
  // The route's session id is a HISTORY key; Hermes' gateway only addresses
  // LIVE sessions (prompting a Telegram/TUI/old session by its key fails with
  // "session not found"). session.resume rebuilds the agent around the stored
  // transcript and hands back the live sid — every prompt uses it, and the
  // store aliases its events back onto this chat. Gateways without the RPC
  // (or sessions that are already live under this id) fall through to the id
  // itself plus a best-effort attach.
  const liveRef = useRef<{ key: string; promise: Promise<string> | null }>({ key: '', promise: null });

  const ensureLive = useCallback((): Promise<string> => {
    if (!gateway || !sessionId) return Promise.resolve(sessionId ?? '');
    if (liveRef.current.key === sessionId && liveRef.current.promise) return liveRef.current.promise;
    const promise = gateway
      .resumeSession(sessionId)
      .then((r) => {
        const live = r?.session_id || sessionId;
        if (live !== sessionId) {
          chatStore.setLiveId(sessionId, live);
          // A takeover mints a fresh live session — carry the user's YOLO
          // intent over so a long run doesn't silently fall back to manual
          // approvals after a gateway restart.
          if (gateway.isYolo(sessionId)) void gateway.setYolo(live, true);
        }
        if (r?.running) chatStore.setBusy(sessionId, true);
        return live;
      })
      .catch(() => {
        // No resumable row (yet). A chat created this run already knows its
        // live sid; otherwise the route id is its own best address.
        const known = chatStore.liveIdFor(sessionId);
        if (!known) void gateway.attachSession(sessionId);
        return known ?? sessionId;
      });
    liveRef.current = { key: sessionId, promise };
    return promise;
  }, [gateway, sessionId]);

  // On (re)connect: take the session over (again) so live events resume after
  // a dropped socket — resume's fast path just reattaches the transport — and
  // catch up anything that streamed while we were offline.
  useEffect(() => {
    if (!gateway || !sessionId) return;
    let firstOpen = true;
    const off = gateway.onState((st) => {
      if (st !== 'open') return;
      liveRef.current = { key: '', promise: null }; // socket reset — re-resume
      void ensureLive();
      if (firstOpen) {
        firstOpen = false; // the mount effect already fetched once
        return;
      }
      loadHistory();
    });
    return off;
  }, [gateway, sessionId, loadHistory, ensureLive]);

  // ---- Actions ----
  const send = useCallback(
    async (text: string, attachments?: { uri: string; kind: 'image' | 'audio' }[]) => {
      if (!gateway || !sessionId || (!text.trim() && !attachments?.length)) return;
      const blocks: Block[] = [];
      if (text.trim()) blocks.push({ kind: 'text', id: nextId('txt'), text });
      for (const a of attachments ?? []) {
        blocks.push({
          kind: 'artifact',
          id: nextId('att'),
          mime: a.kind,
          uri: a.uri,
          caption: a.kind === 'audio' ? 'Voice message' : 'Image attachment',
        });
      }
      const userTurn: Turn = {
        id: nextId('user'),
        role: 'user',
        blocks,
        createdAt: Date.now(),
        complete: true,
      };
      chatStore.beginSend(sessionId, userTurn);
      try {
        const live = await ensureLive();
        if (text.startsWith('/') && !attachments?.length) {
          try {
            const r = await gateway.execSlash(text, live);
            if (r?.output || r?.warning) {
              chatStore.appendSystemTurn(sessionId, r.output ?? r.warning ?? '');
            }
          } catch {
            await gateway.submitPrompt(live, text);
          }
          return;
        }
        if (attachments?.length) {
          const audioOnly = !text.trim() && attachments.every((a) => a.kind === 'audio');
          try {
            const encoded = await Promise.all(
              attachments.map(async (a) => ({ kind: a.kind, dataUrl: await fileToDataUrl(a.uri, a.kind) })),
            );
            await gateway.submitPromptRich(live, text, encoded);
          } catch {
            if (audioOnly) {
              chatStore.appendSystemTurn(sessionId, "Couldn't deliver this voice memo. It's safe to retry.");
            } else {
              await gateway.submitPrompt(live, text || '(attachment)');
            }
          }
          return;
        }
        await gateway.submitPrompt(live, text);
      } catch (e: any) {
        // The send never reached the agent — say so instead of spinning on
        // "working…" forever (the old failure mode for taken-over sessions).
        chatStore.appendSystemTurn(
          sessionId,
          `⚠️ Couldn't deliver this message: ${e?.message ?? 'gateway error'}. It's safe to retry.`,
        );
      }
    },
    [gateway, sessionId, ensureLive],
  );

  const answerApproval = useCallback(
    async (block: ApprovalBlock, choice: ApprovalChoice) => {
      if (!gateway || !sessionId) return;
      chatStore.resolveApproval(sessionId, block.id, choice);
      const live = await ensureLive().catch(() => sessionId);
      await gateway.respondApproval(block.approvalId, choice, live).catch(() => {});
    },
    [gateway, sessionId, ensureLive],
  );

  const interrupt = useCallback(async () => {
    if (!gateway || !sessionId) return;
    const live = await ensureLive().catch(() => sessionId);
    await gateway.interrupt(live).catch(() => {});
    chatStore.finishDraft(sessionId);
  }, [gateway, sessionId, ensureLive]);

  return useMemo(
    () => ({
      turns: state.turns,
      busy: state.busy,
      pendingApproval: state.pendingApproval,
      send,
      answerApproval,
      interrupt,
    }),
    [state, send, answerApproval, interrupt],
  );
}
