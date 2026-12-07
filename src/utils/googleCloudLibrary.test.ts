import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acceptGoogleDriveToken, GOOGLE_DRIVE_SCOPE, GOOGLE_LIBRARY_SCOPE, disconnectGoogleDrive } from './googleDriveAuth';
import { GoogleCloudLibrary, withCloudLibraryLock } from './googleCloudLibrary';
import { buildCloudPackage, encodeCloudPackage, decodeCloudPackage, mergeCloudPackages, validateCloudPackage } from './googleCloudPackage';
import { configureGoogleAutoSync, GOOGLE_AUTO_INTERVAL, readGoogleAutoSync, runGoogleAutoSync } from './googleCloudScheduler';
const scopes = `${GOOGLE_DRIVE_SCOPE} ${GOOGLE_LIBRARY_SCOPE}`;
const card = (id: string, name = '角色', extra: any = {}) => ({ id, name, fileName: 'role.json', fileType: 'json', version: 'v2', author: '', authorManual: false, coverImage: null, rawData: { data: { name, description: '正文' } }, ...extra });
const data = (cards: any[] = []) => ({ cards, groups: [], userPersonas: [] });
const client = 'cloud-test';
function fakeDrive() {
  const files: any[] = []; let seq = 0, mediaWrites = 0, failPage = false, account = 'user-A', delay: (() => Promise<void>) | undefined;
  const fetch = async (input: any, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(input));
    if (typeof init.body === 'string' && new Headers(init.headers).get('Content-Type') === 'application/json') { for (const [key, value] of Object.entries(JSON.parse(init.body).appProperties || {})) assert.ok(new TextEncoder().encode(key + value).length <= 124, 'Drive property UTF-8 limit: ' + key); }
    if (delay) { const fn = delay; delay = undefined; await fn(); }
    if (url.pathname === '/drive/v3/about') return Response.json({ user: { permissionId: account } });
    if (url.searchParams.get('uploadType') === 'resumable') {
      const meta = JSON.parse(String(init.body)); let file = files.find(x => url.pathname.endsWith('/' + x.id));
      if (!file) { file = { id: 'f' + ++seq, mimeType: 'application/zip', ...meta }; files.push(file); }
      else Object.assign(file, meta);
      return new Response(null, { headers: { Location: `https://www.googleapis.com/session/${file.id}` } });
    }
    if (url.pathname.startsWith('/session/')) {
      const file = files.find(x => url.pathname.endsWith('/' + x.id)); file.bytes = await (init.body as Blob).arrayBuffer(); file.size = String(file.bytes.byteLength); mediaWrites++; return Response.json({ id: file.id });
    }
    if (url.pathname === '/drive/v3/files') {
      if (init.method === 'POST') { const file = { id: 'f' + ++seq, ...JSON.parse(String(init.body)) }; files.push(file); return Response.json(file); }
      assert.equal(url.searchParams.get('spaces'), 'drive');
      const q = url.searchParams.get('q')!, ns = /key='toolboxVault' and value='([^']+)'/.exec(q)?.[1], name = /name='([^']+)'/.exec(q)?.[1], parent = /'([^']+)' in parents/.exec(q)?.[1];
      const found = files.filter(x => (!ns || x.appProperties?.toolboxVault === ns) && (!name || x.name === name) && (!parent || x.parents?.includes(parent)) && (!q.includes("mimeType='") || x.mimeType === 'application/vnd.google-apps.folder'));
      const offset = Number(url.searchParams.get('pageToken') || 0);
      if (failPage && offset) return new Response('', { status: 500 });
      return Response.json({ files: found.slice(offset, offset + 2), ...(offset + 2 < found.length ? { nextPageToken: String(offset + 2) } : {}) });
    }
    const file = files.find(x => url.pathname.endsWith('/' + x.id)); if (!file) return new Response('', { status: 404 });
    if (init.method === 'DELETE') { files.splice(files.indexOf(file), 1); return new Response(null, { status: 204 }); }
    if (init.method === 'PATCH') {
      Object.assign(file, JSON.parse(String(init.body)));
      if (url.searchParams.has('addParents')) file.parents = [url.searchParams.get('addParents')];
      return Response.json(file);
    }
    if (url.searchParams.get('alt') === 'media') return new Response(file.bytes);
    return Response.json(file);
  };
  return { fetch, files, writes: () => mediaWrites, setAccount: (x: string) => { account = x; }, failPagination: () => { failPage = true; }, pause: (fn: () => Promise<void>) => { delay = fn; } };
}

test('visible Drive library: incremental update, true-content hash, moves, pagination, backup, download integrity, namespace and deletion', async () => {
  const original = globalThis.fetch, drive = fakeDrive(); globalThis.fetch = drive.fetch;
  acceptGoogleDriveToken(client, 'token-A', 3600, scopes);
  try {
    const service = new GoogleCloudLibrary({ clientId: client, rootPath: 'toolbox1' });
    const input = data([card('a', 'A', { group: '一级 / 二级', category: '测试' }), card('b', '中文很长的角色名'.repeat(15), { group: '嵌套中文分类'.repeat(20) })]);
    assert.equal((await service.sync(input)).uploaded, 2);
    const firstWrites = drive.writes(); await new Promise(resolve => setTimeout(resolve, 1100));
    const second = await service.sync(input); assert.equal(second.skipped, 2); assert.equal(drive.writes(), firstWrites);
    input.cards[0].group = '新分类'; assert.equal((await service.sync(input)).moved, 1);
    input.cards[0].rawData.data.description = '变更后的正文'; assert.equal((await service.sync(input)).uploaded, 1);
    await service.upload(input, 'backup');
    const all = await service.list(), remoteCards = all.filter(x => x.appProperties?.kind === 'card'); assert.equal(remoteCards.length, 2);
    assert.ok(all.some(x => x.appProperties?.kind === 'backup'));
    assert.equal((await service.read(remoteCards.find(x => x.appProperties?.sourceId === 'a')!.id)).data.cards[0].rawData.data.description, '变更后的正文');
    const other = new GoogleCloudLibrary({ clientId: client, rootPath: 'separate' }); assert.equal((await other.list()).length, 0);
    await assert.rejects(other.delete(remoteCards[0].id), /不存在/);
    drive.files.find(x => x.id === remoteCards[0].id).bytes = new TextEncoder().encode('corrupted').buffer;
    await assert.rejects(service.read(remoteCards[0].id), /校验失败/);
    await service.delete(remoteCards[0].id); assert.equal((await service.list()).filter(x => x.appProperties?.kind === 'card').length, 1);
    drive.failPagination(); await assert.rejects(service.list(), /HTTP 500/);
  } finally { globalThis.fetch = original; disconnectGoogleDrive(client); }
});

test('package portability, sensitive settings exclusion, copy binding remapping, ambiguous names and safe merge', async () => {
  const input: any = { ...data([card('a', '同名', { boundWorldBooks: ['w'], defaultUserPersonaId: 'p', resourceNotes: [{ id: 'n', text: 'memo', attachments: [{ id: 'at', name: '原附件.txt', type: 'text/plain', size: 5, dataUrl: 'data:text/plain;base64,aGVsbG8=' }] }] })]), stWorldBooks: [{ id: 'w', name: '世界书', entries: [{ content: '完整正文' }] }], userPersonas: [{ id: 'p', name: '人设', category: '测试', fileData: 'data:image/png;base64,YQ==' }], chatLogs: [{ id: 'ch', title: '聊天', sourceCardId: 'a', userPersonaId: 'p', messages: [{ mes: '最新聊天' }] }], apis: [{ id: 'secret', key: 'SECRET' }], activeApi: 'SECRET', groups: ['目录'] };
  const pkg = await buildCloudPackage(input, 'card', 'a');
  assert.ok(!JSON.stringify(pkg).includes('SECRET')); assert.equal(pkg.data.stWorldBooks[0].entries[0].content, '完整正文');
  assert.equal(pkg.data.cards[0].resourceNotes[0].attachments[0].dataUrl, 'data:text/plain;base64,aGVsbG8=');
  const decoded = await decodeCloudPackage(encodeCloudPackage(pkg)); assert.equal(decoded.data.chatLogs[0].messages[0].mes, '最新聊天');
  const copied = mergeCloudPackages(data(), [pkg], true); const c = copied.cards[0];
  assert.notEqual(c.id, 'a'); assert.equal(c.boundWorldBooks![0], copied.stWorldBooks![0].id); assert.equal(c.defaultUserPersonaId, copied.userPersonas![0].id); assert.equal(copied.chatLogs![0].sourceCardId, c.id);
  const existing = data([card('local', '同名'), card('unrelated', '保留')]);
  const merged = mergeCloudPackages(existing, [pkg]); assert.equal(merged.cards.length, 2); assert.equal(merged.cards[0].id, 'local'); assert.equal(merged.cards[0].versions!.length, 1); assert.equal(merged.chatLogs![0].sourceCardId, 'local');
  assert.equal(existing.cards[0].versions, undefined);
  assert.throws(() => mergeCloudPackages(data([card('local', '同名')]), [{ ...pkg, data: { cards: [card('x', '同名'), card('y', '同名')] } }]), /多个云端项目/);
  assert.throws(() => mergeCloudPackages(data([card('x'), card('y')]), [{ ...pkg, data: { cards: [card('z')] } }]), /多个同名/);
  assert.throws(() => validateCloudPackage({ ...pkg, data: { apis: [{ id: 'bad' }] } }), /不支持/);
  await assert.rejects(buildCloudPackage({ ...input, stWorldBooks: [] }, 'card', 'a'), /资源缺失/);
});

test('account switch and logout reject in-flight results; missing file scope cannot access visible library', async () => {
  const original = globalThis.fetch, drive = fakeDrive(); globalThis.fetch = drive.fetch;
  acceptGoogleDriveToken(client, 'token-A', 3600, scopes);
  try {
    const service = new GoogleCloudLibrary({ clientId: client, rootPath: 'test' });
    let release!: () => void; drive.pause(() => new Promise(resolve => { release = resolve; }));
    const result = service.accountId(); await new Promise(resolve => setTimeout(resolve, 0));
    acceptGoogleDriveToken(client, 'token-B', 3600, scopes); release(); await assert.rejects(result, /已变化/);
    disconnectGoogleDrive(client); assert.throws(() => service.assertSession(), /尚未连接/);
    acceptGoogleDriveToken(client, 'token-appdata-only', 3600, GOOGLE_DRIVE_SCOPE); assert.throws(() => new GoogleCloudLibrary({ clientId: client, rootPath: 'test' }), /文件权限/);
  } finally { globalThis.fetch = original; disconnectGoogleDrive(client); }
});

test('30 minute scheduler is opt-in, binds account, prevents overlapping jobs and preserves local data', async () => {
  const original = globalThis.fetch, drive = fakeDrive(), memory = new Map<string, string>(); globalThis.fetch = drive.fetch;
  (globalThis as any).localStorage = { getItem: (k: string) => memory.get(k) || null, setItem: (k: string, v: string) => memory.set(k, v) };
  acceptGoogleDriveToken(client, 'token-A', 3600, scopes);
  try {
    let input = data([card('a')]); await runGoogleAutoSync(() => input, Date.now() + GOOGLE_AUTO_INTERVAL); assert.equal(drive.writes(), 0);
    await configureGoogleAutoSync({ clientId: client, rootPath: 'scheduler' }, true, 'cloud_library');
    const cfg = readGoogleAutoSync()!; await runGoogleAutoSync(() => input, cfg.nextAt - 1); assert.equal(drive.writes(), 0);
    await runGoogleAutoSync(() => input, cfg.nextAt); assert.equal(drive.writes(), 1);
    input = data([card('new')]); drive.setAccount('user-B');
    await runGoogleAutoSync(() => input, readGoogleAutoSync()!.nextAt); assert.equal(drive.writes(), 1); assert.equal(input.cards[0].id, 'new');
    await configureGoogleAutoSync({ clientId: client, rootPath: 'scheduler' }, false, 'zip');
    assert.equal(readGoogleAutoSync()!.enabled, false);
    await withCloudLibraryLock(async () => { await assert.rejects(withCloudLibraryLock(async () => {}), /其他任务/); });
  } finally { globalThis.fetch = original; delete (globalThis as any).localStorage; disconnectGoogleDrive(client); }
});

test('conflicting portable packages never silently choose an input order; backup restore accepts one archive', () => {
  const pkg = (description: string, kind: 'card' | 'backup' = 'card'): any => ({ format: 'toolbox1-cloud', version: 1, kind, sourceId: 'a', name: '来源', taxonomies: {}, data: { cards: [card('a', '角色', { updatedAt: description === 'new' ? 20 : 10, rawData: { data: { description } } })] } });
  const original = data([card('local', '本地保留')]), before = JSON.stringify(original);
  for (const input of [[pkg('new'), pkg('old')], [pkg('old'), pkg('new')]]) assert.throws(() => mergeCloudPackages(original, input), /云端资料冲突/);
  assert.equal(JSON.stringify(original), before);
  for (const copy of [true, false]) assert.throws(() => mergeCloudPackages(original, [pkg('new', 'backup'), pkg('old', 'backup')], copy), /一次只恢复一份/);
  const copies = mergeCloudPackages(data(), [pkg('new'), pkg('old')], true);
  assert.equal(copies.cards.length, 2); assert.notEqual(copies.cards[0].id, copies.cards[1].id);
  assert.deepEqual(copies.cards.map(x => x.rawData.data.description), ['new', 'old']);
  assert.equal(mergeCloudPackages(data(), [pkg('new'), pkg('new')]).cards.length, 1);
});

test('shared resources deduplicate independent of object key order; same-sized different bytes conflict', () => {
  const pkg = (id: string, bytes: string): any => ({ format: 'toolbox1-cloud', version: 1, kind: 'card', sourceId: id, name: id, taxonomies: {}, data: { cards: [card(id, id, { boundWorldBooks: ['shared'] })], stWorldBooks: [{ id: 'shared', name: '共同资源', entries: [{ content: '正文', extension: { a: 1, b: 2 } }], original: { __toolboxBinary: 'data:text/plain;base64,' + bytes } }] } });
  const a = pkg('a', 'YQ=='), b = pkg('b', 'YQ==');
  b.data.stWorldBooks[0].entries[0].extension = { b: 2, a: 1 };
  const merged = mergeCloudPackages(data(), [a, b]); assert.equal(merged.cards.length, 2); assert.equal(merged.stWorldBooks!.length, 1);
  const different = pkg('b', 'Yg=='); assert.throws(() => mergeCloudPackages(data(), [a, different]), /共同资源/);
  const copies = mergeCloudPackages(data(), [a, different], true); assert.equal(copies.stWorldBooks!.length, 2);
  assert.equal(copies.cards[0].boundWorldBooks![0], copies.stWorldBooks![0].id); assert.equal(copies.cards[1].boundWorldBooks![0], copies.stWorldBooks![1].id);
});
