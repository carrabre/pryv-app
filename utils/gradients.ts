import type { ColorValue } from 'react-native';

export const BRAND_GRADIENT_LOCATIONS = [0, 0.5, 1] as const;

const FALLBACK_BRAND_GRADIENT_COLORS = [
  '#D3EFFC',
  '#57BCFF',
  '#96D5FF',
] as const;

const resolveColor = (value: unknown, fallback: ColorValue): ColorValue =>
  typeof value === 'string' && value.trim().length > 0 ? value : fallback;

export const buildBrandGradientColors = (
  start: unknown,
  mid: unknown,
  end: unknown
): readonly [ColorValue, ColorValue, ColorValue] => [
  resolveColor(start, FALLBACK_BRAND_GRADIENT_COLORS[0]),
  resolveColor(mid, FALLBACK_BRAND_GRADIENT_COLORS[1]),
  resolveColor(end, FALLBACK_BRAND_GRADIENT_COLORS[2]),
];
