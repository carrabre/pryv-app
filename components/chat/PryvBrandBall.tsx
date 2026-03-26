import React from 'react';
import type { StyleProp, ViewStyle } from 'react-native';

import { PryvLogo } from '@/components/PryvLogo';

interface PryvBrandBallProps {
  size?: number;
  style?: StyleProp<ViewStyle>;
  glow?: boolean;
}

export function PryvBrandBall({
  size = 84,
  style,
  glow = true,
}: PryvBrandBallProps) {
  return <PryvLogo size={size} style={style} glow={glow} />;
}
