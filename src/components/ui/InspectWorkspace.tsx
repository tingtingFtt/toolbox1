import { DESIGN_TARGET_NAMES } from "../../utils/appearanceTargets";
import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { AppData } from "../../types";
import {
  cloneStyles,
  cssProperty,
  parseDeclarations,
  validateComponentStyles,
  type ComponentStyles,
} from "../../utils/appearanceStyles";
import { useDraftHistory } from "../../hooks/useDraftHistory";

const names = DESIGN_TARGET_NAMES;
const groups = {
  背景: ["backgroundColor", "backgroundImage", "opacity"],
  边线: ["borderColor", "borderWidth", "borderStyle", "borderRadius"],
  文字: ["color", "fontSize", "fontWeight", "lineHeight", "letterSpacing"],
  布局: ["padding", "margin", "gap", "maxWidth"],
  效果: ["boxShadow", "backdropFilter"],
};
const labels: Record<string, string> = {
  backgroundColor: "底色",
  backgroundImage: "渐变 / 背景图",
  opacity: "透明度",
  borderColor: "边线颜色",
  borderWidth: "边线宽度",
  borderStyle: "边线类型",
  borderRadius: "圆角",
  color: "文字颜色",
  fontSize: "字号",
  fontWeight: "字重",
  lineHeight: "行高",
  letterSpacing: "字距",
  padding: "内边距",
  margin: "外边距",
  gap: "间距",
  maxWidth: "最大宽度",
  boxShadow: "阴影",
  backdropFilter: "背景模糊",
};
const editorCss = `:host{all:initial;font-family:system-ui,sans-serif;color:#27272a;font-size:14px}*{box-sizing:border-box}button,input,textarea,select{font:inherit}button{background:#f4f4f5;border:1px solid #d4d4d8;border-radius:7px;color:#27272a;padding:8px 10px;min-height:36px;cursor:pointer}button:disabled{opacity:.45;cursor:default}button[aria-pressed=true],.primary{background:#334155;color:white;border-color:#334155}input,textarea,select{background:white;color:#27272a;border:1px solid #d4d4d8;border-radius:6px;padding:8px;max-width:100%;min-width:0}input,textarea{width:100%}textarea{min-height:140px;font-family:monospace}label{display:block;margin:12px 0}small{display:block;font-size:12px;color:#52525b;line-height:1.5}h2,h3,p{margin:0}h2{font-size:16px}h3{font-size:14px}.bar{position:fixed;top:max(8px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);max-width:calc(100vw - 16px);z-index:2147483647;display:flex;flex-wrap:wrap;gap:5px;background:#fff;border:1px solid #d4d4d8;padding:6px;border-radius:10px;box-shadow:0 3px 16px #0002}.panel{position:fixed;right:0;top:68px;bottom:0;width:360px;max-width:100vw;z-index:2147483646;background:#fff;border-left:1px solid #d4d4d8;display:flex;flex-direction:column;box-shadow:-4px 0 16px #0001}.head,.foot{padding:12px;border-bottom:1px solid #e4e4e7;display:flex;gap:6px;flex-wrap:wrap}.foot{border-top:1px solid #e4e4e7;border-bottom:0;padding-bottom:max(12px,env(safe-area-inset-bottom))}.body{padding:12px;overflow:auto;overscroll-behavior:contain;min-height:0;flex:1}.row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}.field{display:flex;gap:6px}.field input{flex:1}.tabs{display:flex;gap:4px;flex-wrap:wrap;margin:12px 0}.error{background:#fff7ed;color:#9a3412;padding:10px;font-size:12px;white-space:pre-wrap}.highlight{position:fixed;pointer-events:none;border:2px dashed #d97706;z-index:2147483645}.rescue{position:fixed;bottom:12px;right:12px;z-index:2147483647}.handle{display:none}select{width:100%}details{margin:12px 0}code{font-size:11px;overflow-wrap:anywhere}.modified{color:#92400e}.list{display:flex;flex-direction:column;gap:4px}.list button{text-align:left}@media(max-width:640px){.panel{top:auto;bottom:0;width:100%;border-left:0;border-top:1px solid #d4d4d8;border-radius:12px 12px 0 0}.handle{display:flex;justify-content:center;gap:6px;padding:6px;border-bottom:1px solid #e4e4e7;touch-action:none;cursor:ns-resize}.handle button{min-height:28px;padding:3px 10px}.bar{font-size:12px}.bar button{min-height:36px;padding:6px 8px}}`;
interface Props {
  appData: AppData;
  updateAppData: React.Dispatch<React.SetStateAction<AppData>>;
  isInspectMode: boolean;
  setIsInspectMode: (value: boolean) => void;
  onPreviewOverrides: (styles: ComponentStyles | null) => void;
}
export function InspectWorkspace({
  appData,
  updateAppData,
  isInspectMode,
  setIsInspectMode,
  onPreviewOverrides,
}: Props) {
  const history = useDraftHistory<ComponentStyles>({}),
    baseline = useRef<ComponentStyles>({});
  const [root, setRoot] = useState<ShadowRoot | null>(null),
    [selected, setSelected] = useState(""),
    [mode, setMode] = useState<"pick" | "browse">("pick");
  const [targets, setTargets] = useState<
      { id: string; name: string; count: number }[]
    >([]),
    [search, setSearch] = useState(""),
    [tab, setTab] = useState<string>("背景");
  const [computed, setComputed] = useState<Record<string, string>>({}),
    [rect, setRect] = useState<DOMRect | null>(null),
    [error, setError] = useState(""),
    [paused, setPaused] = useState(false);
  const [height, setHeight] = useState(50),
    [mobile, setMobile] = useState(() => window.innerWidth <= 640);
  const [rescueNeeded, setRescueNeeded] = useState(false);
  const draft = history.value,
    dirty = JSON.stringify(draft) !== JSON.stringify(baseline.current);
  const current = draft[selected] || {},
    changedIds = [
      ...new Set([...Object.keys(draft), ...Object.keys(baseline.current)]),
    ].filter(
      (id) =>
        JSON.stringify(draft[id] || {}) !==
        JSON.stringify(baseline.current[id] || {}),
    );
  useEffect(() => {
    const host = document.createElement("div");
    host.dataset.appearanceInspector = "true";
    document.body.append(host);
    const shadow = host.attachShadow({ mode: "open" }),
      style = document.createElement("style");
    style.textContent = editorCss;
    shadow.append(style);
    setRoot(shadow);
    return () => {
      host.remove();
    };
  }, []);
  useEffect(() => {
    if (isInspectMode) return;
    const check = () => {
      const hidden = (el: HTMLElement) => {
        const css = getComputedStyle(el),
          rect = el.getBoundingClientRect();
        return (
          css.display === "none" ||
          css.visibility === "hidden" ||
          Number(css.opacity) === 0 ||
          css.pointerEvents === "none" ||
          rect.width < 8 ||
          rect.height < 8
        );
      };
      const main = document.getElementById("app-root-container");
      const shellTargets = [
        ...document.querySelectorAll<HTMLElement>("#root [data-design-id]"),
      ].filter(
        (el) =>
          !el.hasAttribute("inert") &&
          !!appData.customOverrides?.[el.dataset.designId!] &&
          /header|sidebar|app-root|settings-tab-bar/.test(el.dataset.designId!),
      );
      setRescueNeeded((!!main && hidden(main)) || shellTargets.some(hidden));
    };
    const frame = requestAnimationFrame(check);
    const observer = new MutationObserver(check);
    document
      .querySelectorAll(
        '#root [data-design-id*="header"],#root [data-design-id*="sidebar"],#app-root-container',
      )
      .forEach((el) =>
        observer.observe(el, {
          attributes: true,
          attributeFilter: ["class", "style", "inert"],
        }),
      );
    window.addEventListener("resize", check);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", check);
    };
  }, [isInspectMode, appData.customOverrides]);
  useEffect(() => {
    if (isInspectMode) {
      baseline.current = cloneStyles(
        appData.customOverrides as ComponentStyles,
      );
      history.reset(baseline.current);
      setError("");
      setPaused(false);
    } else {
      onPreviewOverrides(null);
      setSelected("");
    }
    return () => onPreviewOverrides(null);
  }, [isInspectMode]);
  useEffect(() => {
    if (isInspectMode) onPreviewOverrides(paused ? {} : draft);
  }, [draft, paused, isInspectMode, onPreviewOverrides]);
  useEffect(() => {
    if (!isInspectMode) return;
    let frame = 0;
    const refresh = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const items = new Map<
          string,
          { id: string; name: string; count: number }
        >();
        document
          .querySelectorAll<HTMLElement>(
            "#root [data-design-id],#root[data-design-id],[data-appearance-portal] [data-design-id],[data-appearance-portal][data-design-id]",
          )
          .forEach((el) => {
            const id = el.dataset.designId!;
            const old = items.get(id);
            if (old) old.count++;
            else
              items.set(id, {
                id,
                name:
                  names[id] ||
                  el.getAttribute("aria-label") ||
                  el.getAttribute("title") ||
                  id.replace(/[-_]/g, " "),
                count: 1,
              });
          });
        setTargets([...items.values()]);
        const el = [
          ...document.querySelectorAll<HTMLElement>(
            "#root [data-design-id],#root[data-design-id],[data-appearance-portal] [data-design-id],[data-appearance-portal][data-design-id]",
          ),
        ].find((el) => el.dataset.designId === selected);
        setRect(el?.getBoundingClientRect() || null);
        if (el) {
          const css = getComputedStyle(el);
          setComputed(
            Object.fromEntries(
              Object.values(groups)
                .flat()
                .map((key) => [key, css.getPropertyValue(cssProperty(key))]),
            ),
          );
        }
        setMobile(window.innerWidth <= 640);
      });
    };
    const observer = new MutationObserver(refresh);
    const app = document.body;
    if (app) observer.observe(app, { childList: true, subtree: true });
    refresh();
    window.addEventListener("resize", refresh);
    window.addEventListener("scroll", refresh, true);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", refresh);
      window.removeEventListener("scroll", refresh, true);
    };
  }, [isInspectMode, selected, draft, paused]);
  const cancel = () => {
    if (dirty && !confirm("放弃本次未应用的外观修改？")) return;
    setIsInspectMode(false);
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.altKey && e.shiftKey && e.code === "KeyI") {
        e.preventDefault();
        setIsInspectMode(!isInspectMode);
      } else if (isInspectMode && e.key === "Escape") cancel();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [isInspectMode, dirty]);
  useEffect(() => {
    if (!isInspectMode || mode !== "pick") return;
    const pick = (e: MouseEvent) => {
      if (
        e
          .composedPath()
          .some(
            (node) =>
              node instanceof HTMLElement && node.dataset.appearanceInspector,
          )
      )
        return;
      const target =
        e.target instanceof Element
          ? e.target.closest<HTMLElement>("[data-design-id]")
          : null;
      if (
        target &&
        (document.getElementById("root")?.contains(target) ||
          target.closest("[data-appearance-portal]"))
      ) {
        e.preventDefault();
        e.stopPropagation();
        history.endGroup();
        setSelected(target.dataset.designId!);
        setError("");
      }
    };
    document.addEventListener("click", pick, true);
    return () => document.removeEventListener("click", pick, true);
  }, [isInspectMode, mode]);
  const change = (key: string, value: string) => {
    history.set((prev) => {
      const next = cloneStyles(prev),
        style = { ...next[selected] };
      if (value) style[key] = value;
      else delete style[key];
      if (Object.keys(style).length) next[selected] = style;
      else delete next[selected];
      return next;
    }, selected + key);
    setError("");
  };
  const resetProperty = (key: string) => {
    history.endGroup();
    history.set((prev) => {
      const next = cloneStyles(prev),
        style = { ...next[selected] };
      delete style[key];
      if (style.customCss) {
        try {
          style.customCss = parseDeclarations(String(style.customCss))
            .filter(([name]) => name !== cssProperty(key))
            .map(([k, v]) => `${k}: ${v};`)
            .join("\n");
          if (!style.customCss) delete style.customCss;
        } catch {
          setError("请先修正高级 CSS，再恢复此属性");
          return prev;
        }
      }
      if (Object.keys(style).length) next[selected] = style;
      else delete next[selected];
      return next;
    });
  };
  const apply = () => {
    try {
      validateComponentStyles(draft);
      if (
        JSON.stringify(
          cloneStyles(appData.customOverrides as ComponentStyles),
        ) !== JSON.stringify(baseline.current)
      ) {
        setError("其他操作已修改部件样式，请先导出草稿，再重新打开调试");
        return;
      }
      updateAppData((prev) => ({
        ...prev,
        customOverrides: cloneStyles(draft),
      }));
      setIsInspectMode(false);
    } catch (error) {
      setError((error as Error).message);
    }
  };
  const exportDraft = () => {
    const url = URL.createObjectURL(
      new Blob(
        [
          JSON.stringify(
            {
              format: "toolbox-component-styles",
              version: 1,
              componentOverrides: draft,
            },
            null,
            2,
          ),
        ],
        { type: "application/json" },
      ),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "部件样式草稿.json";
    a.click();
    URL.revokeObjectURL(url);
  };
  if (!root) return null;
  if (!isInspectMode)
    return rescueNeeded
      ? createPortal(
          <button
            data-ui-action="secondary"
            className="rescue"
            onClick={() => setIsInspectMode(true)}
          >
            外观调试
          </button>,
          root,
        )
      : null;
  return createPortal(
    <>
      {rect && mode === "pick" && rect.width > 0 && (
        <div
          className="highlight"
          style={{
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height,
          }}
        />
      )}
      <div className="bar" role="toolbar" aria-label="外观调试工具">
        <button
          data-ui-action="secondary"
          aria-pressed={mode === "pick"}
          onClick={() => setMode("pick")}
        >
          点选
        </button>
        <button
          data-ui-action="secondary"
          aria-pressed={mode === "browse"}
          onClick={() => setMode("browse")}
        >
          浏览
        </button>
        <button
          data-ui-action="secondary"
          disabled={!history.canUndo}
          onClick={history.undo}
        >
          撤销
        </button>
        <button
          data-ui-action="secondary"
          disabled={!history.canRedo}
          onClick={history.redo}
        >
          重做
        </button>
        <button
          data-ui-action="secondary"
          aria-pressed={paused}
          onClick={() => setPaused(!paused)}
        >
          {paused ? "恢复预览" : "暂停覆盖"}
        </button>
        <button data-ui-action="ghost" onClick={cancel}>
          退出
        </button>
      </div>
      <section
        className="panel"
        aria-label="部件样式编辑器"
        style={
          mobile
            ? { height: `${height}dvh`, maxHeight: "calc(100dvh - 64px)" }
            : undefined
        }
      >
        <div
          className="handle"
          onPointerDown={(e) => {
            if ((e.target as Element).closest("button")) return;
            const el = e.currentTarget;
            el.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId))
              setHeight(
                Math.max(
                  25,
                  Math.min(
                    85,
                    ((window.innerHeight - e.clientY) / window.innerHeight) *
                      100,
                  ),
                ),
              );
          }}
        >
          <span>拖动调整</span>
          {[25, 50, 85].map((n) => (
            <button
              data-ui-action="secondary"
              key={n}
              onClick={() => setHeight(n)}
            >
              {n === 25 ? "收起" : n === 50 ? "半屏" : "展开"}
            </button>
          ))}
        </div>
        <header className="head">
          <h2>部件样式</h2>
          <small>{changedIds.length} 个部件待应用</small>
        </header>
        <div
          className="body"
          onBlurCapture={history.endGroup}
          onPointerUp={history.endGroup}
        >
          <input
            aria-label="搜索部件"
            placeholder="搜索名称或 ID"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            aria-label="选择部件"
            value={selected}
            onChange={(e) => {
              setSelected(e.target.value);
              history.endGroup();
            }}
          >
            <option value="">在页面点选或选择部件</option>
            {targets
              .filter((t) =>
                (t.name + t.id).toLowerCase().includes(search.toLowerCase()),
              )
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}（{t.count} 处）
                </option>
              ))}
          </select>
          {selected ? (
            <>
              <small>
                范围：此 ID 的所有部件，共{" "}
                {targets.find((t) => t.id === selected)?.count || 0} 处。
                <code>{selected}</code>
              </small>
              <div className="tabs">
                {[...Object.keys(groups), "高级 CSS"].map((name) => (
                  <button
                    data-ui-action="secondary"
                    key={name}
                    aria-pressed={tab === name}
                    onClick={() => setTab(name)}
                  >
                    {name}
                  </button>
                ))}
              </div>
              {tab === "高级 CSS" ? (
                <label>
                  CSS 声明
                  <textarea
                    aria-label="部件 CSS"
                    value={current.customCss || ""}
                    onChange={(e) => change("customCss", e.target.value)}
                    placeholder={"color: #334155;\nborder-radius: 12px;"}
                  />
                  <small>仅支持属性声明。选择器、嵌套规则不可填入。</small>
                </label>
              ) : (
                (groups[tab as keyof typeof groups] || []).map((key) => (
                  <label key={key}>
                    {labels[key]}
                    <div className="field">
                      <input
                        aria-label={labels[key]}
                        value={current[key] ?? ""}
                        placeholder={computed[key] || "跟随全局"}
                        onChange={(e) => change(key, e.target.value)}
                      />
                      <button
                        data-ui-action="secondary"
                        onClick={() => resetProperty(key)}
                      >
                        跟随全局
                      </button>
                    </div>
                    <small>
                      实际值：{computed[key] || "—"} ·{" "}
                      {current[key] !== undefined
                        ? "单独设置"
                        : String(current.customCss || "").includes(
                              cssProperty(key) + ":",
                            )
                          ? "部件 CSS"
                          : "跟随全局"}
                    </small>
                  </label>
                ))
              )}
              <button
                data-ui-action="secondary"
                onClick={() => {
                  history.endGroup();
                  history.set((prev) => {
                    const next = cloneStyles(prev);
                    delete next[selected];
                    return next;
                  });
                }}
              >
                恢复此部件
              </button>
            </>
          ) : (
            <p>“点选”选择部件；“浏览”可切换页面和打开弹窗。</p>
          )}
          <details>
            <summary>本次修改清单（{changedIds.length}）</summary>
            <div className="list">
              {changedIds.map((id) => (
                <button
                  data-ui-action="secondary"
                  key={id}
                  onClick={() => setSelected(id)}
                >
                  {names[id] || id}
                </button>
              ))}
            </div>
          </details>
          <div className="row">
            <button data-ui-action="secondary" onClick={exportDraft}>
              导出部件草稿
            </button>
            <label>
              导入部件草稿
              <input
                aria-label="导入部件草稿"
                type="file"
                accept=".json"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  try {
                    const value = JSON.parse(await file.text());
                    history.endGroup();
                    history.set(
                      validateComponentStyles(
                        value.componentOverrides ?? value,
                      ),
                    );
                    setError("");
                  } catch (error) {
                    setError((error as Error).message);
                  }
                  e.target.value = "";
                }}
              />
            </label>
            <button
              data-ui-action="secondary"
              onClick={() => {
                history.endGroup();
                history.set({});
              }}
            >
              恢复全部部件
            </button>
          </div>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </div>
        <footer className="foot">
          <button
            data-ui-action="secondary"
            className="primary"
            onClick={apply}
            disabled={!dirty}
          >
            应用修改
          </button>
          <button data-ui-action="ghost" onClick={cancel}>
            取消修改
          </button>
          <small>
            应用后按现有资料保存规则写入；未应用的草稿不会写入资料库。
          </small>
        </footer>
      </section>
    </>,
    root,
  );
}
