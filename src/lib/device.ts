/**
 * A phone: a coarse (touch) pointer and a short screen side under 768 px.
 * Kassette has no phone layout, so try-it mode shows a "bigger screen" card
 * there instead. Tablets get the normal try mode.
 */
export function isPhone(): boolean {
  return window.matchMedia('(pointer: coarse)').matches
    && Math.min(window.innerWidth, window.innerHeight) < 768
}
