import React, { useEffect, useRef, useState } from 'react';
import { GoogleDriveConfig } from '../../types/cloudSync';
import { connectGoogleDrive, disconnectGoogleDrive, isGoogleDriveConnected, loadGoogleIdentity, resolveGoogleDriveClientId, subscribeGoogleDriveSessions } from '../../utils/googleDriveAuth';
import { getGoogleRedirectResult } from '../../utils/googleAuthRedirect';
import { getFirebaseAccountState, signOutFirebaseAccount, usesFirebaseAccount } from '../../utils/firebaseAccount';
import { BaseButton } from '../ui/BaseButton';
export function GoogleDriveConnection({ config = { clientId: '', rootPath: 'toolbox1' }, onChange, disabled, onSessionChange }: { config?: GoogleDriveConfig; onChange: (config: GoogleDriveConfig) => void; disabled?: boolean; onSessionChange: () => void }) {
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
      <p className="text-xs text-stone-500">本地资料不随账号切换。<a href="./privacy.html" target="_blank" rel="noopener noreferrer" className="underline ml-1">隐私政策</a></p>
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
      <span role="status">{message || accountState?.error || (connected ? '已连接（本次页面会话）' : !clientId ? 'Google 登录未配置' : library === 'loading' ? '正在加载 Google 登录…' : account ? 'Drive 未连接，请重新授权' : '选择 Google 账号登录')}</span>
    </div>
    <label className="block">云端空间名称<input aria-label="Google 备份空间名称" disabled={disabled || busy} value={config.rootPath} onChange={e => onChange({ ...config, rootPath: e.target.value })} className="block w-full border rounded p-2 bg-transparent mt-1" /></label>

  </section>;
}
