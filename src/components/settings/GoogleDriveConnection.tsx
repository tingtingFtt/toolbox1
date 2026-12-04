import React, { useEffect, useRef, useState } from 'react';
import { GoogleDriveConfig } from '../../types/cloudSync';
import { connectGoogleDrive, defaultGoogleDriveClientId, disconnectGoogleDrive, isGoogleDriveConnected, loadGoogleIdentity, resolveGoogleDriveClientId, subscribeGoogleDriveSessions } from '../../utils/googleDriveAuth';
import { beginGoogleDriveRedirect, defaultGoogleAuthBaseUrl, getGoogleRedirectResult } from '../../utils/googleAuthRedirect';
import { getFirebaseAccountState, signOutFirebaseAccount, usesFirebaseAccount, waitForFirebaseAccountIdle } from '../../utils/firebaseAccount';
import { BaseButton } from '../ui/BaseButton';
export function GoogleDriveConnection({ config = { clientId: '', rootPath: 'toolbox1' }, onChange, disabled, onSessionChange, beforeRedirect }: { config?: GoogleDriveConfig; onChange: (config: GoogleDriveConfig) => void; disabled?: boolean; onSessionChange: () => void; beforeRedirect?: () => Promise<void> }) {
  const clientId = resolveGoogleDriveClientId(config.clientId);
  const firebase = usesFirebaseAccount(clientId);
  const accountState = firebase ? getFirebaseAccountState() : null;
  const account = accountState?.user;
  const sessionChanged = useRef(onSessionChange); sessionChanged.current = onSessionChange;
  const [library, setLibrary] = useState<'loading' | 'ready' | 'error'>('loading');
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(() => isGoogleDriveConnected(clientId) ? '' : getGoogleRedirectResult().error || '');
  const [, setSessionTick] = useState(0);
  const connected = isGoogleDriveConnected(clientId);
  const load = () => { setLibrary('loading'); setMessage(''); loadGoogleIdentity(clientId).then(() => setLibrary('ready')).catch(error => { setLibrary('error'); setMessage(error.message || 'Google 登录组件加载失败，请检查网络后重试'); }); };
  useEffect(() => {
    let active = true; setLibrary('loading');
    loadGoogleIdentity(clientId).then(() => { if (active) setLibrary('ready'); }).catch(error => { if (active) { setLibrary('error'); setMessage(current => current || (isGoogleDriveConnected(clientId) ? '' : error.message)); } });
    const timer = setInterval(() => setSessionTick(n => n + 1), 30000);
    const back = () => setBusy(false); window.addEventListener('pageshow', back);
    return () => { active = false; clearInterval(timer); window.removeEventListener('pageshow', back); };
  }, [clientId]);
  useEffect(() => subscribeGoogleDriveSessions(() => { setSessionTick(n => n + 1); sessionChanged.current(); }), []);
  return <section aria-label="Google Drive 连接" className="space-y-3 text-sm">
    {firebase && <div aria-label="Firebase 账号" className="space-y-1">
      <p>{account ? `本站账号已登录：${account.email || account.displayName || 'Google 用户'}` : '使用 Google 账号登录 toolbox1'}</p>
      <p className="text-xs text-stone-500">登录会由 Firebase 保存账号身份和认证会话，直到您退出或清理站点数据；不会自动上传本地卡库。仅在您主动上传或开启自动同步后上传资料。本地卡库属于当前浏览器，不随账号切换；公共设备使用后请退出并按需清理资料。<a href="./privacy.html" target="_blank" rel="noopener noreferrer" className="underline ml-1">隐私政策</a></p>
    </div>}
    <div className="flex flex-wrap gap-2 items-center">
      <BaseButton disabled={disabled || busy || library !== 'ready' || !clientId} onClick={() => {
        setBusy(true); setMessage('');
        onChange({ ...config, clientId }); onSessionChange();
        // Keep this call synchronous in the click handler so the browser permits Google's dialog.
        connectGoogleDrive(clientId).then(() => { setMessage(''); onSessionChange(); }).catch(error => setMessage(error.message || 'Google 登录失败，请重试')).finally(() => setBusy(false));
      }}>{busy ? '正在授权…' : connected ? '切换 Google 账号' : account ? '连接 Google Drive' : 'Google 登录'}</BaseButton>
      {connected && <BaseButton disabled={disabled || busy} onClick={() => { disconnectGoogleDrive(clientId); setMessage('已断开连接'); setSessionTick(n => n + 1); onSessionChange(); }}>断开连接</BaseButton>}
      {account && <BaseButton disabled={disabled || busy} onClick={() => {
        setBusy(true); disconnectGoogleDrive(clientId); setMessage('');
        signOutFirebaseAccount().then(() => setMessage('已退出本站账号')).catch(error => setMessage(error.message)).finally(() => setBusy(false));
      }}>退出账号</BaseButton>}
      {library === 'error' && <BaseButton disabled={disabled || busy} onClick={load}>重新加载 Google 登录</BaseButton>}
      <span role="status">{message || accountState?.error || (connected ? '已连接（本次页面会话）' : !clientId ? '站点尚未配置 Google 登录，请由管理员完成一次性配置' : library === 'loading' ? '正在加载 Google 登录…' : account ? '本站账号已登录；Drive 未连接或授权已过期，请重新授权' : '点击后选择 Google 账号并授权，无需额外后端服务')}</span>
    </div>
    <label className="block">云端空间名称<input aria-label="Google 备份空间名称" disabled={disabled || busy} value={config.rootPath} onChange={e => onChange({ ...config, rootPath: e.target.value })} className="block w-full border rounded p-2 bg-transparent mt-1" /></label>
    <p className="text-xs text-stone-500">{firebase ? '通过 Google 官方弹窗完成授权，再由 Firebase 建立本站账号会话。' : '使用 Google 官方授权弹窗，无需额外后端服务。'}Drive 授权仅保留在当前页面内存，刷新或到期后需要重新授权；本站账号登录状态与网盘授权分别管理。云端卡库使用可见的 Drive 文件权限；加密快照使用应用隐藏空间，两者分别管理。</p>
    <details className="text-xs space-y-3">
      <summary className="cursor-pointer">高级设置 / 首次配置</summary>
      <p className="mt-2">站点管理员在 Google Cloud 启用 Drive API，创建 Web 应用 OAuth 客户端，将已获授权的 JavaScript 来源设为 <code>{window.location.origin}</code>（不带路径）。测试模式需加入测试用户。</p>
      <p>站点已预设 Google 客户端；普通使用者直接点击登录，无需填写配置。使用其他客户端时采用独立 Google Drive 授权，不建立本站 Firebase 会话。切换 OAuth 应用可能进入不同的备份空间。</p>
      <label className="block">自定义客户端 ID（可选）<input aria-label="Google OAuth 客户端 ID" disabled={disabled || busy} value={config.clientId} onChange={e => { disconnectGoogleDrive(clientId); setMessage(''); onChange({ ...config, clientId: e.target.value.trim() }); onSessionChange(); }} className="block w-full border rounded p-2 bg-transparent mt-1" placeholder={defaultGoogleDriveClientId() || '…apps.googleusercontent.com'} /></label>
      <p>留空使用站点预设。跨设备恢复需使用同一个 OAuth 应用、Google 账号、备份空间与加密密码，或导入原设备加密密钥。</p>
      <a className="underline block" href="https://developers.google.com/identity/oauth2/web/guides/use-token-model" target="_blank" rel="noreferrer">Google 官方浏览器授权说明</a>
      <details className="space-y-2"><summary className="cursor-pointer">整页跳转登录（可选，需要授权服务）</summary>
        <label className="block">Google 登录服务地址<input aria-label="Google 登录服务地址" disabled={disabled || busy} value={config.authBaseUrl ?? defaultGoogleAuthBaseUrl()} onChange={e => onChange({ ...config, authBaseUrl: e.target.value.trim() })} className="block w-full border rounded p-2 bg-transparent mt-1" placeholder="https://your-auth-service.example.com" /></label>
        <BaseButton disabled={disabled || busy} onClick={() => { setBusy(true); setMessage('正在准备整页跳转…'); beginGoogleDriveRedirect(config.authBaseUrl || defaultGoogleAuthBaseUrl(), async () => { await waitForFirebaseAccountIdle(); await beforeRedirect?.(); }).catch(error => { setMessage(error.message || 'Google 登录失败，请重试'); setBusy(false); }); }}>整页跳转登录（可选）</BaseButton>
        <p>只有选择整页跳转时才需要部署授权服务。客户端密钥只放在服务端，不要填到网页或公开变量中。</p>
      </details>
    </details>
  </section>;
}
