import { hydrateCard, hydrateCardBoundAssets } from './largeCardStore';
import { CardEntry, AppData } from '../types';
import { injectBoundAssetsForExport, generateCardPngBlob, createZip, triggerFileDownload } from '../utils';

import { normalizeServerUrl, createTavernSession, fetchTavernCharacters } from './tavernConnection';
export { normalizeServerUrl, testSillyTavernConnection } from './tavernConnection';
export type { TavernConnectionStatus } from './tavernConnection';
export { pushCardToSillyTavern } from './tavernTransfer';

/**
 * Package selected cards for SillyTavern Import
 */
export async function packageCardsForSillyTavern(
  cards: CardEntry[],
  appData: AppData
): Promise<void> {
  const files: Array<{ name: string; content: Blob | Uint8Array | string }> = [];
  const processedWbIds = new Set<string>();

  for (const summary of cards) {
    const card = await hydrateCard(summary);
    const safeName = (card.name || 'character').replace(/[\\/:*?"<>|]/g, '_');
    const historyVersions = card.versions || [];
    const activeVerNum = card.activeVersionNumber || (historyVersions.length + 1);
    const activeVerLabel = card.activeVersionLabel || `v${activeVerNum}`;
    
    // 1. Current active version with version label
    const activeFileBase = `${safeName}_${activeVerLabel}`;
    try {
      const pngBlob = await generateCardPngBlob(card, appData);
      files.push({
        name: `characters/${activeFileBase}.png`,
        content: pngBlob,
      });
    } catch (e) {
      const fullData = injectBoundAssetsForExport(await hydrateCard(card), await hydrateCardBoundAssets(card, appData));
      files.push({
        name: `characters/${activeFileBase}.json`,
        content: JSON.stringify(fullData, null, 2),
      });
    }

    const fullData = injectBoundAssetsForExport(await hydrateCard(card), await hydrateCardBoundAssets(card, appData));
    files.push({
      name: `characters_json/${activeFileBase}.json`,
      content: JSON.stringify(fullData, null, 2),
    });

    // 2. All historical versions with version label
    for (const ver of historyVersions) {
      const vNum = ver.versionNumber;
      const vLabel = ver.versionLabel || `v${vNum}`;
      const histFileBase = `${safeName}_${vLabel}`;

      const histCard: CardEntry = {
        ...card,
        ...(ver.data || {}),
        name: ver.data?.name || card.name,
        charName: ver.data?.charName || card.charName || card.name,
        fileName: ver.data?.fileName || card.fileName,
        fileType: ver.data?.fileType || card.fileType || 'png',
        version: ver.data?.version || card.version,
        author: ver.data?.author || card.author,
        rawData: ver.data?.rawData || card.rawData,
        coverImage: ver.data?.coverImage || card.coverImage,
        boundWorldBooks: ver.data?.boundWorldBooks || card.boundWorldBooks,
        boundScripts: ver.data?.boundScripts || card.boundScripts,
        boundRegexes: ver.data?.boundRegexes || card.boundRegexes,
        customTags: ver.data?.customTags || card.customTags
      };

      try {
        const pngBlob = await generateCardPngBlob(histCard, appData);
        files.push({
          name: `characters/${histFileBase}.png`,
          content: pngBlob,
        });
      } catch (e) {
        const hData = injectBoundAssetsForExport(histCard, await hydrateCardBoundAssets(histCard, appData));
        files.push({
          name: `characters/${histFileBase}.json`,
          content: JSON.stringify(hData, null, 2),
        });
      }

      const hData = injectBoundAssetsForExport(histCard, await hydrateCardBoundAssets(histCard, appData));
      files.push({
        name: `characters_json/${histFileBase}.json`,
        content: JSON.stringify(hData, null, 2),
      });
    }

    // 3. Extract bound worldbooks into worldinfo/ folder
    if (card.boundWorldBooks?.length) {
      const boundWbs = (appData.stWorldBooks || []).filter(w => card.boundWorldBooks!.includes(w.id));
      for (const wb of boundWbs) {
        if (!processedWbIds.has(wb.id)) {
          processedWbIds.add(wb.id);
          const safeWbName = (wb.name || 'worldbook').replace(/[\\/:*?"<>|]/g, '_');
          files.push({
            name: `worldinfo/${safeWbName}.json`,
            content: JSON.stringify(wb.jsonData || { name: wb.name, description: wb.description, entries: wb.entries || [] }, null, 2),
          });
        }
      }
    }
  }

  const zipBlob = await createZip(files);
  const now = new Date();
  const dateStr = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  triggerFileDownload(zipBlob, `SillyTavern_Cards_Export_${dateStr}.zip`);
}



/** Stream original files into the shared import pipeline; never retain all downloaded cards. */
export async function* streamSillyTavernFiles(rawUrl: string, apiKey: string, signal: AbortSignal) {
  const base = normalizeServerUrl(rawUrl);
  const request = await createTavernSession(base, apiKey, signal);
  const characters = await fetchTavernCharacters(request);
  for (const item of characters) {
    if (signal.aborted) throw new DOMException('已取消', 'AbortError');
    const avatar = typeof item === 'string' ? item : item.avatar || item.name;
    if (!avatar) continue;
    const res = await request(`/characters/${encodeURIComponent(avatar)}`);
    if (!res.ok) throw Error(`读取角色 ${avatar} 失败 (${res.status})，已完成的批次保留`);
    const file = new File([await res.blob()], /\.png$/i.test(avatar) ? avatar : `${avatar}.png`, { type: 'image/png' });
    yield { file, relativePath: `characters/${file.name}` };
  }
  const worlds = await request('/api/worldinfo');
  if (!worlds.ok) return;
  const data = await worlds.json();
  const books = Array.isArray(data) ? data : Object.entries(data || {}).map(([name, value]) => ({ ...(value as any), name }));
  for (const item of books) {
    if (signal.aborted) throw new DOMException('已取消', 'AbortError');
    const name = typeof item === 'string' ? item : item.name || '世界书';
    // A name-only remote reference is kept pending; it must not become an empty worldbook.
    const book = typeof item === 'string' ? { name, remoteReference: item } : item;
    const file = new File([JSON.stringify(book)], `${name}.json`, { type: 'application/json' });
    yield { file, relativePath: `worlds/${file.name}` };
  }
}
