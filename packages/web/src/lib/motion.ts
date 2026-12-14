/** Motion the visitor asked their system to reduce: things then move at once instead of gliding. */
export const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
export const glide = (): ScrollBehavior => (reducedMotion() ? "auto" : "smooth");
