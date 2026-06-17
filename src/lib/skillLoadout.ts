/**
 * Dynamic skill/token loadout — pure scoring + budgeting logic behind the
 * per-chat loadout sheet. Given what the conversation is about, rank the
 * gateway's skills by relevance so the right ones are one toggle away; given
 * the session's token counts and the model's context window, grade how much
 * headroom is left.
 *
 * Pure module (no RN imports) so node --test can exercise it directly.
 */

export interface SkillLite {
  name: string;
  description?: string;
  tags?: string[];
  enabled?: boolean;
}

const WORD = /[a-z0-9]{3,}/g;

function tokens(text: string): Set<string> {
  return new Set((text.toLowerCase().match(WORD) ?? []).values());
}

/**
 * Rank skills by relevance to the chat text. Name-token hits weigh most, then
 * tags, then description words. Score ties (incl. all-zero) keep catalog order
 * so the sheet is stable and always has content.
 */
export function suggestSkills(chatText: string, skills: SkillLite[], limit = 5): SkillLite[] {
  const chat = tokens(chatText);

  const scored = skills.map((skill, index) => {
    let score = 0;
    for (const t of tokens(skill.name.replace(/[-_]/g, ' '))) if (chat.has(t)) score += 3;
    for (const tag of skill.tags ?? []) for (const t of tokens(tag)) if (chat.has(t)) score += 2;
    for (const t of tokens(skill.description ?? '')) if (chat.has(t)) score += 1;
    return { skill, score, index };
  });

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.slice(0, limit).map((s) => s.skill);
}

export type ContextPressure = 'ok' | 'warn' | 'critical';

export interface ContextUsage {
  /** input + output tokens consumed by the session so far. */
  used: number;
  /** used / contextLength, or null when the model's window is unknown. */
  ratio: number | null;
  level: ContextPressure;
}

export function contextUsage(
  inputTokens: number,
  outputTokens: number,
  contextLength?: number | null,
): ContextUsage {
  const used = Math.max(0, inputTokens) + Math.max(0, outputTokens);
  if (!contextLength || contextLength <= 0) return { used, ratio: null, level: 'ok' };
  const ratio = used / contextLength;
  return { used, ratio, level: ratio >= 0.9 ? 'critical' : ratio >= 0.7 ? 'warn' : 'ok' };
}
