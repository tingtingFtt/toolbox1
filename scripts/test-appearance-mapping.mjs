import assert from "node:assert/strict";
import http from "node:http";
import { readFile, readdir } from "node:fs/promises";
import ts from "typescript";
import { createServer } from "vite";
import puppeteer from "puppeteer";
// Production native buttons must declare a role. Shared BaseButton supplies data-variant.
async function audit(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const file = dir + "/" + entry.name;
    if (entry.isDirectory()) {
      await audit(file);
      continue;
    }
    if (!file.endsWith(".tsx") || file.endsWith("/BaseButton.tsx")) continue;
    const source = await readFile(file, "utf8"),
      tree = ts.createSourceFile(file, source, 99, true, ts.ScriptKind.TSX);
    function visit(node) {
      if (
        (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
        node.tagName.getText(tree) === "button"
      )
        assert.ok(
          node.attributes.properties.some(
            (a) => a.name?.getText(tree) === "data-ui-action",
          ),
          `${file}: native button missing role`,
        );
      ts.forEachChild(node, visit);
    }
    visit(tree);
  }
}
await audit("src");
const entry = `
import React,{useState,useEffect} from 'react';import {createRoot} from 'react-dom/client';
import {Header} from '/src/components/layout/Header.tsx';import {Sidebar} from '/src/components/layout/Sidebar.tsx';
import {BaseButton} from '/src/components/ui/BaseButton.tsx';import {ActionButton} from '/src/components/ui/ActionButton.tsx';
import {BaseCard} from '/src/components/ui/BaseCard.tsx';import {BaseInput} from '/src/components/ui/BaseInput.tsx';import {BaseBadge} from '/src/components/ui/BaseBadge.tsx';
import {CustomSelect} from '/src/components/ui/CustomSelect.tsx';import {DetailPanel} from '/src/components/ui/DetailChrome.tsx';import {LiveThemePreview} from '/src/components/theme/LiveThemePreview.tsx';import {DynamicStyleEngine} from '/src/components/ui/DynamicStyleEngine.tsx';
import {applyCustomPaletteCss,clearCustomCssOverrides} from '/src/utils/themeCustomizer.ts';import {cloneStyles} from '/src/utils/appearanceStyles.ts';import {THEME_FIELD_TARGETS} from '/src/utils/appearanceTargets.ts';import '/src/index.css';
document.documentElement.classList.add('theme-flat','mapping-test');const css=document.createElement('style');css.textContent='.mapping-test *{transition:none!important;animation:none!important}';document.head.append(css);
document.documentElement.dataset.theme='jinsha';document.body.dataset.theme='jinsha';window.clearTheme=clearCustomCssOverrides;window.clone=cloneStyles;window.fields=THEME_FIELD_TARGETS;
function App(){const [palette,setPalette]=useState({accent:'#146379',bgPaper:'#fafbfc',text:'#333444',line:'#778899'}),[overrides,setOverrides]=useState({}),[sidebar,setSidebar]=useState(false),[menu,setMenu]=useState(false);window.setPalette=setPalette;window.override=setOverrides;window.palette=palette;useEffect(()=>{applyCustomPaletteCss(palette);window.applied=palette;},[palette]);const noop=()=>{};
return <><DynamicStyleEngine overrides={overrides}/><div id="app-root-container" className="app-shell-root"><Header currentPage="st-cards" setCurrentPage={noop} setSidebarOpen={setSidebar} setShowThemeMenu={setMenu} showThemeMenu={menu} handleDrawRandomCard={noop}/><Sidebar sidebarOpen={sidebar} setSidebarOpen={setSidebar} currentPage="st-cards" setCurrentPage={noop} importBackupInputRef={{current:null}} setBigDataExportInitialScope={noop} setIsBigDataExportModalOpen={noop}/>
<section className="flex gap-2 flex-wrap p-4">{['primary','secondary','danger','ghost','outline'].map(kind=><BaseButton key={kind} variant={kind} designId={'mapping-'+kind}>{kind}</BaseButton>)}<BaseButton disabled variant="primary" designId="mapping-disabled">disabled</BaseButton><button data-ui-action="primary" data-design-id="mapping-native">native primary</button><ActionButton action="delete" designId="mapping-action">delete action</ActionButton></section>
<BaseCard designId="mapping-outer">outer<BaseCard nested designId="mapping-inner">inner</BaseCard></BaseCard><div data-design-id="mapping-decoy" className="bg-white border border-zinc-200">not a card</div>
<DetailPanel data-design-id="card-detail-modal-panel" style={{height:160}}>detail</DetailPanel><div className="p-4"><BaseInput designId="mapping-input"/><textarea data-design-id="mapping-textarea"/><select data-design-id="mapping-select"><option>native select</option></select><input type="checkbox" data-design-id="mapping-checkbox"/><BaseBadge designId="mapping-badge">badge</BaseBadge><CustomSelect value="a" onChange={noop} options={[{value:'a',label:'映射下拉 A'},{value:'b',label:'映射下拉 B'}]}/></div>
<main id="app-content" className="min-h-screen"><div className="theme-gradient-panel" data-design-id="mapping-gradient-panel">panel</div><div className="custom-gradient-bg" data-design-id="mapping-readonly">read only</div></main><LiveThemePreview draft={palette} componentOverrides={overrides}/></div></>;}
createRoot(document.getElementById('root')).render(<App/>);window.ready=true;
`;
const vite = await createServer({
  plugins: [
    {
      name: "mapping-fixture",
      resolveId(id) {
        if (id === "/__mapping__.tsx") return id;
      },
      load(id) {
        if (id === "/__mapping__.tsx") return entry;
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
      '<div id="root"></div><script type="module" src="/__mapping__.tsx"></script>',
    ),
  );
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
let browser, page;
const errors = [];
const palette = {
  accent: "#146379",
  bgPaper: "#fafbfc",
  text: "#333444",
  line: "#778899",
  headerBg: "#112233",
  headerText: "#eeddcc",
  headerBorder: "#123456",
  headerBorderWidth: "4px",
  headerBorderSides: "bottom",
  sidebarBg: "#223344",
  sidebarText: "#ddeeff",
  sidebarBorder: "#234567",
  sidebarBorderWidth: "3px",
  sidebarBorderSides: "right",
  cardBg: "#11aa88",
  cardInnerBg: "#88aa11",
  cardBorder: "#347856",
  cardBorderWidth: "2px",
  cardBorderSides: "all",
  modalBg: "#345678",
  modalBorder: "#987654",
  modalBorderWidth: "2px",
  modalBorderSides: "all",
  btnPrimaryBg: "#0044aa",
  btnPrimaryHover: "#0055bb",
  btnPrimaryText: "#fdfef0",
  btnPrimaryBorder: "#cc1122",
  btnSecondaryBg: "#deabcd",
  btnSecondaryHover: "#eadcba",
  btnSecondaryText: "#543210",
  btnSecondaryBorder: "#654321",
  btnDangerBg: "#991122",
  btnDangerHover: "#aa2233",
  btnDangerText: "#fafafa",
  inputBg: "#f4f5f6",
  inputText: "#123435",
  inputBorder: "#7799bb",
  inputFocus: "#ff9900",
  badgeBg: "#aa44bb",
  badgeText: "#ffeecc",
  radius: "13px",
  density: "comfortable",
};
const rgb = (hex) =>
  "rgb(" +
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ") +
  ")";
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
  await page.setViewport({ width: 1440, height: 1000 });
  await page.setRequestInterception(true);
  page.on("request", (req) => {
    const url = req.url();
    return url.startsWith("http://127.0.0.1:") ||
      url.startsWith("data:") ||
      url.startsWith("blob:")
      ? req.continue()
      : req.abort();
  });
  await page.goto("http://127.0.0.1:" + server.address().port + "/audit");
  await page.waitForFunction(() => window.ready && window.applied);
  await page.evaluate((p) => window.setPalette(p), palette);
  await page.waitForFunction(() => window.applied.headerBg === "#112233");
  const prop = (id, key) =>
    page.$eval(
      '[data-design-id="' + id + '"]',
      (el, key) => getComputedStyle(el)[key],
      key,
    );
  const checks = [
    ["app-header", "backgroundColor", "headerBg"],
    ["header-page-title", "color", "headerText"],
    ["header-menu-btn", "color", "headerText"],
    ["app-sidebar", "backgroundColor", "sidebarBg"],
    ["sidebar-toolbox-title", "color", "sidebarText"],
    ["mapping-outer", "backgroundColor", "cardBg"],
    ["mapping-inner", "backgroundColor", "cardInnerBg"],
    ["card-detail-modal-panel", "backgroundColor", "modalBg"],
    ["mapping-badge", "backgroundColor", "badgeBg"],
    ["mapping-badge", "color", "badgeText"],
    ["mapping-input", "backgroundColor", "inputBg"],
    ["mapping-input", "color", "inputText"],
    ["mapping-input", "borderTopColor", "inputBorder"],
    ["mapping-textarea", "backgroundColor", "inputBg"],
    ["mapping-select", "backgroundColor", "inputBg"],
  ];
  await page.waitForFunction(
    (checks) =>
      checks.every(
        ([id, key, color]) =>
          getComputedStyle(
            document.querySelector('[data-design-id="' + id + '"]'),
          )[key] === color,
      ),
    {},
    checks.map(([id, key, field]) => [id, key, rgb(palette[field])]),
  );
  for (const [id, key, field] of checks)
    assert.equal(await prop(id, key), rgb(palette[field]), id + " " + field);
  assert.equal(await prop("app-header", "borderBottomWidth"), "4px");
  assert.equal(await prop("app-header", "borderTopWidth"), "0px");
  assert.equal(await prop("app-sidebar", "borderRightWidth"), "3px");
  assert.equal(await prop("app-sidebar", "borderLeftWidth"), "0px");
  for (const kind of ["primary", "secondary", "danger"]) {
    for (const [property, suffix] of [
      ["backgroundColor", "Bg"],
      ["color", "Text"],
    ])
      assert.equal(
        await prop("mapping-" + kind, property),
        rgb(palette["btn" + kind[0].toUpperCase() + kind.slice(1) + suffix]),
      );
    await page.hover('[data-design-id="mapping-' + kind + '"]');
    await page.waitForFunction(
      (kind, color) =>
        getComputedStyle(
          document.querySelector('[data-design-id="mapping-' + kind + '"]'),
        ).backgroundColor === color,
      {},
      kind,
      rgb(palette["btn" + kind[0].toUpperCase() + kind.slice(1) + "Hover"]),
    );
    assert.equal(
      await prop("mapping-" + kind, "backgroundColor"),
      rgb(palette["btn" + kind[0].toUpperCase() + kind.slice(1) + "Hover"]),
    );
  }
  assert.equal(
    await prop("mapping-primary", "borderTopColor"),
    rgb(palette.btnPrimaryBorder),
  );
  assert.equal(
    await prop("mapping-native", "backgroundColor"),
    rgb(palette.btnPrimaryBg),
  );
  assert.equal(
    await prop("mapping-action", "backgroundColor"),
    rgb(palette.btnDangerBg),
  );
  await page.hover('[data-design-id="mapping-disabled"]');
  assert.equal(
    await prop("mapping-disabled", "backgroundColor"),
    rgb(palette.btnPrimaryBg),
  );
  assert.notEqual(
    await prop("mapping-decoy", "backgroundColor"),
    rgb(palette.cardBg),
  );
  assert.notEqual(
    await prop("mapping-checkbox", "backgroundColor"),
    rgb(palette.inputBg),
  );
  await page.focus('[data-design-id="mapping-input"]');
  await page.waitForFunction(
    (color) =>
      getComputedStyle(
        document.querySelector('[data-design-id="mapping-input"]'),
      ).borderTopColor === color,
    {},
    rgb(palette.inputFocus),
  );
  assert.equal(
    await prop("mapping-input", "borderTopColor"),
    rgb(palette.inputFocus),
  );
  assert.equal(
    await page.$eval(
      '[data-ui-control="select"]',
      (el) => getComputedStyle(el).backgroundColor,
    ),
    rgb(palette.inputBg),
  );
  assert.equal(
    await page.$eval(
      '[data-ui-control="select"]',
      (el) => getComputedStyle(el).color,
    ),
    rgb(palette.inputText),
  );
  await page.click('[data-ui-control="select"]');
  await page.waitForSelector('[data-design-id="customselect-surface-0"]');
  assert.equal(
    await prop("customselect-surface-0", "backgroundColor"),
    rgb(palette.modalBg),
  );
  assert.equal(
    await page.$eval(
      '[data-design-id="customselect-surface-0"]',
      (el) => !!el.closest("[data-appearance-portal]"),
    ),
    true,
  );
  await page.click('[data-design-id="mapping-outer"]');
  const frame = await (
    await page.$('iframe[title="外观预览画布"]')
  ).contentFrame();
  await frame.waitForSelector('[data-design-id="app-header"]');
  await frame.waitForFunction(
    () =>
      getComputedStyle(document.querySelector('[data-design-id="app-header"]'))
        .backgroundColor === "rgb(17, 34, 51)",
  );
  for (const [id, key] of [
    ["app-header", "backgroundColor"],
    ["header-page-title", "color"],
    ["header-menu-btn", "color"],
    ["app-sidebar", "backgroundColor"],
    ["sidebar-toolbox-title", "color"],
  ])
    assert.equal(
      await frame.$eval(
        '[data-design-id="' + id + '"]',
        (el, key) => getComputedStyle(el)[key],
        key,
      ),
      await prop(id, key),
      "preview/live " + id,
    );
  assert.equal(
    await frame.$eval('[data-design-id="app-header"]', (el) =>
      el.classList.contains("app-header"),
    ),
    false,
  );
  // Legacy component IDs resolve to current targets; local edits beat both default and hover themes.
  await page.evaluate(() =>
    window.override({
      "header-bar": { backgroundColor: "#aabbcc", color: "#bbccdd" },
      "mapping-primary": { backgroundColor: "#aaccff" },
    }),
  );
  await page.waitForFunction(
    () =>
      getComputedStyle(document.querySelector('[data-design-id="app-header"]'))
        .backgroundColor === "rgb(170, 187, 204)",
  );
  assert.equal(await prop("header-page-title", "color"), rgb("#bbccdd"));
  await page.hover('[data-design-id="mapping-primary"]');
  await page.waitForFunction(
    () =>
      getComputedStyle(
        document.querySelector('[data-design-id="mapping-primary"]'),
      ).backgroundColor === "rgb(170, 204, 255)",
  );
  assert.equal(
    await prop("mapping-primary", "backgroundColor"),
    rgb("#aaccff"),
  );
  await page.evaluate(() => window.override({}));
  await page.evaluate(
    (p) =>
      window.setPalette({
        ...p,
        headerBorderSides: "none",
        sidebarBorderSides: "all",
        sidebarBorder: undefined,
        sidebarBorderWidth: "4px",
      }),
    palette,
  );
  await page.waitForFunction(() => window.applied.headerBorderSides === "none");
  assert.equal(await prop("app-header", "borderBottomWidth"), "0px");
  assert.equal(await prop("app-sidebar", "borderTopWidth"), "4px");
  assert.equal(await prop("app-sidebar", "borderTopColor"), rgb(palette.line));
  // Production paints backgrounds on #root, the app shell and the scrolling page.
  // Checking only body misses the opaque built-in gradient covering the custom theme.
  const pageBackgrounds = () =>
    page.evaluate(() =>
      ["#root", "#app-root-container", "#app-content"].map((selector) => {
        const style = getComputedStyle(document.querySelector(selector));
        return [selector, style.backgroundColor, style.backgroundImage];
      }),
    );
  assert.deepEqual(
    await pageBackgrounds(),
    [
      ["#root", "rgba(0, 0, 0, 0)", "none"],
      ["#app-root-container", "rgba(0, 0, 0, 0)", "none"],
      ["#app-content", "rgba(0, 0, 0, 0)", "none"],
    ],
    "built-in theme must not cover the custom page background",
  );
  assert.equal(await prop("mapping-gradient-panel", "backgroundImage"), "none");
  assert.equal(await prop("mapping-readonly", "backgroundImage"), "none");
  await page.evaluate(
    (p) =>
      window.setPalette({
        ...p,
        bgType: "gradient",
        bgGradient: "linear-gradient(120deg, #ddffee 0%, #bbddcc 100%)",
      }),
    palette,
  );
  await page.waitForFunction(() => window.applied.bgType === "gradient");
  const gradientCss = await page.evaluate(
    () => getComputedStyle(document.body).backgroundImage,
  );
  assert.ok(
    gradientCss.includes("120deg") &&
      gradientCss.includes("rgb(221, 255, 238)"),
  );
  assert.equal(
    await prop("mapping-gradient-panel", "backgroundImage"),
    gradientCss,
  );
  assert.equal(await prop("mapping-readonly", "backgroundImage"), gradientCss);
  await frame.waitForFunction(() =>
    getComputedStyle(document.body).backgroundImage.includes("120deg"),
  );
  assert.equal(
    await frame.evaluate(() => getComputedStyle(document.body).backgroundImage),
    gradientCss,
  );
  // Switching the built-in style must not restore its background over the active custom theme.
  for (const theme of ["wulan", "jinsha", "shilu"]) {
    await page.evaluate((theme) => {
      document.documentElement.dataset.theme = theme;
      document.body.dataset.theme = theme;
    }, theme);
    assert.equal(
      await page.evaluate(
        () => getComputedStyle(document.body).backgroundImage,
      ),
      gradientCss,
    );
    assert.ok(
      (await pageBackgrounds()).every(
        ([, color, image]) => color === "rgba(0, 0, 0, 0)" && image === "none",
      ),
    );
  }
  // An image is painted once: fit, blur and opacity must remain effective.
  await page.evaluate(
    (p) =>
      window.setPalette({
        ...p,
        bgType: "image",
        bgImage:
          'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg"/%3E',
        bgImageFit: "tile",
        bgImageOpacity: 0.25,
        bgImageBlur: 3,
      }),
    palette,
  );
  await page.waitForSelector("#custom-theme-bg-layer");
  assert.deepEqual(
    await page.$eval("#custom-theme-bg-layer", (el) => ({
      opacity: el.style.opacity,
      fit: el.style.backgroundSize,
      repeat: el.style.backgroundRepeat,
      filter: el.style.filter,
    })),
    { opacity: "0.25", fit: "auto", repeat: "repeat", filter: "blur(3px)" },
  );
  assert.equal(
    await page.evaluate(() => getComputedStyle(document.body).backgroundImage),
    "none",
  );
  assert.ok(
    (await pageBackgrounds()).every(
      ([, color, image]) => color === "rgba(0, 0, 0, 0)" && image === "none",
    ),
    "image layer must not be covered by an opaque app root",
  );
  assert.equal(await prop("mapping-gradient-panel", "backgroundImage"), "none");
  // Removing a custom theme restores the built-in gradient without changing saved palettes.
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "jinsha";
    document.body.dataset.theme = "jinsha";
    window.clearTheme();
  });
  assert.equal(await page.$("#custom-theme-bg-layer"), null);
  assert.ok((await pageBackgrounds())[0][2].includes("radial-gradient"));
  assert.deepEqual(errors, []);
  console.log(
    "PASS complete appearance target contract: declared native roles; real Header/Sidebar parity; every surface, primary/secondary/danger background/text/border/hover; disabled, inputs/focus, badges, body portals, legacy IDs, local override priority, independent border sides/width and image fit/opacity/blur.",
  );
} catch (error) {
  console.error("page errors", errors);
  throw error;
} finally {
  await browser?.close();
  await vite.close();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}
