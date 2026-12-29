import { RHO0, type Environment } from "../physics/ref/environment";
import { NEUTRAL_ENVIRONMENT } from "./neutral";

/** Calm ISA sea-level default: zero wind, densityRatio 1, precipitation multipliers 1. */
export const CALM_ENVIRONMENT: Environment = NEUTRAL_ENVIRONMENT;

export const CALM_AIR_DENSITY = RHO0;
