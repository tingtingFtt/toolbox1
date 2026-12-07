import React, { useState } from "react";
import { BaseButton } from "../ui/BaseButton";
import { LiveThemePreview } from "../theme/LiveThemePreview";
import {
  getUserSavedPalettes,
  importPalettesFromJson,
  type CustomThemePalette,
} from "../../utils/themeCustomizer";
export function ThemeImportReview({
  source,
  onDone,
  onCancel,
}: {
  source: string;
  onDone: (palettes: CustomThemePalette[], replacedIds: string[]) => void;
  onCancel: () => void;
}) {
  const [mode, setMode] = useState<"copy" | "replace">("copy"),
    [error, setError] = useState("");
  const parsed = importPalettesFromJson(source, "replace", true),
    [index, setIndex] = useState(0);
  const collisions = parsed.palettes.filter((p) =>
    getUserSavedPalettes().some((old) => old.id === p.id),
  );
  return (
    <section className="appearance-import" aria-label="主题导入预览">
      <h3>确认导入</h3>
      {parsed.success ? (
        <>
          <p>
            {parsed.count} 套主题 · {collisions.length} 套与已有 ID 相同
          </p>
          <select
            aria-label="选择导入预览主题"
            value={index}
            onChange={(e) => setIndex(Number(e.target.value))}
          >
            {parsed.palettes.map((p, i) => (
              <option key={i} value={i}>
                {p.name}
              </option>
            ))}
          </select>
          <LiveThemePreview draft={parsed.palettes[index] || parsed.palettes[0]} />
          <label className="block">
            <input
              type="radio"
              checked={mode === "copy"}
              onChange={() => setMode("copy")}
            />
            另存新主题（保留已有方案）
          </label>
          <label className="block">
            <input
              type="radio"
              checked={mode === "replace"}
              onChange={() => setMode("replace")}
            />
            替换同 ID 主题；若正在启用，将应用替换内容
          </label>
          <BaseButton
            variant="primary"
            onClick={() => {
              const result = importPalettesFromJson(source, mode);
              if (result.success)
                onDone(
                  result.palettes,
                  mode === "replace" ? parsed.palettes.map((p) => p.id) : [],
                );
              else setError(result.error || "导入失败");
            }}
          >
            确认导入
          </BaseButton>
        </>
      ) : (
        <p role="alert">{parsed.error}</p>
      )}
      <BaseButton onClick={onCancel}>取消导入</BaseButton>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
