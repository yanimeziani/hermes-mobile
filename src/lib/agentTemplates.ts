/**
 * Agent templates — "hire an agent into a role" (PRD bet 4).
 *
 * A template = a persona (world) + curated defaults: starter skills from the
 * Hermes skills pack (docs/skills/hermes-skills-pack.md), suggested
 * connectors from the MCP catalogue (docs/connectors/mcp-catalogue.md),
 * a trust policy, and example chats that show the possibilities before the
 * user types anything. Family ships with parent monitoring & control ON.
 *
 * Pure module (no RN imports) — node --test exercises it directly.
 */

import type { Persona } from './personas.ts';

export type TemplateId = 'personal' | 'business' | 'family';

export interface TrustPolicy {
  /** Actions that move money or commit externally always ask first. */
  moneyAndOutbound: 'always-ask';
  /** Read-only tool use proceeds without prompts. */
  reads: 'allowed';
  /** Daily digest of everything the agent did, delivered as a notification. */
  activityDigest: boolean;
  /**
   * Family only: the owning parent approves connector grants and sees the
   * digest for every member; members cannot loosen policies themselves.
   */
  parentControls?: {
    guardianApprovesConnectors: true;
    guardianSeesAllActivity: true;
    membersCanLoosenPolicy: false;
  };
}

export interface ExampleChat {
  title: string;
  prompt: string;
  /** One line of what the user will see happen — sets honest expectations. */
  shows: string;
}

export interface AgentTemplate {
  id: TemplateId;
  persona: Persona;
  label: string;
  tagline: string;
  /** Skill names from the Hermes skills pack, enabled at provision time. */
  starterSkills: string[];
  /** Connector catalogue ids suggested (never auto-connected) at setup. */
  suggestedConnectors: string[];
  trust: TrustPolicy;
  exampleChats: ExampleChat[];
}

const BASE_TRUST: TrustPolicy = {
  moneyAndOutbound: 'always-ask',
  reads: 'allowed',
  activityDigest: true,
};

export const AGENT_TEMPLATES: readonly AgentTemplate[] = [
  {
    id: 'personal',
    persona: 'personal',
    label: 'Personal assistant',
    tagline: 'Your day, in order — inbox, calendar, errands, research.',
    starterSkills: ['Morning Brief', 'Email Triage', 'Document Summarizer', 'Artifact Builder'],
    suggestedConnectors: ['gmail', 'google-calendar', 'google-drive'],
    trust: { ...BASE_TRUST },
    exampleChats: [
      {
        title: 'Morning brief',
        prompt: 'Build my morning brief: calendar, anything urgent in my inbox, and the weather.',
        shows: 'A readable one-pager, delivered as an artifact you can keep.',
      },
      {
        title: 'Inbox triage',
        prompt: 'Go through my unread email and tell me the three that actually need me today.',
        shows: 'The agent reads, ranks, and drafts replies — sending always asks you first.',
      },
    ],
  },
  {
    id: 'business',
    persona: 'business',
    label: 'Business assistant',
    tagline: 'Front desk, follow-ups and paperwork for your shop.',
    starterSkills: [
      'Morning Brief',
      'Email Triage',
      'Calendar Operator',
      'Client Follow-up',
      'Weekly Operations Review',
    ],
    suggestedConnectors: ['gmail', 'google-calendar', 'stripe'],
    trust: { ...BASE_TRUST },
    exampleChats: [
      {
        title: 'Customer follow-ups',
        prompt: 'Find the customers who asked about availability this week and draft follow-up replies.',
        shows: 'Drafts queue up for your approval — nothing is sent without you.',
      },
      {
        title: 'Week in review',
        prompt: 'Summarize this week: appointments handled, emails answered, and anything still open.',
        shows: 'A Friday-style operations review with the numbers that matter.',
      },
    ],
  },
  {
    id: 'family',
    persona: 'family',
    label: 'Family assistant',
    tagline: 'One brain for the household — with a parent at the controls.',
    starterSkills: ['Morning Brief', 'Calendar Operator', 'Document Summarizer'],
    suggestedConnectors: ['google-calendar', 'gmail'],
    trust: {
      ...BASE_TRUST,
      parentControls: {
        guardianApprovesConnectors: true,
        guardianSeesAllActivity: true,
        membersCanLoosenPolicy: false,
      },
    },
    exampleChats: [
      {
        title: 'Family week',
        prompt: 'Lay out the family week: school events, appointments, and who needs to be where.',
        shows: 'A shared schedule everyone can read at a glance.',
      },
      {
        title: 'School mail digest',
        prompt: 'Summarize the school emails from this week and list anything that needs a signature or payment.',
        shows: 'Payments and sign-offs are flagged to the parent — never auto-handled.',
      },
    ],
  },
] as const;

export function isTemplateId(value: unknown): value is TemplateId {
  return value === 'personal' || value === 'business' || value === 'family';
}

export function templateById(id: TemplateId): AgentTemplate {
  const t = AGENT_TEMPLATES.find((x) => x.id === id);
  if (!t) throw new Error(`unknown template: ${id}`);
  return t;
}

export function templateForPersona(persona: Persona): AgentTemplate | undefined {
  return AGENT_TEMPLATES.find((t) => t.persona === persona);
}

/**
 * The starter prompts to offer in a fresh chat's empty state. Maps the
 * connection's persona to its template's example chats; personas without a
 * dedicated template (friends, R&D) fall back to the personal assistant so a
 * brand-new chat is never a blank, intimidating box.
 */
export function suggestedPromptsForPersona(persona: Persona): ExampleChat[] {
  return (templateForPersona(persona) ?? templateById('personal')).exampleChats;
}

/**
 * Env contract for provisioning (control plane → agent machine): the template
 * travels as IRIELLE_TEMPLATE next to IRIELLE_PERSONA; skills/policy are
 * applied agent-side by the overlay shim reading these.
 */
export function templateProvisionEnv(id: TemplateId): Record<string, string> {
  const t = templateById(id);
  return {
    IRIELLE_PERSONA: t.persona,
    IRIELLE_TEMPLATE: t.id,
    IRIELLE_STARTER_SKILLS: t.starterSkills.join(','),
    IRIELLE_PARENT_CONTROLS: t.trust.parentControls ? '1' : '0',
  };
}
