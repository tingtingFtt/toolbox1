import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acceptGoogleDriveToken, connectGoogleDrive, disconnectGoogleDrive, GOOGLE_DRIVE_SCOPE, googleDriveToken } from './googleDriveAuth';
import { drivePath, GoogleDriveAdapter } from './storageAdapters/googleDriveAdapter';
test('Google Drive adapter paginates, creates/updates, downloads, deletes and isolates spaces; 401 clears memory session', async () => {
  const oldWindow = (globalThis as any).window, oldFetch = globalThis.fetch;
  const files: { id: string; name: string; namespace: string; bytes?: ArrayBuffer }[] = []; let counter = 0, writes = 0, uploads = 0;
  (globalThis as any).window = { google: { accounts: { oauth2: { initTokenClient: (config: any) => ({ requestAccessToken: () => config.callback({ access_token: 'test-token', expires_in: 3600, scope: GOOGLE_DRIVE_SCOPE }) }) } } } };
  globalThis.fetch = async (input, init = {}) => {
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer test-token');
    const url = new URL(String(input));
    if (url.pathname === '/drive/v3/about') return Response.json({ user: { permissionId: 'account-1' } });
    if (url.searchParams.get('uploadType') === 'resumable') {
      uploads++; const meta = JSON.parse(String(init.body)); let entry = files.find(file => url.pathname.endsWith('/' + file.id));
      if (init.method === 'POST') { entry = { id: 'f' + ++counter, name: meta.name, namespace: meta.appProperties.vault }; files.push(entry); }
      assert.ok(entry); return new Response('', { headers: { Location: `https://www.googleapis.com/session/${entry.id}` } });
    }
    if (url.pathname.startsWith('/session/')) { const file = files.find(file => url.pathname.endsWith('/' + file.id))!; file.bytes = await (init.body as Blob).arrayBuffer(); writes++; return Response.json({ id: file.id }); }
    if (url.pathname === '/drive/v3/files') {
      assert.equal(url.searchParams.get('spaces'), 'appDataFolder');
      const q = url.searchParams.get('q')!; const root = /value='([^']+)'/.exec(q)![1]; const name = /and name = '([^']+)'/.exec(q)?.[1];
      const found = files.filter(file => file.namespace === root && (!name || file.name === name));
      const offset = Number(url.searchParams.get('pageToken') || 0);
      return Response.json({ files: found.slice(offset, offset + 1).map(file => ({ id: file.id, name: file.name, size: String(file.bytes?.byteLength || 0) })), ...(offset + 1 < found.length ? { nextPageToken: String(offset + 1) } : {}) });
    }
    const index = files.findIndex(file => url.pathname.endsWith('/' + file.id)); assert.ok(index >= 0);
    if (init.method === 'DELETE') { files.splice(index, 1); return new Response(null, { status: 204 }); }
    return new Response(files[index].bytes);
  };
  try {
    await connectGoogleDrive('client'); const adapter = new GoogleDriveAdapter({ clientId: 'client', rootPath: 'toolbox1' });
    await adapter.ensureDirectory('metadata_manifests'); assert.equal(writes, 0);
    await adapter.uploadFile('metadata_manifests/manifest_1.json', 'one');
    await adapter.uploadFile('metadata_manifests/manifest_2.json', 'two');
    await adapter.uploadFile('metadata_manifests/manifest_1.json', 'updated');
    assert.equal(files.length, 2); assert.equal(uploads, 3); assert.equal(writes, 3);
    assert.equal(new TextDecoder().decode(await adapter.downloadFile('/metadata_manifests/manifest_1.json')), 'updated');
    assert.equal((await adapter.listFiles('metadata_manifests')).length, 2);
    assert.equal((await adapter.listFiles('')).length, 0);
    assert.deepEqual(await new GoogleDriveAdapter({ clientId: 'client', rootPath: 'other' }).listFiles('metadata_manifests'), []);
    await adapter.deleteFile('metadata_manifests/manifest_1.json'); await adapter.deleteFile('missing'); assert.equal(files.length, 1);
    await assert.rejects(adapter.downloadFile('missing'), /404/);
    globalThis.fetch = async () => new Response('', { status: 401 }); await assert.rejects(adapter.testConnection(), /过期/); assert.throws(() => googleDriveToken('client'), /尚未连接/);
    disconnectGoogleDrive('client');
  } finally { globalThis.fetch = oldFetch; (globalThis as any).window = oldWindow; }
});
test('invalid virtual paths are rejected', () => { for (const path of ['../a', 'a/../b', 'a//b', 'a\\b', '']) assert.throws(() => drivePath(path)); assert.equal(drivePath('/a/b/'), 'a/b'); });
test('late Drive responses cannot return old account data or revoke a new session', async () => {
  const oldFetch = globalThis.fetch;
  try {
    for (const status of [200, 401]) {
      let started!: () => void, complete!: (response: Response) => void;
      const requestStarted = new Promise<void>(resolve => { started = resolve; });
      globalThis.fetch = () => { started(); return new Promise<Response>(resolve => { complete = resolve; }); };
      acceptGoogleDriveToken('switch-client', 'old-token', 3600, GOOGLE_DRIVE_SCOPE);
      const result = new GoogleDriveAdapter({ clientId: 'switch-client', rootPath: 'toolbox1' }).listFiles('');
      await requestStarted;
      acceptGoogleDriveToken('switch-client', 'new-token', 3600, GOOGLE_DRIVE_SCOPE);
      complete(new Response(JSON.stringify({ files: [{ id: 'old-file', name: 'private-data' }] }), { status }));
      await assert.rejects(result, /已切换/);
      assert.equal(googleDriveToken('switch-client'), 'new-token');
    }
  } finally { disconnectGoogleDrive('switch-client'); globalThis.fetch = oldFetch; }
});
