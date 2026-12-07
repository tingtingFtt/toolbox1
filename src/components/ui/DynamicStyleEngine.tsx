import React, { useMemo } from "react";
import {
  componentStylesCss,
  type ComponentStyles,
} from "../../utils/appearanceStyles";
export function DynamicStyleEngine({
  overrides,
}: {
  overrides?: ComponentStyles;
}) {
  const css = useMemo(() => componentStylesCss(overrides), [overrides]);
  return css ? <style id="local-overrides">{css}</style> : null;
}
