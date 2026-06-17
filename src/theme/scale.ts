import type { space as baseSpace, type as baseType } from './tokens';

export type UiScale = 'compact' | 'standard' | 'large';

type TypeScale = typeof baseType;
type SpaceScale = typeof baseSpace;

const scaleFactors: Record<UiScale, number> = {
  compact: 0.92,
  standard: 1,
  large: 1.12,
};

export const uiScaleOptions: { value: UiScale; label: string; description: string }[] = [
  { value: 'compact', label: 'Compact', description: 'More rows on screen' },
  { value: 'standard', label: 'Standard', description: 'Balanced default' },
  { value: 'large', label: 'Large', description: 'Bigger touch and text' },
];

export function normalizeUiScale(value?: string | null): UiScale {
  return value === 'compact' || value === 'large' ? value : 'standard';
}

export function createScaledThemeValues(type: TypeScale, space: SpaceScale, scale: UiScale) {
  const factor = scaleFactors[scale];

  return {
    type: mapNumericTokens(type, factor),
    space: mapNumericTokens(space, factor),
  };
}

function mapNumericTokens<T extends Record<string, number>>(tokens: T, factor: number): T {
  return Object.fromEntries(
    Object.entries(tokens).map(([key, value]) => [key, Math.max(1, Math.round(value * factor))]),
  ) as T;
}
