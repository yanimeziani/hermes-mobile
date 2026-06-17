/**
 * approvalCopy — turn a bare gateway approval payload into the three things a
 * person actually needs to decide: what the agent wants to do, why, and what
 * happens if they say yes. Hermes' approval.request only reliably carries a
 * tool name, an optional command, and an optional reason — so this fills the
 * gaps with honest, capability-shaped copy rather than leaving the card blank.
 *
 * Pure module (no RN imports) so node --test exercises it directly.
 */

import type { ApprovalBlock } from '../api/types.ts';

export interface ApprovalCopy {
  /** "Send an email", "Run a command" — the plain action headline. */
  what: string;
  /** Why the agent is asking now. Uses the gateway reason when present. */
  why?: string;
  /** Honest one-liner about the consequence of approving. */
  ifYes: string;
  /** The raw command/target, shown verbatim in a code well when present. */
  detail?: string;
  /** True for actions that leave the device (send/pay/post) — the card warns. */
  outbound: boolean;
}

interface Profile {
  what: string;
  ifYes: string;
  outbound: boolean;
}

/** Map a tool name to a human action + consequence. Ordered most-specific first. */
function profileFor(toolName: string): Profile {
  const n = (toolName || '').toLowerCase();

  if (n.includes('refund')) return { what: 'Issue a refund', ifYes: 'Money is returned to the customer.', outbound: true };
  if (n.includes('payment') || n.includes('charge') || n.includes('invoice') || n.includes('stripe'))
    return { what: 'Move money', ifYes: 'A real charge or payout is made — this spends money.', outbound: true };
  if (n.includes('send_email') || n.includes('send_mail') || (n.includes('mail') && n.includes('send')))
    return { what: 'Send an email', ifYes: 'The email leaves your account and reaches the recipient.', outbound: true };
  if (n.includes('reply') || n.includes('send_message') || n === 'send' || n.includes('post') || n.includes('tweet'))
    return { what: 'Send a message', ifYes: 'The message is sent and the other person will see it.', outbound: true };
  if (n.includes('calendar') || n.includes('event') || n.includes('book') || n.includes('schedule'))
    return { what: 'Change your calendar', ifYes: 'The event is created or changed, and invitees may be notified.', outbound: true };
  if (n.includes('delete') || n.includes('remove') || /\brm\b/.test(n))
    return { what: 'Delete something', ifYes: 'The item is removed — this may be hard to undo.', outbound: false };
  if (n.includes('write_file') || n === 'write' || n === 'patch' || n.includes('edit') || n.includes('create_file'))
    return { what: 'Save a change to a file', ifYes: 'The file is written with the agent’s changes.', outbound: false };
  if (n.includes('terminal') || n === 'process' || n.includes('shell') || n.includes('bash') || n.includes('execute_code') || n.includes('command'))
    return { what: 'Run a command', ifYes: 'The command runs on your machine.', outbound: false };
  if (n.includes('deploy') || n.includes('publish') || n.includes('release'))
    return { what: 'Publish a change', ifYes: 'The change goes live where others can see it.', outbound: true };
  if (n.includes('grant') || n.includes('connect') || n.includes('oauth') || n.includes('auth'))
    return { what: 'Connect an account', ifYes: 'The agent gets ongoing access to that account.', outbound: true };

  // Unknown tool: humanize the name, stay honest about not knowing the blast radius.
  const phrase = (toolName || 'an action').replace(/[._-]+/g, ' ').trim();
  return { what: `Run ${phrase}`, ifYes: 'The agent goes ahead with this action.', outbound: false };
}

export function approvalCopy(block: Pick<ApprovalBlock, 'toolName' | 'command' | 'reason'>): ApprovalCopy {
  const profile = profileFor(block.toolName);
  const detail = block.command?.trim() || undefined;
  return {
    what: profile.what,
    why: block.reason?.trim() || undefined,
    ifYes: profile.ifYes,
    detail,
    outbound: profile.outbound,
  };
}
