import type { CustomThemePalette } from "./themeCustomizer";
/** Single contract for the workbench, application and preview. Utility/background classes are not roles. */
export const APPEARANCE_PARTS = {
  header: { label: "顶栏", selector: '[data-design-id="app-header"]' },
  sidebar: { label: "侧栏", selector: '[data-design-id="app-sidebar"]' },
  card: {
    label: "外层卡片",
    selector:
      '[data-ui-card="true"]:not(:where([data-nested="true"],.modal-panel,.dropdown-panel,.file-detail-modal)),.card-item,.flat-card,.option-block',
  },
  inner: {
    label: "内层卡片",
    selector: '[data-ui-card="true"][data-nested="true"],.sub-block-card',
  },
  modal: {
    label: "弹窗与浮层",
    selector:
      '[data-ui-surface="modal"],[data-ui-surface="popover"],.modal-panel,.dropdown-panel,.file-detail-modal',
  },
  input: {
    label: "输入框",
    selector:
      'input:not(:where([type="checkbox"],[type="radio"],[type="range"],[type="color"],[type="file"],[type="hidden"])),select,textarea,[data-ui-control="select"]',
  },
  badge: {
    label: "标签与徽章",
    selector: "[data-ui-badge],.badge,.tag,.status-badge",
  },
} as const;
export const BUTTON_KINDS = [
  "primary",
  "secondary",
  "ghost",
  "outline",
  "danger",
] as const;
export type AppearanceButtonKind = (typeof BUTTON_KINDS)[number];
const aliases: Record<AppearanceButtonKind, string[]> = {
  primary: [
    ".btn-primary",
    ".btn-primary-cta",
    ".base-button-primary",
    '[data-primary="true"]',
    ".primary-action-btn",
    ".home-gacha-btn",
  ],
  secondary: [".btn-secondary", ".base-button-secondary"],
  ghost: [".base-button-ghost"],
  outline: [".base-button-outline"],
  danger: [".btn-danger", ".btn-danger-action", ".base-button-danger"],
};
export function buttonSelector(kind: AppearanceButtonKind) {
  // A declared variant takes priority over compatibility aliases or a native-button annotation.
  return [
    `button[data-variant="${kind}"]`,
    `button[data-ui-action="${kind}"]:not(:where([data-variant]))`,
    ...aliases[kind].map(
      (alias) => `button${alias}:not(:where([data-variant],[data-ui-action]))`,
    ),
  ].join(",");
}
// Selector lists contain :where() arguments; do not split them at nested commas.
export function scopeTargets(selector: string, suffix = "") {
  return `:is(#root,[data-appearance-portal]) :is(${selector})${suffix},:is(#root,[data-appearance-portal]):is(${selector})${suffix}`;
}
type EditableThemeField = Exclude<
  keyof CustomThemePalette,
  "id" | "name" | "createdAt" | "updatedAt" | "tags" | "componentOverrides"
>;
export const THEME_FIELD_TARGETS = {
  bgType: "page",
  bgPaper: "page",
  bgGradient: "page",
  bgGradientFrom: "page",
  bgGradientVia: "page",
  bgGradientTo: "page",
  bgGradientAngle: "page",
  bgGradientIntensity: "page",
  bgImage: "page",
  bgImageOpacity: "page",
  bgImageBlur: "page",
  bgImageFit: "page",
  accent: "page",
  accentHover: "page",
  text: "page",
  textSerif: "page",
  dim: "page",
  faint: "page",
  line: "page",
  lineSoft: "page",
  lineFocus: "page",
  warn: "page",
  err: "page",
  ok: "page",
  tabBgGradient: "page",
  borderStyle: "page",
  radius: "page",
  density: "page",
  bodyFontSize: "page",
  headerBg: "header",
  headerText: "header",
  headerBorder: "header",
  headerBorderSides: "header",
  headerBorderWidth: "header",
  sidebarBg: "sidebar",
  sidebarText: "sidebar",
  sidebarBorder: "sidebar",
  sidebarBorderSides: "sidebar",
  sidebarBorderWidth: "sidebar",
  cardBg: "card",
  cardBorder: "card",
  cardBorderSides: "card",
  cardBorderWidth: "card",
  cardInnerBg: "inner",
  modalBg: "modal",
  modalBorder: "modal",
  modalBorderWidth: "modal",
  modalBorderSides: "modal",
  btnPrimaryBg: "primary",
  btnPrimaryHover: "primary",
  btnPrimaryText: "primary",
  btnPrimaryBorder: "primary",
  btnSecondaryBg: "secondary",
  btnSecondaryHover: "secondary",
  btnSecondaryText: "secondary",
  btnSecondaryBorder: "secondary",
  btnDangerBg: "danger",
  btnDangerHover: "danger",
  btnDangerText: "danger",
  inputBg: "input",
  inputText: "input",
  inputBorder: "input",
  inputFocus: "input",
  badgeBg: "badge",
  badgeText: "badge",
} as const satisfies Record<
  EditableThemeField,
  keyof typeof APPEARANCE_PARTS | AppearanceButtonKind | "page"
>;
export const DESIGN_ID_ALIASES: Record<string, string> = {
  "header-bar": "app-header",
  sidebar: "app-sidebar",
  "card-detail-dialog-box": "card-detail-modal-panel",
  "card-detail-modal-box": "card-detail-modal-panel",
};
export const DESIGN_TARGET_NAMES: Record<string, string> = {
  "app-header": "顶栏",
  "app-sidebar": "侧栏",
  "header-page-title": "顶栏 / 页面标题",
  "header-menu-btn": "顶栏 / 菜单按钮",
  "sidebar-footer": "侧栏 / 底部操作",
  "card-detail-modal-panel": "角色卡 / 详情弹窗",
  "card-detail-header": "角色卡 / 详情标题",
  "card-detail-tabbar": "角色卡 / 详情标签",
  "theme-customizer-panel": "外观工作台",
  "settings-tavern-api-panel": "设置 / 酒馆互通",
  "settings-tab-bar": "设置 / 分类导航",
};
