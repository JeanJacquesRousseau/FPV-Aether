/** Node-importable link model for QA. Thresholds are the published Aether values. */
export {
  DJI_FPV_RANGE_M,
  LINK_LOSS_QUALITY,
  LINK_RESTORE_QUALITY,
  LINK_WEAK_QUALITY,
  RC_BAR_THRESHOLDS,
  VIDEO_BAR_THRESHOLDS,
  LinkQualityTracker,
  barsFromDistance,
  barsFromMargin,
  barsFromQuality,
  linkMargin,
  BarHysteresis,
  losQuality,
  pathLossDb,
  countObstructions,
  antennaAtHome,
} from "../sim/linkQuality";
export { FAILSAFE_LOSS_S } from "../sim/failsafeConstants";
