/** The only kinds a profile photo may be (D17). Never SVG. */
export const PHOTO_KINDS = ["image/png", "image/jpeg", "image/webp"] as const;
export type PhotoKind = (typeof PHOTO_KINDS)[number];
