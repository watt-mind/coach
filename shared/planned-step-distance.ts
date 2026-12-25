/** Speed assumed for ride steps that are planned by distance, in the app and in downloads. */
export const RIDE_SPEED_MPS = 30 / 3.6

/** Duration of a step planned by distance, estimated the same way when saving and drawing. */
export function secondsFromDistance(distanceMeters: number, speedMps?: number | null): number {
  if (!(distanceMeters > 0)) return 0
  return Math.round(speedMps && speedMps > 0 ? distanceMeters / speedMps : distanceMeters * 0.36)
}
