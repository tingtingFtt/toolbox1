import React, { useState } from "react";
import {
  APPEARANCE_PARTS,
  BUTTON_KINDS,
  buttonSelector,
  scopeTargets,
} from "../../utils/appearanceTargets";
export function ThemeTargetCoverage() {
  const [counts, setCounts] = useState<Record<string, string>>({});
  const entries = [
    ...Object.entries(APPEARANCE_PARTS).map(([id, part]) => ({
      id,
      label: part.label,
      selector: part.selector,
    })),
    ...BUTTON_KINDS.map((kind) => ({
      id: kind,
      label: {
        primary: "主要按钮",
        secondary: "普通按钮",
        danger: "危险按钮",
        ghost: "透明按钮",
        outline: "线框按钮",
      }[kind],
      selector: buttonSelector(kind),
    })),
  ];
  const refresh = () =>
    setCounts(
      Object.fromEntries(
        entries.map((entry) => {
          const nodes = [
            ...document.querySelectorAll<HTMLElement>(
              scopeTargets(entry.selector),
            ),
          ];
          return [
            entry.id,
            `${nodes.filter((el) => el.getClientRects().length && !el.closest("[inert]") && getComputedStyle(el).visibility !== "hidden" && el.getBoundingClientRect().right > 0 && el.getBoundingClientRect().bottom > 0 && el.getBoundingClientRect().left < innerWidth && el.getBoundingClientRect().top < innerHeight).length} 可见 / ${nodes.length} 总计`,
          ];
        }),
      ),
    );
  return (
    <details
      className="text-xs border p-3"
      onToggle={(event) => {
        if (event.currentTarget.open) refresh();
      }}
    >
      <summary>部件对应关系与命中数量</summary>
      <p className="my-2">
        这里显示实际页面的目标；尚未打开的弹窗可能为
        0。字体分区颜色和部件单独设置优先于全局主题；兼容选择器保留旧版类名。
      </p>
      <button data-ui-action="secondary" onClick={refresh}>
        刷新对应关系
      </button>
      <div className="space-y-2 mt-2">
        {entries.map((entry) => (
          <div key={entry.id}>
            <strong>
              {entry.label} · {counts[entry.id] || "未统计"}
            </strong>
            <code className="block break-all">{entry.selector}</code>
          </div>
        ))}
      </div>
    </details>
  );
}
