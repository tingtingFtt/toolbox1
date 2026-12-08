import { DESIGN_ID_ALIASES } from "./appearanceTargets";
export type ComponentStyles = Record<string, Record<string, string | number>>;
export function cloneStyles(styles: ComponentStyles = {}): ComponentStyles {
  const result: ComponentStyles = {};
  for (const [id, values] of Object.entries(styles)) {
    const target = DESIGN_ID_ALIASES[id] || id;
    if (target !== id && Object.prototype.hasOwnProperty.call(styles, target))
      continue;
    result[target] = { ...values };
  }
  return result;
}
export const cssProperty = (key: string) =>
  key.startsWith("--")
    ? key
    : key.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
const unitless = new Set([
  "opacity",
  "z-index",
  "font-weight",
  "line-height",
  "flex-grow",
  "flex-shrink",
  "order",
]);
/** Split declarations only outside strings, comments and function arguments. No selector/rule injection. */
export function parseDeclarations(raw: string): [string, string][] {
  const result: string[] = [];
  let part = "",
    quote = "",
    depth = 0,
    comment = false;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i],
      next = raw[i + 1];
    if (comment) {
      if (c === "*" && next === "/") {
        comment = false;
        i++;
      }
      continue;
    }
    if (quote) {
      part += c;
      if (c === "\\") {
        part += next || "";
        i++;
      } else if (c === quote) quote = "";
      continue;
    }
    if (c === "/" && next === "*") {
      comment = true;
      i++;
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    if (c === "{" || c === "}" || c === "<" || c === ">")
      throw Error("这里只能填写 CSS 属性，不能包含选择器或样式规则");
    if (c === "(") depth++;
    if (c === ")") depth--;
    if (depth < 0) throw Error("括号不匹配");
    if (c === ";" && !depth) {
      if (part.trim()) result.push(part.trim());
      part = "";
    } else part += c;
  }
  if (quote || depth || comment) throw Error("引号、括号或注释未闭合");
  if (part.trim()) result.push(part.trim());
  return result.map((line, index) => {
    const colon = line.indexOf(":");
    if (colon < 1) throw Error(`第 ${index + 1} 项缺少属性名或冒号`);
    const key = line.slice(0, colon).trim(),
      value = line
        .slice(colon + 1)
        .trim()
        .replace(/\s*!important\s*$/i, "");
    if (!/^(--[\w-]+|[a-zA-Z-]+)$/.test(key) || !value)
      throw Error(`第 ${index + 1} 项无效`);
    if (
      typeof CSS !== "undefined" &&
      !key.startsWith("--") &&
      !CSS.supports(key, value)
    )
      throw Error(`无效属性或值：${key}`);
    return [key, value];
  });
}
export function styleDeclarations(
  style: Record<string, string | number>,
): [string, string][] {
  const entries: [string, string][] = [];
  for (const [key, value] of Object.entries(style)) {
    if (value === "" || value === undefined || value === null) continue;
    if (key === "customCss") {
      entries.push(...parseDeclarations(String(value)));
      continue;
    }
    const property = cssProperty(key),
      text =
        typeof value === "number" &&
        !unitless.has(property) &&
        !property.startsWith("--")
          ? `${value}px`
          : String(value);
    const parsed = parseDeclarations(`${property}: ${text}`);
    if (parsed.length !== 1) throw Error(`属性 ${property} 包含多条声明`);
    entries.push(parsed[0]);
  }
  return entries;
}
export function componentStylesCss(
  overrides: ComponentStyles = {},
  root = ":is(#root,[data-appearance-portal])",
) {
  return Object.entries(cloneStyles(overrides))
    .map(([id, style]) => {
      const escaped =
        typeof CSS !== "undefined"
          ? CSS.escape(id)
          : id.replace(/["\\\n\r]/g, "");
      try {
        const declarations = styleDeclarations(style)
          .map(
            ([key, value]) =>
              `${key}:${value} !important;${key === "backdrop-filter" ? `-webkit-backdrop-filter:${value} !important;` : ""}`,
          )
          .join("");
        // Root is included explicitly; editor controls live outside this editable subtree.
        return `${root}${root}[data-design-id="${escaped}"],${root}${root} [data-design-id="${escaped}"]{${declarations}}`;
      } catch {
        return "";
      } // Imported invalid overrides never produce a partly escaped rule.
    })
    .join("\n");
}
export function validateComponentStyles(value: unknown): ComponentStyles {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("部件样式格式不正确");
  const result: ComponentStyles = {};
  for (const [id, style] of Object.entries(value)) {
    if (!id || !style || typeof style !== "object" || Array.isArray(style))
      throw Error("部件样式格式不正确");
    if (
      Object.values(style).some((v) => !["string", "number"].includes(typeof v))
    )
      throw Error("样式值必须是文字或数字");
    styleDeclarations(style);
    result[id] = { ...style };
  }
  return result;
}
