// Where she sits on the upper edge of a window. Only numbers: a window with collisions, and a slab that hid what was behind it, held the
// clothes in odd shapes and cut them off (2026-12-31).
export const EDGE = 0.17; // m in front of her hips
const THIGH = 0.045; // m, from the thigh's bone down to the seat: she sinks in a little
const SLOPE = 0.18; // how much the thighs go down towards the knees

/** How high the edge is, for a character `unit` times as big as usual. */
export const seatHeight = (hipJoint, unit) => hipJoint - (EDGE * SLOPE + THIGH) * unit;
