/** DJI FPV User Manual p.18: Failsafe RTH after the RC signal is lost for more than 3.5 seconds. */
export const FAILSAFE_LOSS_S = 3.5;

/**
 * Straight Line RTH climbs to the configured RTH altitude when farther than 50 m (UM p.19).
 * The UM tells the pilot to set RTH altitude in Settings > Safety (p.36) and does not print
 * the factory default on the pages checked. 50 m is the Aether default for this slice.
 */
export const RTH_ALTITUDE_M = 50;
