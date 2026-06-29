// Curated set of computed-style properties captured per element.
// Chosen for the pixel-faithful bar: anything that visibly affects layout, color,
// typography, spacing, borders, or shadows. Kept to a fixed list so captures of the
// original and the clone are directly comparable property-by-property.
export const STYLE_PROPS = [
  // box / layout
  "display",
  "position",
  "boxSizing",
  "width",
  "height",
  "marginTop",
  "marginRight",
  "marginBottom",
  "marginLeft",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  // fl/grid
  "flexDirection",
  "flexWrap",
  "alignItems",
  "justifyContent",
  "gap",
  "gridTemplateColumns",
  // color / background
  "color",
  "backgroundColor",
  "opacity",
  // border / radius / shadow
  // capture WIDTH + STYLE on every side, not just colors: a positional rule like
  // `tbody tr:last-child td { border-bottom: none }` removes width/style while the
  // computed color is unchanged — invisible unless width/style are captured.
  "borderTopWidth",
  "borderTopStyle",
  "borderTopColor",
  "borderBottomWidth",
  "borderBottomStyle",
  "borderBottomColor",
  "borderLeftWidth",
  "borderLeftStyle",
  "borderRightWidth",
  "borderRightStyle",
  "borderRadius",
  "boxShadow",
  // typography
  "fontFamily",
  "fontSize",
  "fontWeight",
  "lineHeight",
  "letterSpacing",
  "textAlign",
  "textTransform",
  "textDecorationLine",
];
