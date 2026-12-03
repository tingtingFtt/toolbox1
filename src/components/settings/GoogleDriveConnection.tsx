import React, { useEffect, useState } from 'react';
import { GoogleDriveConfig } from '../../types/cloudSync';
import { connectGoogleDrive, disconnectGoogleDrive, isGoogleDriveConnected, loadGoogleIdentity } from '../../utils/googleDriveAuth';
import { beginGoogleDriveRedirect, defaultGoogleAuthBaseUrl, getGoogleRedirectResult } from '../../utils/googleAuthRedirect';
import { BaseButton } from '../ui/BaseButton';
export function GoogleDriveConnection({ config = { clientId: '', rootPath: 'toolbox1' }, onChange, disabled, onSessionChange, beforeRedirect }: { config?: GoogleDriveConfig; onChange: (config: GoogleDriveConfig) => void; disabled?: boolean; onSessionChange: () => void; beforeRedirect?: () => Promise<void> }) {
  const [ready, setReady] = useState(false), [busy, setBusy] = useState(false), [message, setMessage] = useState(() => isGoogleDriveConnected(config.clientId) ? '' : getGoogleRedirectResult().error || '');
  const [, setSessionTick] = useState(0);
  const connected = isGoogleDriveConnected(config.clientId);
  const baseUrl = config.authBaseUrl || defaultGoogleAuthBaseUrl();
  const load = () => { loadGoogleIdentity().then(() => setReady(true)).catch(() => setReady(false)); };
  useEffect(() => {
    const timer = setInterval(() => setSessionTick(n => n + 1), 30000);
    const back = () => setBusy(false); window.addEventListener('pageshow', back);
    return () => { clearInterval(timer); window.removeEventListener('pageshow', back); };
  }, []);
  return <section aria-label="Google Drive 连接" className="space-y-3 text-sm">
    <div className="flex flex-wrap gap-2 items-center">
      <BaseButton disabled={disabled || busy} onClick={() => {
        setBusy(true); setMessage('正在准备跳转 Google…');
        beginGoogleDriveRedirect(baseUrl, beforeRedirect).catch(error => { setMessage(error.message || 'Google 登录失败，请重试'); setBusy(false); });
      }}>{busy ? '正在跳转…' : connected ? '切换 Google 账号' : 'Google 登录'}</BaseButton>
      {connected && <BaseButton disabled={disabled || busy} onClick={() => { disconnectGoogleDrive(config.clientId); setMessage('已断开连接'); setSessionTick(n => n + 1); onSessionChange(); }}>断开连接</BaseButton>}
      <span role="status">{message || (connected ? '已连接（本次页面会话）' : '点击后前往 Google，授权完成自动返回此处')}</span>
    </div>
    <label className="block">备份空间名称<input aria-label="Google 备份空间名称" disabled={disabled || busy} value={config.rootPath} onChange={e => onChange({ ...config, rootPath: e.target.value })} className="block w-full border rounded p-2 bg-transparent mt-1" /></label>
    <p className="text-xs text-stone-500">使用 Google Drive 应用专用数据空间。登录成功后可同步或恢复备份，大文件支持分块续传。授权只保留在当前页面内存，刷新后需要重新登录。</p>
    <details className="text-xs space-y-3" onToggle={event => { if (event.currentTarget.open) load(); }}>
      <summary className="cursor-pointer">高级设置 / 首次配置</summary>
      <label className="block mt-2">Google 登录服务地址<input aria-label="Google 登录服务地址" disabled={disabled || busy} value={config.authBaseUrl ?? defaultGoogleAuthBaseUrl()} onChange={e => onChange({ ...config, authBaseUrl: e.target.value.trim() })} className="block w-full border rounded p-2 bg-transparent mt-1" placeholder="https://your-auth-service.example.com" /></label>
      <p>站点管理员配置一次授权服务后，使用者直接点击登录。当前静态网页需要填写已部署的服务地址；与服务一起部署时可以留空。</p>
      <p>服务端配置 GOOGLE_CLIENT_ID、GOOGLE_CLIENT_SECRET、GOOGLE_REDIRECT_URI 和 GOOGLE_FRONTEND_URL。Google 控制台的授权回调地址需与服务配置完全一致，客户端密钥只放在服务端。</p>
      <label className="block">备用弹窗客户端 ID<input aria-label="Google OAuth 客户端 ID" disabled={disabled || busy} value={config.clientId} onChange={e => { disconnectGoogleDrive(config.clientId); onChange({ ...config, clientId: e.target.value.trim() }); onSessionChange(); }} className="block w-full border rounded p-2 bg-transparent mt-1" placeholder="…apps.googleusercontent.com" /></label>
      <div className="flex flex-wrap gap-2"><BaseButton disabled={disabled || busy || !ready || !config.clientId} onClick={() => { setBusy(true); setMessage(''); onSessionChange(); connectGoogleDrive(config.clientId).then(() => { setMessage(''); onSessionChange(); }).catch(e => setMessage(e.message)).finally(() => setBusy(false)); }}>弹窗登录（备用）</BaseButton>{!ready && <BaseButton onClick={load}>加载备用弹窗登录</BaseButton>}</div>
      <p>跨设备恢复使用同一 Google OAuth 应用、Google 账号及备份空间；并使用相同加密密码，或导入原设备加密密钥。静态网页不能直接运行授权回调服务。</p>
      <a className="underline block" href="https://developers.google.com/identity/protocols/oauth2/web-server" target="_blank" rel="noreferrer">Google 官方授权流程说明</a>
    </details>
  </section>;
}
