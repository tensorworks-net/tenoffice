// Arcs of ellipses as Bézier curves.
type Curve = readonly [x1: number, y1: number, x2: number, y2: number, x: number, y: number];

// The arc that starts at a point of an ellipse with these radii and goes on for `sweep` degrees, clockwise if positive.
// `start` is the angle the point is seen at from the middle, not the ellipse's parameter; the same goes for the end.
export function arc(x: number, y: number, radiusX: number, radiusY: number, start: number, sweep: number): Curve[] {
  const radians = Math.PI / 180;
  const parameter = (angle: number): number => {
    if (!radiusX || !radiusY) return angle; // flat: there is nothing to see an angle in
    const t = Math.atan2(radiusX * Math.sin(angle), radiusY * Math.cos(angle));
    return t + 2 * Math.PI * Math.round((angle - t) / (2 * Math.PI)); // the same turn, not only the same place
  };
  const from = parameter(start * radians);
  return ellipticalArc(x - radiusX * Math.cos(from), y - radiusY * Math.sin(from), radiusX, radiusY, from, parameter((start + sweep) * radians) - from);
}

// About a center, with the ellipse's own parameter in radians.
export function ellipticalArc(centerX: number, centerY: number, radiusX: number, radiusY: number, from: number, sweep: number): Curve[] {
  const count = Math.min(64, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9));
  const step = sweep / count, reach = (4 / 3) * Math.tan(step / 4);
  return Array.from({ length: count }, (_, i) => {
    const a = from + i * step, b = a + step;
    const cosA = Math.cos(a), sinA = Math.sin(a), cosB = Math.cos(b), sinB = Math.sin(b);
    return [
      centerX + radiusX * (cosA - reach * sinA), centerY + radiusY * (sinA + reach * cosA),
      centerX + radiusX * (cosB + reach * sinB), centerY + radiusY * (sinB - reach * cosB),
      centerX + radiusX * cosB, centerY + radiusY * sinB,
    ];
  });
}
