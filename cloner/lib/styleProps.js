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
  "borderTopWidth",
  "borderTopStyle",
  "borderTopColor",
  "borderBottomColor",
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
