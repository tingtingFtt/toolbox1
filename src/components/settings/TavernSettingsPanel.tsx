import React, { useEffect, useRef, useState } from 'react';
import { Globe, Loader2, Server } from 'lucide-react';
import type { AppData, BatchImportProgressState } from '../../types';
import { BaseCard } from '../ui/BaseCard';
import { BaseButton } from '../ui/BaseButton';
import { BaseInput } from '../ui/BaseInput';
import { PushToTavernModal } from '../modals/PushToTavernModal';
import { normalizeServerUrl, testSillyTavernConnection, streamSillyTavernFiles, type TavernConnectionStatus } from '../../utils/sillyTavernApi';
import { isTavernImportRunning, runTavernImport } from '../../utils/tavernImportPipeline';
import { abortActiveImport, createImportAbortController } from '../../utils/importCancellation';

interface Props {
  appData: AppData;
  updateAppData: React.Dispatch<React.SetStateAction<AppData>>;
  showToast?: (message: string, type?: 'success' | 'error' | 'info') => void;
  setBatchImportProgress?: React.Dispatch<React.SetStateAction<BatchImportProgressState | null>>;
  children: React.ReactNode;
}
export function TavernSettingsPanel({ appData, updateAppData, showToast, setBatchImportProgress, children }: Props) {
  const [url, setUrl] = useState(() => localStorage.getItem('st_vault_tavern_url') || 'http://127.0.0.1:8000');
  const [apiKey, setApiKey] = useState(() => localStorage.getItem('st_vault_tavern_api_key') || '');
  const [showKey, setShowKey] = useState(false), [testing, setTesting] = useState(false), [pulling, setPulling] = useState(false), [pushOpen, setPushOpen] = useState(false);
  const [status, setStatus] = useState<TavernConnectionStatus>({ status: 'disconnected' });
  const check = useRef<AbortController | null>(null);
  const latestData = useRef(appData); latestData.current = appData;
  useEffect(() => () => { check.current?.abort(); }, []);
  const change = (value: string, key = false) => {
    check.current?.abort(); check.current = null; setTesting(false); setStatus({ status: 'disconnected' }); setPushOpen(false);
    if (key) setApiKey(value); else setUrl(value);
  };
  const save = () => {
    try { const base = normalizeServerUrl(url); localStorage.setItem('st_vault_tavern_url', base); localStorage.setItem('st_vault_tavern_api_key', apiKey.trim()); setUrl(base); showToast?.('酒馆配置已保存', 'success'); }
    catch (error) { showToast?.((error as Error).message, 'error'); }
  };
  const test = async () => {
    check.current?.abort(); const controller = new AbortController(); check.current = controller; setTesting(true);
    setStatus({ status: 'connecting' });
    try {
      const result = await testSillyTavernConnection(url, apiKey, controller.signal);
      if (check.current !== controller || controller.signal.aborted) return;
      setStatus(result);
    } finally { if (check.current === controller) setTesting(false); }
  };
  const pull = async () => {
    if (isTavernImportRunning()) { showToast?.('请先完成或取消当前导入', 'info'); return; }
    setPulling(true); const controller = createImportAbortController();
    setBatchImportProgress?.({ isActive: true, isMinimized: false, total: 0, current: 0, currentName: '正在读取酒馆…', currentPhase: 'parsing', startTime: Date.now(), stats: { added: 0, updatedVersion: 0, distinctCard: 0, overwritten: 0, skipped: 0, stagedDuplicates: 0, failed: 0 }, stagedCards: [], isCompleted: false, onCancelImport: abortActiveImport });
    try {
      const result = await runTavernImport(streamSillyTavernFiles(url, apiKey, controller.signal), latestData.current, { signal: controller.signal, source: 'tavern', group: '酒馆拉取', onProgress: p => setBatchImportProgress?.(prev => prev && ({ ...prev, total: p.total, current: p.current, currentName: p.name, currentPhase: p.phase, stats: { ...prev.stats, added: p.stats.added, skipped: p.stats.skipped, stagedDuplicates: p.stats.staged, failed: p.stats.failed } })) });
      setBatchImportProgress?.(prev => prev && ({ ...prev, current: result.processed, total: result.total, currentName: result.cancelled ? '已取消，已完成批次保留' : '酒馆拉取完成', currentPhase: result.cancelled ? 'aborted' : 'complete', isCompleted: true }));
      showToast?.(`新增 ${result.stats.added}，重复 ${result.stats.skipped}，暂存 ${result.stats.staged}，失败 ${result.stats.failed}`, 'info');
    } catch (error) { showToast?.(`拉取停止：${(error as Error).message}`, 'error'); setBatchImportProgress?.(null); }
    finally { setPulling(false); }
  };
  const label = status.status === 'connected' ? '可读取 · 写入待实际发送验证' : status.status === 'reachable' ? '地址有响应 · 接口未验证' : status.status === 'connecting' ? '正在检查' : status.status === 'error' ? '连接未通过' : '尚未检查';
  return <BaseCard designId="settings-tavern-api-panel" className="space-y-4 mt-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-sm font-semibold flex items-center gap-2"><Server className="w-4 h-4" />酒馆互通</h2>
      <span role="status" aria-label="酒馆连接状态" className="text-xs text-[var(--dim)]">{label}</span>
    </div>
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <div className="space-y-4 min-w-0 border border-[var(--line)] p-4">
        <h3 className="text-sm font-medium flex items-center gap-2"><Globe className="w-4 h-4" />网络连接</h3>
        <label className="block text-xs space-y-2"><span>酒馆地址</span><BaseInput aria-label="酒馆服务地址" value={url} disabled={pulling} onChange={e => change(e.target.value)} placeholder="http://127.0.0.1:8000" className="w-full text-sm" /></label>
        <label className="block text-xs space-y-2"><span>访问令牌（可选）</span><BaseInput aria-label="酒馆访问令牌" type={showKey ? 'text' : 'password'} value={apiKey} disabled={pulling} onChange={e => change(e.target.value, true)} className="w-full text-sm" /></label>
        <div className="flex flex-wrap gap-2"><BaseButton size="sm" variant="ghost" onClick={() => setShowKey(!showKey)}>{showKey ? '隐藏令牌' : '显示令牌'}</BaseButton><BaseButton size="sm" disabled={pulling} onClick={save}>保存配置</BaseButton><BaseButton size="sm" disabled={testing || pulling} onClick={test}>{testing && <Loader2 className="w-3 h-3 animate-spin" />}测试连接</BaseButton></div>
        {status.errorMessage && <p role="alert" className="text-xs leading-relaxed text-amber-700 dark:text-amber-300">{status.errorMessage}</p>}
        <div className="flex flex-wrap gap-2 border-t border-[var(--line)] pt-3">
          <BaseButton disabled={pulling || testing || !status.canRead} onClick={pull}>{pulling ? '正在拉取…' : '从酒馆拉取'}</BaseButton>
          <BaseButton variant="primary" disabled={pulling || testing} onClick={() => setPushOpen(true)}>选择发送</BaseButton>
        </div>
        <details className="text-xs text-[var(--dim)]"><summary className="cursor-pointer">连接帮助</summary><p className="mt-2 leading-relaxed">令牌仅适用于支持该鉴权方式的服务。浏览器还可能需要本地网络权限、酒馆会话和跨域授权；无法网络连接时可使用文件夹导入或导出卡包。</p></details>
      </div>
      {children}
    </div>
    <PushToTavernModal isOpen={pushOpen} onClose={() => setPushOpen(false)} appData={appData} updateAppData={updateAppData} serverUrl={url} apiKey={apiKey} isOnline={status.canRead === true} showToast={showToast} />
  </BaseCard>;
}
