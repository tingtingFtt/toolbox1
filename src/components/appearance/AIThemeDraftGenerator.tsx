import React from "react";
import { Sparkles, Loader2 } from "lucide-react";
import type { AppData } from "../../types";
import {
  validatePalette,
  type CustomThemePalette,
} from "../../utils/themeCustomizer";
import { LiveThemePreview } from "../theme/LiveThemePreview";
import { BaseButton } from "../ui/BaseButton";
import { CustomSelect } from "../ui/CustomSelect";
export const AIThemeDraftGenerator = ({
  appData,
  showToast,
}: {
  appData: AppData;
  showToast: any;
}) => {
  const [aiPrompt, setAiPrompt] = React.useState("");
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  const [isAiGenerating, setIsAiGenerating] = React.useState(false);
  const [generatedPalette, setGeneratedPalette] =
    React.useState<CustomThemePalette | null>(null);
  const [selectedApiId, setSelectedApiId] = React.useState("default");

  const handleAiGenerate = async () => {
    if (!aiPrompt.trim()) {
      showToast?.("请输入样式描述", "error");
      return;
    }

    let apiUrl =
      localStorage.getItem("tavern_vault_default_api_url") ||
      "https://api.openai.com/v1";
    let apiKey = localStorage.getItem("tavern_vault_default_api_key") || "";
    let apiModel =
      localStorage.getItem("tavern_vault_default_api_model") || "gpt-4o";

    if (selectedApiId !== "default" && appData.apis) {
      const selectedApi = appData.apis.find((a) => a.id === selectedApiId);
      if (selectedApi) {
        apiUrl = selectedApi.url;
        apiKey = selectedApi.keys?.[0]?.key || "";
      }
    }

    if (!apiUrl) {
      showToast?.("请先配置 API 接口", "error");
      return;
    }

    setIsAiGenerating(true);
    try {
      const cleanUrl = apiUrl.replace(/\/+$/, "");
      const endpoint = cleanUrl.endsWith("/chat/completions")
        ? cleanUrl
        : `${cleanUrl}/chat/completions`;

      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({
          model: apiModel,
          messages: [
            {
              role: "system",
              content: `You are an expert JSON color theme designer. Generate a JSON object containing a custom theme palette based on the user's description.
              The JSON object must have exactly these fields with hex color values (no alpha channel):
              "bgPaper", "bgMuted", "bgSubtle", "line", "lineFocus", "text", "dim", "accent", "accentHover", "accentText", "warn", "err", "btnBase", "btnHover", "btnText".
              DO NOT include markdown formatting (like \`\`\`json), DO NOT include HTML tags, ONLY output valid raw JSON code. ONLY return the JSON object.`,
            },
            {
              role: "user",
              content: aiPrompt,
            },
          ],
        }),
      });

      if (!res.ok) {
        throw new Error(`API Error: ${res.status} ${res.statusText}`);
      }

      const data = await res.json();
      let generatedJson = data.choices?.[0]?.message?.content || "{}";
      generatedJson = generatedJson
        .replace(new RegExp("```json\\n?", "gi"), "")
        .replace(new RegExp("```\\n?", "gi"), "")
        .replace(new RegExp("```$", "g"), "");
      const parsedPalette = JSON.parse(generatedJson);

      const newId = `custom_theme_${Date.now()}`;
      const newPalette: CustomThemePalette = {
        ...parsedPalette,
        id: newId,
        name: "AI 生成: " + (aiPrompt.substring(0, 10) || "主题"),
        createdAt: Date.now(),
        tags: ["AI 生成"],
      };

      validatePalette(newPalette);
      for (const key of ["accent", "bgPaper", "text", "line"] as const)
        if (
          typeof newPalette[key] !== "string" ||
          !CSS.supports("color", newPalette[key])
        )
          throw new Error("AI 返回的配色不完整，请重新生成");
      setGeneratedPalette(newPalette);

      showToast?.("配色草稿已生成，可载入工作台预览", "success");
      setAiPrompt("");
    } catch (err: any) {
      console.error(err);
      showToast?.("生成失败: " + err.message, "error");
    } finally {
      setIsAiGenerating(false);
    }
  };

  return (
    <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl p-5 sm:p-6 shadow-xs space-y-4 mt-5">
      <div className="flex items-center gap-2">
        <Sparkles className="w-5 h-5 text-purple-500" />
        <h3 className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
          AI 配色草稿
        </h3>
      </div>
      <p className="text-[10px] text-zinc-500 dark:text-zinc-400">
        根据您的自然语言描述（如“赛博朋克风格”、“圆角毛玻璃卡片”），生成配色草稿，载入外观工作台预览后再应用或保存。
      </p>

      {generatedPalette && (
        <section className="space-y-3" aria-label="AI 配色草稿">
          <LiveThemePreview draft={generatedPalette} />
          <BaseButton
            variant="primary"
            onClick={() => {
              window.dispatchEvent(
                new CustomEvent("toolbox:theme-draft", {
                  detail: generatedPalette,
                }),
              );
            }}
          >
            载入外观草稿
          </BaseButton>
          <BaseButton onClick={() => setGeneratedPalette(null)}>
            放弃生成结果
          </BaseButton>
        </section>
      )}
      <div className="space-y-3 pt-2">
        <div className="flex items-center justify-between">
          <label className="text-[10px] text-zinc-700 dark:text-zinc-300 font-medium">
            选择调用的 API:
          </label>
          <CustomSelect
            value={selectedApiId}
            onChange={(val) => setSelectedApiId(val)}
            className="px-2.5 py-1 text-[10px] bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-xl text-zinc-900 dark:text-zinc-100 outline-none"
            options={[
              { value: "default", label: "全局默认 API" },
              ...(appData.apis || []).map((api) => ({
                value: api.id,
                label: api.name,
              })),
            ]}
          />
        </div>
        <textarea
          aria-label="描述配色"
          ref={textareaRef}
          value={aiPrompt}
          onChange={(e: any) => {
            setAiPrompt(e.target.value);
            if (textareaRef.current) {
              textareaRef.current.style.height = "auto";
              textareaRef.current.style.height = `${textareaRef.current.scrollHeight}px`;
            }
          }}
          rows={1}
          placeholder="例如：赛博朋克风格，霓虹灯配色，圆角卡片，深色背景，发光边框..."
          className="w-full p-3 text-xs bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-500/50 focus:border-purple-500 resize-none text-zinc-900 dark:text-zinc-100 overflow-hidden leading-relaxed transition-[height] duration-75"
          disabled={isAiGenerating}
        />
        <div className="flex justify-end">
          <BaseButton variant="primary"
            type="button"
            onClick={handleAiGenerate}
            disabled={isAiGenerating || !aiPrompt.trim()}
            className="px-4 py-2 text-[10px] font-bold text-white bg-purple-600 hover:bg-purple-700 rounded-lg shadow-sm transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isAiGenerating ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                正在生成配色…
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5" />
                生成配色
              </>
            )}
          </BaseButton>
        </div>
      </div>
    </div>
  );
};
