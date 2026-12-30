/** DJI FPV User Manual p.18: Failsafe RTH after the RC signal is lost for more than 3.5 seconds. */
export const FAILSAFE_LOSS_S = 3.5;

/**
 * Straight Line RTH climbs to the configured RTH altitude when farther than 50 m (UM p.19).
 * The UM tells the pilot to set RTH altitude in Settings > Safety (p.36) and does not print
 * the factory default on the pages checked. Aether defaults to 30 m, settable from 20 to 120 m.
 */
export const RTH_ALTITUDE_M = 30;
export const RTH_ALTITUDE_MIN_M = 20;
export const RTH_ALTITUDE_MAX_M = 120;
export const RTH_RETRACE_M = 50;
export const RTH_CLOSE_M = 5;
export const RTH_MID_M = 50;
export const RTH_MID_SPEED_MPS = 3;
export const RTH_CRUISE_SPEED_MPS = 13.5;
