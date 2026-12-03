import React, { useEffect, useState } from 'react';
import { GoogleDriveConfig } from '../../types/cloudSync';
import { connectGoogleDrive, disconnectGoogleDrive, isGoogleDriveConnected, loadGoogleIdentity } from '../../utils/googleDriveAuth';
import { BaseButton } from '../ui/BaseButton';
export function GoogleDriveConnection({ config = { clientId: '', rootPath: 'toolbox1' }, onChange, disabled, onSessionChange }: { config?: GoogleDriveConfig; onChange: (config: GoogleDriveConfig) => void; disabled?: boolean; onSessionChange: () => void }) {
  const [ready, setReady] = useState(false), [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const [sessionTick, setSessionTick] = useState(0);
  const connected = isGoogleDriveConnected(config.clientId);
  const load = () => { setMessage(''); loadGoogleIdentity().then(() => setReady(true)).catch(e => setMessage(e.message)); };
  useEffect(() => { load(); const timer = setInterval(() => setSessionTick(n => n + 1), 30000); return () => clearInterval(timer); }, []);
  return <section aria-label="Google Drive 连接" className="space-y-3 text-sm">
    <label className="block">Google OAuth 客户端 ID<input aria-label="Google OAuth 客户端 ID" disabled={disabled || busy} value={config.clientId} onChange={e => { disconnectGoogleDrive(config.clientId); onChange({ ...config, clientId: e.target.value.trim() }); onSessionChange(); }} className="block w-full border rounded p-2 bg-transparent mt-1" placeholder="…apps.googleusercontent.com" /></label>
    <label className="block">备份空间名称<input aria-label="Google 备份空间名称" disabled={disabled || busy} value={config.rootPath} onChange={e => onChange({ ...config, rootPath: e.target.value })} className="block w-full border rounded p-2 bg-transparent mt-1" /></label>
    <div className="flex flex-wrap gap-2 items-center">
      <BaseButton disabled={disabled || busy || !ready || !config.clientId} onClick={() => { setBusy(true); setMessage(''); onSessionChange(); connectGoogleDrive(config.clientId).then(() => { setMessage('连接成功'); onSessionChange(); }).catch(e => setMessage(e.message)).finally(() => setBusy(false)); }}>{busy ? '正在授权…' : connected ? '切换账号 / 重新授权' : '连接 Google Drive'}</BaseButton>
      {connected && <BaseButton disabled={disabled || busy} onClick={() => { disconnectGoogleDrive(config.clientId); setSessionTick(sessionTick + 1); onSessionChange(); }}>断开连接</BaseButton>}
      {!ready && <BaseButton onClick={load}>重新加载登录组件</BaseButton>}
      <span role="status">{message || (connected ? '已连接（本次页面会话）' : '未连接')}</span>
    </div>
    <p className="text-xs text-stone-500">使用 Google Drive 应用专用数据空间；备份在本工具的云端快照列表中查看。大文件按块上传，断网后会先确认进度再续传；若中断退出，重新连接相同账号后点击立即同步，内容及加密密码一致的文件可继续。授权仅保留在内存，刷新页面或授权到期后需重新连接。</p>
    <details className="text-xs space-y-2"><summary className="cursor-pointer">首次配置与跨设备恢复说明</summary>
      <ol className="list-decimal pl-5 space-y-2 mt-2"><li>在 Google Cloud 项目启用 Google Drive API，配置 OAuth 同意屏幕并创建「Web 应用」客户端。</li><li>已获授权的 JavaScript 来源填写当前站点来源：<code>{window.location.origin}</code>（不带路径）。测试模式下添加你的 Google 账号为测试用户。</li><li>复制客户端 ID 到上方，连接后可使用「立即同步」和云端快照恢复，无需客户端密钥。</li><li>另一设备使用同一个客户端 ID、Google 账号和备份空间名称。跨设备解密请设置相同的自定义密码，或导入原设备的加密密钥。</li></ol>
      <a className="underline block" href="https://developers.google.com/identity/oauth2/web/guides/get-google-api-clientid" target="_blank" rel="noreferrer">Google 官方配置说明</a>
    </details>
  </section>;
}
