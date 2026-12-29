import type { QualityTier } from "./types";

export interface QualityBudget {
  rainParticles: number;
  snowParticles: number;
  cloudLayers: number;
  volumetric: boolean;
  lens: boolean;
  shadows: number;
  pmrem: boolean;
  pixelRatio: number;
  precipVolume: readonly [number, number, number];
}

export const QUALITY_BUDGETS: Record<QualityTier, QualityBudget> = {
  low: {
    rainParticles: 2000,
    snowParticles: 3000,
    cloudLayers: 1,
    volumetric: false,
    lens: false,
    shadows: 0,
    pmrem: false,
    pixelRatio: 1,
    precipVolume: [30, 20, 30],
  },
  medium: {
    rainParticles: 8000,
    snowParticles: 12000,
    cloudLayers: 2,
    volumetric: false,
    lens: true,
    shadows: 1024,
    pmrem: true,
    pixelRatio: 1,
    precipVolume: [40, 25, 40],
  },
  high: {
    rainParticles: 20000,
    snowParticles: 30000,
    cloudLayers: 2,
    volumetric: true,
    lens: true,
    shadows: 2048,
    pmrem: true,
    pixelRatio: 1,
    precipVolume: [60, 35, 60],
  },
};

export function particleCount(tier: QualityTier, rainMmH: number, snowWaterMmH: number): number {
  const budget = QUALITY_BUDGETS[tier];
  if (rainMmH > 0.05) {
    return Math.min(budget.rainParticles, Math.round(budget.rainParticles * Math.min(1, rainMmH / 8)));
  }
  if (snowWaterMmH > 0.05) {
    return Math.min(budget.snowParticles, Math.round(budget.snowParticles * Math.min(1, snowWaterMmH / 2)));
  }
  return 0;
}
