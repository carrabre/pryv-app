import { buildBrandGradientColors } from '@/utils/gradients';

describe('gradient utilities', () => {
  it('falls back to valid colors when theme colors are missing', () => {
    expect(buildBrandGradientColors(null, undefined, '')).toEqual([
      '#D3EFFC',
      '#57BCFF',
      '#96D5FF',
    ]);
  });

  it('preserves valid theme colors', () => {
    expect(buildBrandGradientColors('#111111', '#222222', '#333333')).toEqual([
      '#111111',
      '#222222',
      '#333333',
    ]);
  });
});
