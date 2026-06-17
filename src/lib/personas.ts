/**
 * Personas — the hats an agent wears. One person runs several agents through
 * Hermes (home box for the family, VPS for the shop, a sandbox for R&D…);
 * the persona is how the app keeps those worlds visually and mentally apart.
 *
 * Pure module (no RN imports) so node --test can exercise it directly.
 */

export type Persona = 'personal' | 'family' | 'business' | 'friends' | 'rnd';

export const PERSONA_ORDER: Persona[] = ['personal', 'family', 'business', 'friends', 'rnd'];

export interface PersonaMeta {
  label: string;
  /** SF Symbol name — render through SymbolView with the `fallback` glyph. */
  icon: string;
  fallbackGlyph: string;
  /** Accent used for the agent's LED/chip so each world is recognisable at a glance. */
  tint: string;
}

export const PERSONAS: Record<Persona, PersonaMeta> = {
  personal: { label: 'Personal', icon: 'person.fill', fallbackGlyph: '●', tint: '#1D7C78' },
  family: { label: 'Family', icon: 'house.fill', fallbackGlyph: '⌂', tint: '#C2913C' },
  business: { label: 'Business', icon: 'briefcase.fill', fallbackGlyph: '◆', tint: '#3C6FC2' },
  friends: { label: 'Friends', icon: 'person.2.fill', fallbackGlyph: '◉', tint: '#8E5FBE' },
  rnd: { label: 'R&D', icon: 'testtube.2', fallbackGlyph: '⚗', tint: '#B0653C' },
};

export function isPersona(value: unknown): value is Persona {
  return typeof value === 'string' && (PERSONA_ORDER as string[]).includes(value);
}

/** Connections saved before personas existed (or with junk data) read as 'personal'. */
export function personaOf(c: { persona?: string | null }): Persona {
  return isPersona(c.persona) ? c.persona : 'personal';
}
