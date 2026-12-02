import assert from 'node:assert/strict';
import http from 'node:http';
import { build } from 'esbuild';
import puppeteer from 'puppeteer';

// Exercise the actual components, IndexedDB persistence, isolated HTML, and Worker in Chromium.
const bundle = await build({
  stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import React, { useState } from 'react';
    import { createRoot } from 'react-dom/client';
    import { CardResourceCenter } from './src/components/reader/CardResourceCenter';
    import { CardCoverHistory } from './src/components/reader/CardCoverHistory';
    import { GreetingReader } from './src/components/reader/ResourceReader';
    import { reviseCardCover } from './src/utils/roleWorkspace';
    import { writeCollection, readCollection } from './src/utils/recordPersistence';
    import { hydrateCard } from './src/utils/largeCardStore';
    const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6SAAAAABJRU5ErkJggg==';
    const original = { id: 'c1', name: '角色', author: 'A', rawData: { first_mes: 'Hello' }, coverImage: image, boundRegexes: ['r1'], fileName: 'c.png', fileType: 'png', version: 'v2', authorManual: false };
    const changed = reviseCardCover(original, { coverImage: image + '#new' }, 'test');
    const initial = { cards: [changed], groups: [], userPersonas: [{ id: 'p1', name: '测试人设' }],
      stRegexScripts: [{ id: 'r1', rules: [{ findRegex: '/Hello/g', replaceString: '你好', placement: [2] }] }],
      chatLogs: [{ id: 'l1', title: '未关联聊天', characterName: '角色', userName: 'User', createdAt: 1, messageCount: 81, messages: Array.from({length: 81}, (_, i) => ({ mes: i === 0 ? 'Hello <b>world</b><script>parent.__unsafe = true</script>' : '消息 ' + i, name: i % 2 ? 'User' : '角色', is_user: !!(i % 2) })) }] };
    function App() {
      const [data, setData] = useState(initial);
      window.__data = data;
      window.__roundTrip = async () => {
        await writeCollection('role-test-cards', 'cards', data.cards);
        await writeCollection('role-test-chats', 'chatLogs', data.chatLogs);
        const { get } = await import('idb-keyval');
        const summaries = await readCollection('cards', await get('role-test-cards'));
        const cards = await Promise.all(summaries.map(hydrateCard));
        const chats = await readCollection('chatLogs', await get('role-test-chats'));
        return { cards, chats };
      };
      return <><CardResourceCenter card={data.cards[0]} appData={data} updateAppData={setData} requestDelete={(_, count, apply) => apply()} />
        <GreetingReader card={data.cards[0]} appData={data} greetings={['Hello', 'Second greeting']} />
        <CardCoverHistory card={data.cards[0]} onRestore={cover => setData(prev => ({...prev, cards: [reviseCardCover(prev.cards[0], {coverImage: cover}, '恢复')]}))} /></>;
    }
    createRoot(document.getElementById('root')).render(<App />);
  ` }, bundle: true, write: false, format: 'iife', minify: true, define: { 'process.env.NODE_ENV': '"production"' },
});
const js = bundle.outputFiles[0].text;
const server = http.createServer((req, res) => {
  res.setHeader('Content-Type', req.url === '/app.js' ? 'application/javascript' : 'text/html');
  res.end(req.url === '/app.js' ? js : '<!doctype html><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await puppeteer.launch({ executablePath: process.env.CHROME_BIN || await puppeteer.executablePath(), headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}`, { waitUntil: 'networkidle0' });
  const clickText = async (text) => {
    const handle = await page.evaluateHandle(text => [...document.querySelectorAll('button')].find(button => button.textContent.trim() === text), text);
    assert.ok(await handle.asElement(), `button ${text} exists`);
    await handle.asElement().click(); await handle.dispose();
  };
  await page.select('[aria-label="角色默认人设"]', 'p1');
  await page.type('[aria-label="角色备忘录内容"]', '保留原始设定，后续阅读使用');
  await clickText('新增备忘录');
  await page.click('summary');
  await clickText('关联');
  await page.waitForFunction(() => window.__data.chatLogs[0].sourceCardId === 'c1');
  await clickText('未关联聊天 · 81 条');
  await page.waitForSelector('[aria-label="聊天阅读器"]');
  assert.equal(await page.$$eval('[aria-label="聊天阅读器"] article', nodes => nodes.length), 40);
  assert.ok(await page.$eval('[aria-label="聊天阅读器"]', node => node.textContent.includes('测试人设')));
  await page.$eval('[aria-label="聊天阅读器"] input[type="checkbox"]', node => node.click());
  await page.waitForFunction(() => document.querySelector('[aria-label="聊天阅读器"] article')?.textContent.includes('你好'));
  await page.select('[aria-label="聊天显示方式"]', 'html');
  await page.waitForSelector('iframe');
  assert.equal(await page.$eval('iframe', node => node.getAttribute('sandbox')), '');
  assert.equal(await page.evaluate(() => window.__unsafe), undefined);
  await clickText('下一页');
  await page.waitForFunction(() => document.querySelector('[aria-label="聊天阅读器"]')?.textContent.includes('#41'));
  await page.type('[aria-label="搜索聊天内容"]', '消息 80');
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="聊天阅读器"] article').length === 1);
  assert.ok(await page.$eval('[aria-label="聊天阅读器"]', node => node.textContent.includes('#81')));
  await page.select('[aria-label="阅读篇目"]', '1');
  assert.ok(await page.$eval('[aria-label="开场白阅读器"]', node => node.textContent.includes('Second greeting')));
  await clickText('仅恢复卡面');
  await page.waitForFunction(() => window.__data.cards[0].versions.length === 2);
  const persisted = await page.evaluate(() => window.__roundTrip());
  assert.equal(persisted.cards[0].defaultUserPersonaId, 'p1');
  assert.equal(persisted.cards[0].resourceNotes[0].text, '保留原始设定，后续阅读使用');
  assert.equal(persisted.chats[0].sourceCardId, 'c1');
  assert.ok(persisted.chats[0].messages[0].mes.startsWith('Hello'));
  assert.equal(persisted.cards[0].versions.length, 2);
  assert.deepEqual(errors, []);
  console.log('PASS Chromium: explicit chat binding, persona, notes, 40-message pagination/search, minified Worker regex, isolated HTML, greeting selection, cover-only restore, and IndexedDB round-trip preserve originals');
} finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
