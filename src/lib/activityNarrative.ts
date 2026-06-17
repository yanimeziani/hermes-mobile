/**
 * activityNarrative — turn a run of raw tool calls into one human sentence.
 *
 * The PRD's keystone for the chat surface: a non-technical person should read
 * "Searched your mail · found 3 invoices · drafted replies", not a wall of
 * tool JSON. This module is the pure brain behind that. MessageTurn groups a
 * turn's consecutive tool blocks and renders the narrative above the fold;
 * the existing per-tool detail becomes the expanded state.
 *
 * Pure module (no RN imports) so node --test exercises it directly.
 */

import type { Block, ToolBlock } from '../api/types.ts';

export interface ActivityNarrative {
  /** One human sentence, segments joined by " · ". Never raw JSON. */
  text: string;
  /** How many tool calls this narrative folds (drives the "show detail" count). */
  count: number;
  /** True while any folded tool is still running — the sentence reads present-tense. */
  active: boolean;
  /** True if any folded tool errored — the caller can tint the summary. */
  hasError: boolean;
}

/** Human verb for a tool, present vs. past tense. Falls back to the tool's own
 *  name (de-snaked) so an unknown tool still reads as a plain phrase. */
function verbFor(name: string, active: boolean): string {
  const n = name.toLowerCase();
  const pick = (present: string, past: string) => (active ? present : past);

  if (n.includes('web_search') || n === 'x_search' || n.includes('search_web'))
    return pick('Searching the web', 'Searched the web');
  if (n.includes('mail') || n.includes('email') || n.includes('gmail') || n.includes('inbox'))
    return pick('Going through your mail', 'Searched your mail');
  if (n.includes('calendar') || n.includes('event')) return pick('Checking your calendar', 'Checked your calendar');
  if (n.startsWith('browser_') || n.includes('navigate')) return pick('Browsing the web', 'Browsed the web');
  if (n.includes('search_files') || n === 'glob' || n === 'grep') return pick('Searching your files', 'Searched your files');
  if (n.includes('read_file') || n === 'read' || n.includes('extract') || n.includes('read_file_content'))
    return pick('Reading', 'Read documents');
  if (n.includes('write_file') || n === 'write' || n === 'patch' || n.includes('edit') || n.includes('create_file'))
    return pick('Writing changes', 'Made changes');
  if (n.includes('image') && n.includes('gen')) return pick('Creating an image', 'Created an image');
  if (n.includes('video') && n.includes('gen')) return pick('Creating a video', 'Created a video');
  if (n.includes('speech') || n.includes('tts') || n.includes('text_to_speech')) return pick('Recording audio', 'Recorded audio');
  if (n.includes('draft') || n.includes('compose')) return pick('Drafting a reply', 'Drafted a reply');
  if (n.includes('send_message') || n.includes('send_') || n === 'send') return pick('Sending', 'Sent a message');
  if (n.includes('terminal') || n === 'process' || n.includes('shell') || n.includes('bash') || n.includes('execute_code'))
    return pick('Running a command', 'Ran a command');
  if (n.includes('stripe') || n.includes('invoice') || n.includes('payment') || n.includes('refund'))
    return pick('Working on billing', 'Handled billing');
  if (n.includes('memory')) return pick('Remembering', 'Saved to memory');
  if (n.includes('todo') || n.includes('task') || n.includes('kanban')) return pick('Updating the plan', 'Updated the plan');
  if (n.includes('delegate')) return pick('Delegating', 'Delegated work');
  if (n.includes('notion') || n.includes('drive') || n.includes('doc')) return pick('Working in your documents', 'Worked in your documents');

  // Unknown tool: humanize the raw name (read_my_thing -> "Read my thing").
  const words = name.replace(/[._-]+/g, ' ').trim();
  const phrase = words || 'a tool';
  return active ? `Using ${phrase}` : `Used ${phrase}`;
}

/** Count-aware noun for a search-style result, when the tool result names a
 *  number of hits ("found 3 results"). Best-effort, never throws. */
function resultDetail(block: ToolBlock): string | null {
  const text = (block.result ?? '').trim();
  if (!text) return null;
  // "Found 3 results", "3 matches", "Returned 5 items".
  const m = text.match(/\b(\d{1,4})\s+(results?|matches?|items?|files?|messages?|emails?|invoices?|events?|rows?)\b/i);
  if (m) return `found ${m[1]} ${m[2].toLowerCase()}`;
  return null;
}

/**
 * Collapse a run of tool blocks into a single narrative. De-duplicates
 * consecutive identical verbs ("Read documents · Read documents" → one), folds
 * in a count detail when a search reports hits, and reads present-tense while
 * anything is still running.
 */
export function narrateToolBlocks(blocks: ToolBlock[]): ActivityNarrative | null {
  if (!blocks.length) return null;

  const active = blocks.some((b) => b.status === 'running');
  const hasError = blocks.some((b) => b.status === 'error');

  const segments: string[] = [];
  let lastVerb = '';
  for (const b of blocks) {
    const verb = verbFor(b.name, b.status === 'running');
    const detail = resultDetail(b);
    if (verb === lastVerb && !detail) continue; // collapse repeats with nothing new to say
    lastVerb = verb;
    segments.push(detail ? `${verb} · ${detail}` : verb);
  }

  // Cap so a 40-tool run doesn't become an unreadable ribbon.
  const MAX_SEGMENTS = 4;
  let shown = segments;
  if (segments.length > MAX_SEGMENTS) {
    const extra = blocks.length - 0; // total tools, not segments, reads truer
    shown = segments.slice(0, MAX_SEGMENTS - 1);
    shown.push(`and ${extra - (MAX_SEGMENTS - 1)} more steps`);
  }

  return {
    text: shown.join(' · '),
    count: blocks.length,
    active,
    hasError,
  };
}

/**
 * A renderable group: either a single non-tool block (text/thinking/approval/
 * artifact, rendered as-is) or a run of consecutive tool blocks that fold into
 * one narrative line with the per-tool detail tucked behind a toggle.
 *
 * Splitting on tool runs (rather than narrating the whole turn) keeps the
 * conversational order intact: text the agent said before a search stays above
 * it, an approval card stays exactly where it was asked.
 */
export type TurnGroup =
  | { kind: 'block'; block: Block }
  | { kind: 'activity'; tools: ToolBlock[]; narrative: ActivityNarrative };

export function groupTurnBlocks(blocks: Block[]): TurnGroup[] {
  const groups: TurnGroup[] = [];
  let run: ToolBlock[] = [];

  const flush = () => {
    if (!run.length) return;
    // A lone tool call isn't worth a narrative wrapper — render it plainly so a
    // single command keeps its familiar card.
    if (run.length === 1) {
      groups.push({ kind: 'block', block: run[0] });
    } else {
      const narrative = narrateToolBlocks(run);
      if (narrative) groups.push({ kind: 'activity', tools: run, narrative });
      else for (const t of run) groups.push({ kind: 'block', block: t });
    }
    run = [];
  };

  for (const block of blocks) {
    if (block.kind === 'tool') {
      run.push(block);
      continue;
    }
    flush();
    groups.push({ kind: 'block', block });
  }
  flush();
  return groups;
}
