import assert from "node:assert/strict";
import http from "node:http";
import { createServer } from "vite";
import puppeteer from "puppeteer";
const entry = `
import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
import {InspectWorkspace} from '/src/components/ui/InspectWorkspace.tsx';
import {DynamicStyleEngine} from '/src/components/ui/DynamicStyleEngine.tsx';
import {ThemeColorCustomizer} from '/src/components/ui/ThemeColorCustomizer.tsx';
import {BaseButton} from '/src/components/ui/BaseButton.tsx';
import {AIThemeDraftGenerator} from '/src/components/appearance/AIThemeDraftGenerator.tsx';
import {parseDeclarations,componentStylesCss} from '/src/utils/appearanceStyles.ts';
import * as themes from '/src/utils/themeCustomizer.ts';
import '/src/index.css';
document.documentElement.classList.add('theme-flat');
const seed={id:'original',name:'原主题',createdAt:1,accent:'#334155',bgPaper:'#ffffff',text:'#18181b',line:'#d4d4d8'};
if(!localStorage.getItem('appearance-seeded')){themes.saveUserPalette(seed);themes.setActiveCustomPaletteId(seed.id);localStorage.setItem('appearance-seeded','true');}
themes.restoreActiveSavedThemeCss();window.themes=themes;window.parse=parseDeclarations;window.css=componentStylesCss;window.commits=0;
function App(){const [data,setData]=useState({cards:[],groups:['默认'],customOverrides:JSON.parse(localStorage.getItem('appearance-overrides')||'{}')});const [inspect,setInspect]=useState(false),[preview,setPreview]=useState(null);const [ui,setUi]=useState('flat'),[theme,setTheme]=useState('light'),[flat,setFlat]=useState('wulan');
const update=fn=>setData(prev=>{const next=typeof fn==='function'?fn(prev):fn;window.commits++;localStorage.setItem('appearance-overrides',JSON.stringify(next.customOverrides));return next;});window.data=data;window.openInspect=()=>setInspect(true);window.setData=setData;
return <><DynamicStyleEngine overrides={preview??data.customOverrides}/><InspectWorkspace appData={data} updateAppData={update} isInspectMode={inspect} setIsInspectMode={setInspect} onPreviewOverrides={setPreview}/><div id="app-root-container" data-design-id="app-root" className="app-shell-root"><aside data-design-id="app-sidebar" inert="" style={{display:'none'}}>隐藏导航</aside><BaseButton designId="test-target">目标按钮一</BaseButton><BaseButton designId="test-target">目标按钮二</BaseButton><ThemeColorCustomizer appData={data} updateAppData={update} uiStyle={ui} setUiStyle={setUi} theme={theme} setTheme={setTheme} flatTheme={flat} setFlatTheme={setFlat} isInspectMode={inspect} setIsInspectMode={setInspect}/><AIThemeDraftGenerator appData={data} showToast={()=>{}}/></div></>;}
createRoot(document.getElementById('root')).render(<App/>);window.ready=true;
`;
const vite = await createServer({
  plugins: [
    {
      name: "appearance-fixture",
      resolveId(id) {
        if (id === "/__appearance__.tsx") return id;
      },
      load(id) {
        if (id === "/__appearance__.tsx") return entry;
      },
    },
  ],
  server: { middlewareMode: true, hmr: false },
  appType: "custom",
});
const server = http.createServer(async (req, res) => {
  if (req.url !== "/audit") return vite.middlewares(req, res);
  res.setHeader("Content-Type", "text/html");
  res.end(
    await vite.transformIndexHtml(
      "/audit",
      '<div id="root"></div><script type="module" src="/__appearance__.tsx"></script>',
    ),
  );
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
let browser, page;
const errors = [];
try {
  browser = await puppeteer.launch({
    executablePath:
      process.env.CHROME_BIN || (await puppeteer.executablePath()),
    headless: true,
    args: ["--no-sandbox"],
    protocolTimeout: 60000,
  });
  page = await browser.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => d.accept());
  await page.goto("http://127.0.0.1:" + server.address().port + "/audit");
  await page.waitForFunction(
    () => window.ready && document.querySelector("[data-appearance-inspector]"),
  );
  const shadow = () =>
    document.querySelector("[data-appearance-inspector]").shadowRoot;
  const click = async (text, inside = false) => {
    const h = await page.waitForFunction(
      (text, inside) => {
        const root = inside
          ? document.querySelector("[data-appearance-inspector]").shadowRoot
          : document;
        return [...root.querySelectorAll("button")].find(
          (b) => b.textContent.trim() === text && !b.disabled,
        );
      },
      {},
      text,
      inside,
    );
    await h.asElement().click();
  };
  const fill = async (label, value, inside = false) =>
    page.evaluate(
      (label, value, inside) => {
        const root = inside
          ? document.querySelector("[data-appearance-inspector]").shadowRoot
          : document;
        const el = root.querySelector('[aria-label="' + label + '"]');
        el.focus();
        Object.getOwnPropertyDescriptor(
          el.tagName === "TEXTAREA"
            ? HTMLTextAreaElement.prototype
            : HTMLInputElement.prototype,
          "value",
        ).set.call(el, value);
        el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      },
      label,
      value,
      inside,
    );
  const radius = () =>
    page.$eval(
      '[data-design-id="test-target"]',
      (el) => getComputedStyle(el).borderRadius,
    );
  await page.evaluate(() => window.openInspect());
  await page.click('[data-design-id="test-target"]');
  await click("边线", true);
  await fill("圆角", "16px", true);
  await page.waitForFunction(
    () =>
      getComputedStyle(document.querySelector('[data-design-id="test-target"]'))
        .borderRadius === "16px",
  );
  assert.equal(await page.evaluate(() => window.commits), 0);
  assert.deepEqual(await page.evaluate(() => window.data.customOverrides), {});
  assert.ok(
    await page.evaluate(() =>
      document
        .querySelector("[data-appearance-inspector]")
        .shadowRoot.textContent.includes("共 2 处"),
    ),
  );
  await click("撤销", true);
  await page.waitForFunction(
    () =>
      getComputedStyle(document.querySelector('[data-design-id="test-target"]'))
        .borderRadius !== "16px",
  );
  await click("重做", true);
  await page.waitForFunction(
    () =>
      getComputedStyle(document.querySelector('[data-design-id="test-target"]'))
        .borderRadius === "16px",
  );
  await click("高级 CSS", true);
  await fill(
    "部件 CSS",
    'background-image: url("data:image/svg+xml;utf8,test"); --test-value: "a;b";',
    true,
  );
  assert.equal(
    await page.evaluate(
      () =>
        window.parse(
          'background-image: url("data:image/png;base64,AAAA"); color: red;',
        ).length,
    ),
    2,
  );
  await fill("部件 CSS", "color: red; } body { display: none;", true);
  await click("应用修改", true);
  assert.equal(await page.evaluate(() => window.commits), 0);
  await page.waitForFunction(
    () =>
      !!document
        .querySelector("[data-appearance-inspector]")
        .shadowRoot.querySelector('[role="alert"]'),
  );
  await click("取消修改", true);
  await page.waitForFunction(
    () =>
      !document
        .querySelector("[data-appearance-inspector]")
        .shadowRoot.querySelector("section"),
  );
  await page.waitForFunction(
    () =>
      getComputedStyle(document.querySelector('[data-design-id="test-target"]'))
        .borderRadius !== "16px",
  );
  await page.evaluate(() => window.openInspect());
  await page.click('[data-design-id="test-target"]');
  await click("边线", true);
  await fill("圆角", "18px", true);
  await click("应用修改", true);
  await page.waitForFunction(() => window.commits === 1);
  assert.equal(
    (await page.evaluate(() => window.data.customOverrides))["test-target"]
      .borderRadius,
    "18px",
  );
  await page.reload();
  await page.waitForFunction(() => window.ready);
  await page.waitForFunction(
    () =>
      getComputedStyle(document.querySelector('[data-design-id="test-target"]'))
        .borderRadius === "18px",
  );
  // The editor remains available when saved CSS hides the entire application.
  await page.evaluate(() => window.openInspect());
  await page.waitForFunction(() =>
    document
      .querySelector("[data-appearance-inspector]")
      .shadowRoot.querySelector('option[value="app-root"]'),
  );
  await page.evaluate(() => {
    const s = document
      .querySelector("[data-appearance-inspector]")
      .shadowRoot.querySelector('[aria-label="选择部件"]');
    s.value = "app-root";
    s.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await click("高级 CSS", true);
  await fill("部件 CSS", "display: none;", true);
  await click("应用修改", true);
  await page.waitForFunction(
    () =>
      getComputedStyle(document.querySelector("#app-root-container"))
        .display === "none",
  );
  await click("外观调试", true);
  await click("暂停覆盖", true);
  await page.waitForFunction(
    () =>
      getComputedStyle(document.querySelector("#app-root-container"))
        .display !== "none",
  );
  await page.waitForFunction(() =>
    document
      .querySelector("[data-appearance-inspector]")
      .shadowRoot.querySelector('option[value="app-root"]'),
  );
  await page.evaluate(() => {
    const s = document
      .querySelector("[data-appearance-inspector]")
      .shadowRoot.querySelector('[aria-label="选择部件"]');
    s.value = "app-root";
    s.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await click("恢复此部件", true);
  await click("应用修改", true);
  await page.waitForFunction(
    () =>
      getComputedStyle(document.querySelector("#app-root-container"))
        .display !== "none",
  );
  await click("全局外观");
  await page.waitForSelector('[aria-label="全局圆角"]');
  await fill("全局圆角", "24px");
  const preview = await page.waitForSelector('iframe[title="外观预览画布"]');
  let previewFrame = await preview.contentFrame();
  await previewFrame.waitForFunction(
    () =>
      getComputedStyle(document.querySelector("button")).borderRadius ===
      "24px",
  );
  assert.notEqual(
    await page.evaluate(
      () =>
        getComputedStyle(document.querySelector(".appearance-nav button"))
          .borderRadius,
    ),
    "24px",
  );
  await page.select('[aria-label="预览页面"]', "设置");
  await previewFrame.waitForFunction(
    () =>
      document.querySelector('[data-design-id="settings-tavern-api-panel"]') &&
      getComputedStyle(
        document.querySelector('[data-design-id="settings-tavern-api-panel"]'),
      ).borderRadius === "24px",
  );
  await page.select('[aria-label="预览页面"]', "管理列表");
  await click("应用并保存");
  await page.waitForFunction(
    () =>
      JSON.parse(localStorage.getItem("tavern_vault_user_saved_palettes")).find(
        (p) => p.id === "original",
      )?.radius === "24px",
  );
  await fill("全局圆角", "30px");
  await click("取消草稿");
  await page.waitForFunction(
    () => document.querySelector('[aria-label="全局圆角"]').value === "24px",
  );
  // Schema compatibility, no implicit overwrite and no account/credential leakage.
  const imported = await page.evaluate(() => {
    const raw = JSON.stringify({
      version: 2,
      theme: {
        id: "original",
        name: "导入主题",
        accent: "#123456",
        bgPaper: "#fff",
        text: "#111",
        line: "#ddd",
        apiKey: "must-not-export",
        componentOverrides: { "test-target": { borderRadius: "11px" } },
      },
    });
    const before = localStorage.getItem("tavern_vault_user_saved_palettes");
    const review = window.themes.importPalettesFromJson(raw, "replace", true);
    const unchanged =
      before === localStorage.getItem("tavern_vault_user_saved_palettes");
    const copy = window.themes.importPalettesFromJson(raw);
    const original = window.themes
      .getUserSavedPalettes()
      .find((p) => p.id === "original");
    return {
      unchanged,
      count: copy.palettes.length,
      originalName: original.name,
      exported: window.themes.exportSingleThemeToJson(review.palettes[0]),
      raw,
    };
  });
  assert.equal(imported.unchanged, true);
  assert.equal(imported.count, 2);
  assert.equal(imported.originalName, "原主题");
  assert.ok(!imported.exported.includes("must-not-export"));
  assert.ok(imported.exported.includes("componentOverrides"));
  await page.evaluate((raw) => {
    const input = document.querySelector(
      ".appearance-workbench input[type=file]",
    );
    const dt = new DataTransfer();
    dt.items.add(
      new File([raw], "导入.theme.json", { type: "application/json" }),
    );
    input.files = dt.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, imported.raw);
  await page.waitForSelector('[aria-label="主题导入预览"]');
  const beforeCancel = await page.evaluate(() =>
    localStorage.getItem("tavern_vault_user_saved_palettes"),
  );
  await click("取消导入");
  assert.equal(
    await page.evaluate(() =>
      localStorage.getItem("tavern_vault_user_saved_palettes"),
    ),
    beforeCancel,
  );
  // Explicit replacement updates the active theme and its optional component bundle.
  await page.evaluate((raw) => {
    const input = document.querySelector(
      ".appearance-workbench input[type=file]",
    );
    const dt = new DataTransfer();
    dt.items.add(
      new File([raw], "替换.theme.json", { type: "application/json" }),
    );
    input.files = dt.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, imported.raw);
  await page.waitForSelector('[aria-label="主题导入预览"]');
  await page.$$eval(
    '[aria-label="主题导入预览"] input[type="radio"]',
    (inputs) => inputs[1].click(),
  );
  await click("确认导入");
  await page.waitForFunction(
    () =>
      getComputedStyle(document.querySelector('[data-design-id="test-target"]'))
        .borderRadius === "11px",
  );
  // Storage failure is visible and must leave the draft intact.
  await fill("全局圆角", "31px");
  await page.evaluate(() => {
    window.originalSet = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "tavern_vault_user_saved_palettes")
        throw new DOMException("quota", "QuotaExceededError");
      return window.originalSet.call(this, key, value);
    };
  });
  await click("应用并保存");
  await page.waitForFunction(() =>
    document.querySelector('[aria-label="外观草稿操作"] [role=alert]'),
  );
  assert.equal(
    await page.$eval('[aria-label="全局圆角"]', (el) => el.value),
    "31px",
  );
  await page.evaluate(() => (Storage.prototype.setItem = window.originalSet));
  // AI generation and loading are previews, never implicit library writes.
  const beforeAI = await page.evaluate(() =>
    localStorage.getItem("tavern_vault_user_saved_palettes"),
  );
  await page.evaluate(() => {
    localStorage.setItem(
      "tavern_vault_default_api_url",
      "https://api.fixture.test/v1",
    );
    const original = window.fetch;
    window.fetch = (url, init) =>
      String(url).startsWith("https://api.fixture.test")
        ? Promise.resolve(
            new Response(
              JSON.stringify({
                choices: [
                  {
                    message: {
                      content: JSON.stringify({
                        accent: "#123456",
                        bgPaper: "#ffffff",
                        text: "#18181b",
                        line: "#d4d4d8",
                      }),
                    },
                  },
                ],
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            ),
          )
        : original(url, init);
  });
  await fill("描述配色", "银蓝色");
  await click("生成配色");
  await page.waitForSelector('[aria-label="AI 配色草稿"]');
  assert.equal(
    await page.evaluate(() =>
      localStorage.getItem("tavern_vault_user_saved_palettes"),
    ),
    beforeAI,
  );
  await click("载入外观草稿");
  await page.waitForFunction(
    () => document.querySelector('[aria-label="全局圆角"]').value === "",
  );
  assert.equal(
    await page.evaluate(() =>
      localStorage.getItem("tavern_vault_user_saved_palettes"),
    ),
    beforeAI,
  );
  for (const width of [390, 768, 1440]) {
    await page.setViewport({ width, height: 900 });
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
  }
  for (const columns of [3, 4, 5]) {
    await page.select('[aria-label="预览列数"]', String(columns));
    await previewFrame.waitForFunction(
      (columns) =>
        document
          .querySelector("[data-view-mode]")
          ?.getAttribute("data-view-mode") === `grid-${columns}`,
      {},
      columns,
    );
    const count = await previewFrame.evaluate(
      () =>
        getComputedStyle(
          document.querySelector("[data-view-mode]"),
        ).gridTemplateColumns.split(" ").length,
    );
    assert.equal(count, columns);
  }
  await page.setViewport({ width: 390, height: 844 });
  await page.evaluate(() => window.openInspect());
  await page.waitForFunction(() =>
    document
      .querySelector("[data-appearance-inspector]")
      .shadowRoot.querySelector("section"),
  );
  await click("展开", true);
  assert.equal(
    await page.evaluate(() => {
      const panel = document
        .querySelector("[data-appearance-inspector]")
        .shadowRoot.querySelector("section")
        .getBoundingClientRect();
      return (
        panel.left >= 0 &&
        panel.right <= innerWidth &&
        panel.bottom <= innerHeight + 1 &&
        panel.top >= 0
      );
    }),
    true,
  );
  await click("取消修改", true);
  await page.screenshot({ path: "/tmp/appearance-workbench-mobile.png" });
  await page.evaluate(() =>
    window.setData((prev) => ({
      ...prev,
      customOverrides: {
        ...prev.customOverrides,
        "app-sidebar": { color: "red" },
      },
    })),
  );
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
  assert.equal(
    await page.evaluate(
      () =>
        !!document
          .querySelector("[data-appearance-inspector]")
          .shadowRoot.querySelector(".rescue"),
    ),
    false,
  );
  await page.$eval('[data-design-id="app-sidebar"]', (el) =>
    el.removeAttribute("inert"),
  );
  await page.waitForFunction(
    () =>
      !!document
        .querySelector("[data-appearance-inspector]")
        .shadowRoot.querySelector(".rescue"),
  );
  assert.deepEqual(errors, []);
  console.log(
    "PASS appearance: immutable isolated inspector drafts, undo/redo, CSS parsing/validation, scope count, cancel/apply/reload, hidden-app recovery, real-component iframe preview, save/cancel, v2 import review/copy, secret exclusion, quota recovery, fixed columns and mobile/tablet/desktop layout.",
  );
} catch (error) {
  console.error("Browser errors:", errors);
  console.error(
    await page?.evaluate(() =>
      document
        .querySelector("[data-appearance-inspector]")
        ?.shadowRoot?.textContent.slice(-1800),
    ),
  );
  throw error;
} finally {
  await browser?.close();
  await vite.close();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}
