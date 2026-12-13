/** SVG と PNG で共有するステッカーの形。座標は 90 × 48、中心 (54, 24)。 */
export const STICKER = {
  width: 90,
  height: 48,
  centerX: 54,
  centerY: 24,
  baseline: 31,
  topOffset: 25,
  face: "M32 8 H76 Q88 8 88 20 V28 Q88 40 76 40 H27 Q20 40 20 33 V20 Q20 8 32 8 Z",
  rays: "M10 11 Q11 10 12 11 L16 16 Q17 18 14 19 L9 14 Q8 12 10 11 Z M6 22 Q6 20 8 20 L14 22 Q16 25 13 26 L7 24 Z",
  stars: "M10 4 Q11 13 19 15 Q11 16 10 26 Q9 16 1 15 Q9 13 10 4 Z M14 26 Q15 31 20 32 Q15 33 14 39 Q13 33 8 32 Q13 31 14 26 Z M26 -4 Q27 2 32 3 Q27 4 26 10 Q25 4 20 3 Q25 2 26 -4 Z",
  angle: -9,
} as const;
