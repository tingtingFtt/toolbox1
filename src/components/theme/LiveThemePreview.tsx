import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  applyCustomPaletteCss,
  type CustomThemePalette,
} from "../../utils/themeCustomizer";
import {
  componentStylesCss,
  type ComponentStyles,
} from "../../utils/appearanceStyles";
import { BaseButton } from "../ui/BaseButton";
import { BaseInput } from "../ui/BaseInput";
import { BaseCard } from "../ui/BaseCard";
import { ManagementGrid } from "../ui/ManagementChrome";

/** Same stylesheet, palette renderer and controls as the app; draft CSS cannot escape the frame. */
export function LiveThemePreview({
  draft,
  componentOverrides,
}: {
  draft: Partial<CustomThemePalette>;
  componentOverrides?: ComponentStyles;
}) {
  const frame = useRef<HTMLIFrameElement>(null),
    [doc, setDoc] = useState<Document | null>(null);
  const [scene, setScene] = useState("管理列表"),
    [width, setWidth] = useState("100%"),
    [columns, setColumns] = useState<3 | 4 | 5>(3),
    [dark, setDark] = useState(false);
  const init = () => {
    const document = frame.current?.contentDocument;
    if (!document) return;
    document.head
      .querySelectorAll("[data-preview-source]")
      .forEach((node) => node.remove());
    window.document
      .querySelectorAll('style,link[rel="stylesheet"]')
      .forEach((node) => {
        if (["custom-theme-overrides", "local-overrides"].includes(node.id))
          return;
        const copy = node.cloneNode(true) as HTMLElement;
        copy.dataset.previewSource = "true";
        document.head.append(copy);
      });
    setDoc(document);
  };
  useEffect(() => {
    if (!doc) return;
    doc.documentElement.className = window.document.documentElement.className;
    doc.documentElement.classList.toggle("dark", dark);
    const theme = window.document.documentElement.getAttribute("data-theme");
    if (theme) doc.documentElement.setAttribute("data-theme", theme);
    applyCustomPaletteCss(draft, doc);
    let style = doc.getElementById("preview-component-overrides");
    if (!style) {
      style = doc.createElement("style");
      style.id = "preview-component-overrides";
      doc.head.append(style);
    }
    style.textContent = componentStylesCss(
      draft.componentOverrides || componentOverrides,
    );
  }, [doc, draft, componentOverrides, dark]);
  return (
    <section className="appearance-preview" aria-label="外观实时预览">
      <div className="flex flex-wrap gap-2 items-center mb-2">
        <strong className="text-sm">实时预览</strong>
        <select
          aria-label="预览页面"
          value={scene}
          onChange={(e) => setScene(e.target.value)}
        >
          {["管理列表", "详情弹窗", "设置"].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
        <select
          aria-label="预览宽度"
          value={width}
          onChange={(e) => setWidth(e.target.value)}
        >
          <option value="100%">自适应</option>
          <option value="390px">手机</option>
          <option value="768px">平板</option>
        </select>
        <select
          aria-label="预览列数"
          value={columns}
          onChange={(e) => setColumns(Number(e.target.value) as 3 | 4 | 5)}
        >
          {[3, 4, 5].map((n) => (
            <option key={n} value={n}>
              {n} 列
            </option>
          ))}
        </select>
        <BaseButton
          size="sm"
          aria-pressed={dark}
          onClick={() => setDark(!dark)}
        >
          {dark ? "深色预览" : "浅色预览"}
        </BaseButton>
      </div>
      <div className="overflow-auto rounded-lg border border-[var(--line)]">
        <iframe
          ref={frame}
          title="外观预览画布"
          onLoad={init}
          style={{
            width,
            minWidth: width === "100%" ? undefined : width,
            height: 380,
            border: 0,
            display: "block",
          }}
          srcDoc={
            '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}#app-root-container{min-height:380px;padding:16px}input,select{max-width:100%}</style></head><body><div id="root"><div id="app-root-container" class="app-shell-root"></div></div></body></html>'
          }
        />
      </div>
      {doc?.getElementById("app-root-container") &&
        createPortal(
          <>
            <header
              data-design-id="app-header"
              className="app-header p-3 mb-3 flex flex-wrap items-center gap-2"
            >
              <h3>{scene}</h3>
              <BaseButton variant="primary">主要操作</BaseButton>
              <BaseButton disabled>不可用</BaseButton>
            </header>
            {scene === "管理列表" ? (
              <>
                <BaseInput placeholder="搜索资料" aria-label="预览搜索" />
                <ManagementGrid viewMode={`grid-${columns}`} className="mt-3">
                  {Array.from({ length: columns }, (_, i) => (
                    <BaseCard key={i} nested designId="preview-resource-card">
                      <strong>角色 {i + 1}</strong>
                      <p className="text-xs">封面、标签与内容</p>
                      <BaseButton size="sm">查看</BaseButton>
                    </BaseCard>
                  ))}
                </ManagementGrid>
              </>
            ) : scene === "详情弹窗" ? (
              <BaseCard
                className="modal-panel"
                designId="card-detail-dialog-box"
              >
                <h3>角色卡详情</h3>
                <p className="my-3">正文、资源绑定与版本记录的展示区域。</p>
                <BaseButton>编辑资料</BaseButton>
                <BaseButton variant="danger">删除</BaseButton>
              </BaseCard>
            ) : (
              <BaseCard designId="settings-tavern-api-panel">
                <h3>酒馆互通</h3>
                <BaseInput placeholder="酒馆地址" />
                <p className="text-xs my-2">连接状态与必要说明</p>
                <BaseButton>测试连接</BaseButton>
              </BaseCard>
            )}
            <p
              role="status"
              className="mt-3 text-sm"
              style={{ color: "var(--ok,#15803d)" }}
            >
              成功状态
            </p>
            <p
              role="alert"
              className="text-sm"
              style={{ color: "var(--err,#be123c)" }}
            >
              错误提示示例
            </p>
          </>,
          doc.getElementById("app-root-container")!,
        )}
    </section>
  );
}
