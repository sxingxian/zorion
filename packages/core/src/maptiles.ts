// The map is Zorion's own everywhere (packages/city). These are the two things an admin can set about it.
export interface MapSettings {
  /** Tilted to begin with. People can switch to looking straight down. */
  start3d: boolean;
  /** Light runs along the routes, and traffic moves. */
  animate: boolean;
}
export const DEFAULT_MAP_SETTINGS: MapSettings = { start3d: true, animate: true };
export function tidyMapSettings(raw: Partial<Record<keyof MapSettings, unknown>>): MapSettings {
  return { start3d: raw.start3d !== false, animate: raw.animate !== false };
}
