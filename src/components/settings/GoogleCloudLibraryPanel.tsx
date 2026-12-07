import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppData } from '../../types';
import { GoogleDriveConfig } from '../../types/cloudSync';
import { BaseButton } from '../ui/BaseButton';
import { CloudFile, GoogleCloudLibrary, cloudLibraryReportText, withCloudLibraryLock } from '../../utils/googleCloudLibrary';
import { CloudPackage, combineCloudPackages, materializeCloudPackage, mergeCloudPackages } from '../../utils/googleCloudPackage';
import { googleLibraryToken, subscribeGoogleDriveSessions, resolveGoogleDriveClientId } from '../../utils/googleDriveAuth';
import { configureGoogleAutoSync, googleCloudStatus, readGoogleAutoSync, subscribeGoogleCloudStatus } from '../../utils/googleCloudScheduler';

interface Props { appData: AppData; config?: GoogleDriveConfig; updateAppData: (update: (previous: AppData) => AppData) => void; disabled?: boolean }
export function GoogleCloudLibraryPanel({ appData, config = { clientId: '', rootPath: 'toolbox1' }, updateAppData, disabled }: Props) {
  const [files, setFiles] = useState<CloudFile[]>([]), [selected, setSelected] = useState<string[]>([]), [localIds, setLocalIds] = useState<string[]>([]);
  const [query, setQuery] = useState(''), [folder, setFolder] = useState(''), [tab, setTab] = useState<'card' | 'persona' | 'chat' | 'backup'>('card');
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [copy, setCopy] = useState(false);
  const [auto, setAuto] = useState(readGoogleAutoSync), [mode, setMode] = useState<'cloud_library' | 'zip'>(() => readGoogleAutoSync()?.mode || 'cloud_library');
  const status = useSyncExternalStore(subscribeGoogleCloudStatus, googleCloudStatus);
  const controller = useRef<AbortController>(), generation = useRef(0), mounted = useRef(true);
  const [sessionTick, setSessionTick] = useState(0), [accountId, setAccountId] = useState('');
  const latest = useRef(appData); latest.current = appData;
  let connected = false; try { googleLibraryToken(config.clientId); connected = true; } catch { /* Inline reconnect instruction below. */ }
  const reset = () => { generation.current++; controller.current?.abort(); setFiles([]); setSelected([]); setFolder(''); setAccountId(''); setSessionTick(n => n + 1); };
  useEffect(() => { reset(); return () => { generation.current++; controller.current?.abort(); }; }, [config.clientId, config.rootPath]);
  useEffect(() => {
    mounted.current = true;
    const unsubscribe = subscribeGoogleDriveSessions(reset), changed = () => setAuto(readGoogleAutoSync()); window.addEventListener('storage', changed);
    return () => { mounted.current = false; unsubscribe(); controller.current?.abort(); window.removeEventListener('storage', changed); };
  }, []);
  useEffect(() => { setAuto(readGoogleAutoSync()); }, [status]);
  useEffect(() => { let active = true; if (connected) { try { void new GoogleCloudLibrary(config).accountId().then(id => { if (active) setAccountId(id); }).catch(() => {}); } catch { /* Reconnect handles expired sessions. */ } } return () => { active = false; }; }, [config.clientId, config.rootPath, sessionTick, connected]);
  const run = async (operation: (service: GoogleCloudLibrary, signal: AbortSignal, current: () => boolean) => Promise<string>) => {
    if (busy || disabled) return;
    const abort = new AbortController(); controller.current = abort;
    const g = generation.current, current = () => mounted.current && generation.current === g && !abort.signal.aborted;
    setBusy(true); setMessage('正在处理…');
    try { const result = await withCloudLibraryLock(() => operation(new GoogleCloudLibrary(config, abort.signal), abort.signal, current)); if (current()) setMessage(result); }
    catch (error) { if (mounted.current) setMessage(abort.signal.aborted ? '任务已停止；已经上传完成的文件会保留，可重新同步继续' : (error as Error).message); }
    finally { if (mounted.current) setBusy(false); }
  };
  const refresh = () => run(async (service, _signal, current) => { const list = await service.list(); if (current()) { setFiles(list); setSelected([]); } return `已加载 ${list.filter(x => x.mimeType !== 'application/vnd.google-apps.folder').length} 份云端资料`; });
  const local = tab === 'persona' ? appData.userPersonas || [] : tab === 'chat' ? (appData.chatLogs || []).map(x => ({ ...x, name: x.title })) : appData.cards;
  const shown = files.filter(x => x.appProperties?.kind === tab && (!folder || x.appProperties?.folderPath === folder || x.appProperties?.folderPath?.startsWith(folder + ' / ')) && `${x.name} ${x.appProperties?.displayName || ''}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  const visibleIds = shown.map(x => x.id), folders = [...new Set(files.filter(x => x.appProperties?.kind === tab || x.mimeType === 'application/vnd.google-apps.folder').map(x => x.appProperties?.folderPath || ''))].sort();
  const toggle = (ids: string[], id: string) => ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id];
  const autoMatches = auto?.enabled && auto.accountId === accountId && auto.clientId === resolveGoogleDriveClientId(config.clientId) && auto.rootPath === (config.rootPath || 'toolbox1');
  return <section aria-label="Google 云端卡库" className="space-y-3 border-t pt-4 text-sm" data-session={sessionTick}>
    <h3 className="font-semibold">Google 云端卡库</h3>
    <p className="text-xs text-stone-500">目录：{config.rootPath || 'toolbox1'}_Cloud_Cards · ZIP 未加密</p>
    {!connected && <p role="status">请登录并授权 Drive 文件访问。</p>}
    <div className="flex flex-wrap gap-2">
      <BaseButton disabled={!connected || busy || disabled} onClick={refresh}>刷新列表</BaseButton>
      <BaseButton disabled={!connected || busy || disabled} onClick={() => { if (confirm('将所有本地角色卡、人设、聊天和分类同步到当前 Google 账号？已存在的同 ID 项目会更新，内容一致则跳过；不会自动删除云端独有资料。')) void run(async service => cloudLibraryReportText(await service.sync(latest.current, setMessage))); }}>同步全部</BaseButton>
      <BaseButton disabled={!connected || busy || disabled} onClick={() => { if (confirm('将资料库以未加密 ZIP 上传到您自己的 Google Drive？不会上传 API 密钥和设备设置。')) void run(async service => { await service.upload(latest.current, 'backup'); return 'ZIP 资料备份完成'; }); }}>备份 ZIP</BaseButton>
      {busy && <BaseButton onClick={() => controller.current?.abort()}>停止</BaseButton>}
    </div>
    <fieldset disabled={busy || disabled} className="flex flex-wrap items-center gap-2">
      <legend className="sr-only">自动同步</legend>
      <label><input type="checkbox" aria-label="开启 Google 每30分钟自动同步" checked={!!autoMatches} onChange={e => { const enabled = e.target.checked; if (enabled && !confirm('开启后，网页运行期间每 30 分钟将本地资料上传到当前 Google 账号；关闭网页后停止。确定开启？')) return; setBusy(true); void configureGoogleAutoSync(config, enabled, mode).then(() => setAuto(readGoogleAutoSync())).catch(error => setMessage(error.message)).finally(() => setBusy(false)); }} /> 自动同步（30 分钟）</label>
      <select aria-label="Google 自动同步模式" className="border rounded p-1 bg-transparent" value={mode} onChange={e => { const next = e.target.value as typeof mode; setMode(next); if (autoMatches) { setBusy(true); void configureGoogleAutoSync(config, true, next).then(() => setAuto(readGoogleAutoSync())).catch(error => setMessage(error.message)).finally(() => setBusy(false)); } }}><option value="cloud_library">增量同步</option><option value="zip">ZIP 备份</option></select>
      <span className="text-xs">{status}</span>
    </fieldset>
    <div className="flex flex-wrap gap-2" role="tablist" aria-label="云端资料类型">{([['card', '角色卡'], ['persona', '人设库'], ['chat', '聊天记录'], ['backup', 'ZIP 备份']] as const).map(([key, label]) => <BaseButton key={key} role="tab" aria-selected={tab === key} disabled={busy} onClick={() => { setTab(key); setSelected([]); setLocalIds([]); setFolder(''); }}>{label}</BaseButton>)}</div>
    {tab !== 'backup' && <details><summary>本地{tab === 'persona' ? '人设' : tab === 'chat' ? '聊天' : '角色卡'}（{local.length}）</summary>
      <div className="max-h-52 overflow-auto py-3 space-y-2">{local.map(item => <label key={item.id} className="block"><input type="checkbox" disabled={busy} checked={localIds.includes(item.id)} onChange={() => setLocalIds(toggle(localIds, item.id))} /> {item.name}</label>)}</div>
      <BaseButton disabled={!connected || busy || disabled || !localIds.length} onClick={() => { if (!confirm(`上传选中的 ${localIds.length} 份资料并更新同 ID 云端文件？`)) return; void run(async service => { let done = 0; const errors: string[] = []; for (const id of localIds) { try { await service.upload(latest.current, tab, id); done++; } catch (error) { service.assertSession(); errors.push((error as Error).message); } } return `已同步 ${done} 份，失败 ${errors.length}${errors.length ? '：' + errors.join('；') : ''}`; }); }}>上传选中</BaseButton>
    </details>}
    <div className="flex flex-wrap gap-2"><input aria-label="搜索 Google 云端资料" placeholder="搜索名称" value={query} onChange={e => setQuery(e.target.value)} className="border rounded p-2 bg-transparent min-w-0" /><select aria-label="筛选 Google 云端分类" value={folder} onChange={e => { setFolder(e.target.value); setSelected([]); }} className="border rounded bg-transparent max-w-full"><option value="">所有分类</option>{folders.filter(Boolean).map(path => <option key={path}>{path}</option>)}</select></div>
    <div className="flex flex-wrap gap-2 items-center">
      <label><input type="checkbox" disabled={busy} checked={!!visibleIds.length && visibleIds.every(id => selected.includes(id))} onChange={e => setSelected(e.target.checked ? visibleIds : [])} /> 全选</label>
      <label><input type="checkbox" disabled={busy} checked={copy} onChange={e => setCopy(e.target.checked)} /> 另存副本</label>
      <BaseButton disabled={!selected.length || busy || disabled || !connected} onClick={() => {
        if (tab === 'backup' && selected.length !== 1) { setMessage('整库备份请一次只恢复一份'); return; }
        if (!confirm(copy ? `将选中的 ${selected.length} 份资料作为独立副本导入本地？` : `将选中的 ${selected.length} 份资料合并到本地？按 ID 优先、唯一同名其次更新，同名有歧义则停止；替换前的本地角色卡保留在版本历史中。`)) return;
        void run(async (service, signal, current) => {
          const sources: CloudPackage[] = []; for (const id of selected) sources.push(await service.read(id));
          const portable = copy ? sources : [combineCloudPackages(sources)];
          const packages: CloudPackage[] = []; for (const pkg of portable) packages.push(await materializeCloudPackage(pkg, signal));
          service.assertSession(); if (!current()) throw new Error('账号或卡库已变化');
          // Validate conflicts before scheduling the pure state update; re-evaluate against the latest state too.
          mergeCloudPackages(latest.current, packages, copy);
          updateAppData(previous => { try { return mergeCloudPackages(previous, packages, copy); } catch (error) { queueMicrotask(() => setMessage((error as Error).message)); return previous; } });
          return `已合并 ${packages.length} 份云端资料，本地会自动保存`;
        });
      }}>下载合并</BaseButton>
      <BaseButton disabled={!selected.length || busy || disabled || !connected} onClick={() => { if (!confirm(`永久删除选中的 ${selected.length} 个云端文件？此操作不能撤销，不会删除本地资料。`)) return; void run(async (service, _signal, current) => { let done = 0; try { for (const id of selected) { await service.delete(id); done++; if (current()) setFiles(prev => prev.filter(x => x.id !== id)); } } finally { if (current()) setSelected([]); } return `已永久删除 ${done} 个云端文件`; }); }}>删除选中</BaseButton>
    </div>
    {folder && <BaseButton disabled={busy || disabled || !connected} onClick={() => { const directory = files.find(x => x.mimeType === 'application/vnd.google-apps.folder' && x.appProperties?.folderPath === folder); if (!directory || !confirm(`永久删除云端目录「${folder}」及其全部子目录和资料？本地资料保留，此操作不能撤销。`)) return; void run(async (service, _signal, current) => { await service.delete(directory.id); const list = await service.list(); if (current()) { setFiles(list); setSelected([]); setFolder(''); } return '云端目录已永久删除'; }); }}>删除目录</BaseButton>}
    <p role="status" className="text-xs break-words">{message}</p>
    <ul className="max-h-80 overflow-auto divide-y pr-3">{shown.map(file => <li key={file.id} className="py-2 flex gap-2 items-start"><input type="checkbox" disabled={busy} aria-label={`选择云端 ${file.appProperties?.displayName || file.name}`} checked={selected.includes(file.id)} onChange={() => setSelected(toggle(selected, file.id))} /><div className="min-w-0 flex-1"><p className="break-all">{file.appProperties?.displayName || file.name}</p><p className="text-xs text-stone-500 break-all">{file.appProperties?.folderPath} · {Math.ceil(Number(file.size || 0) / 1024)} KB · {file.modifiedTime ? new Date(file.modifiedTime).toLocaleString() : ''}{!file.appProperties?.contentHash ? ' · 上传未完成，请重新同步' : ''}</p><a className="underline text-xs" href={`https://drive.google.com/file/d/${encodeURIComponent(file.id)}/view`} target="_blank" rel="noopener noreferrer">在 Drive 打开</a></div></li>)}</ul>
    {!shown.length && <p className="text-xs text-stone-500">暂无资料</p>}
  </section>;
}
