import { zipSync, strToU8 } from 'fflate';
// Mirrors lib/drive.ts exportAllDataForBackup in the MIU source repository.
export function miuBackupFixture({ invalidChat = false, missingMemo = false } = {}) {
  const image = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6SAAAAABJRU5ErkJggg==', 'base64'));
  const card = (author, text) => ({ spec: 'chara_card_v2', spec_version: '2.0', data: { name: '同名角色', creator: author, description: text, first_mes: '你好 {{user}}', character_book: { entries: [{ keys: ['设定'], content: '世界设定' }] }, extensions: { regex_scripts: [{ findRegex: '你好', replaceString: 'Hello', placement: [2] }] } } });
  const members = {
    '_manifest.json': strToU8(JSON.stringify({ app: 'MIU', version: '3.1.8', counts: { characters: 2, chats: 1, memos: 3, userPersonas: 1 } })),
    'folders.json': strToU8(JSON.stringify([{ id: 'f1', name: '收藏' }, { id: 'f2', name: '古风', parentId: 'f1' }])),
    'memos.json': strToU8(JSON.stringify([{ id: 'm1', characterId: 'a', type: 'text', content: '角色阅读笔记', createdAt: 1, isPinned: true }, { id: 'm2', characterId: 'a', type: 'file', content: '原版附件.doc', _blobFilename: 'memo_m2.png', createdAt: 2 }, { id: 'm3', characterId: 'b', type: 'image', _blobFilename: 'memo_m3.png', createdAt: 3 }])),
    'user_personas.json': strToU8(JSON.stringify([{ id: 'p1', name: '测试用户', content: '用户人设正文', createdAt: 1, updatedAt: 2, _avatarFilename: 'persona_p1.png', boundCharacterIds: ['a'] }])),
    'UserPersonas/persona_p1.png': image,
    'settings.json': strToU8(JSON.stringify({ ai_settings: '不应导入的原设置' })),
    'Characters/同名角色_a/character.json': strToU8(JSON.stringify({ id: 'a', name: '同名角色', folderId: 'f2', tags: ['古风'], createdAt: 1, updatedAt: 2, data: card('作者甲', '当前设定甲'), versionHistory: [{ id: 'v1', versionName: '旧版', createdAt: 1, data: card('作者甲', '历史设定甲') }] })),
    'Characters/同名角色_a/同名角色.png': image,
    'Characters/同名角色_a/Versions/v1.png': image,
    'Characters/同名角色_a/AvatarHistory/avatar_1.png': image,
    'Characters/同名角色_b/character.json': strToU8(JSON.stringify({ id: 'b', name: '同名角色', folderId: 'f1', createdAt: 1, data: card('作者乙', '当前设定乙') })),
    'Characters/同名角色_b/avatar.png': image,
    'Memos/memo_m2.png': strToU8('原版文档字节，不根据 ZIP 扩展名转换内容'),
    'Chats/同名角色/会话_2026-12-01.jsonl': strToU8(invalidChat ? '{broken' : [{ user_name: 'User', character_name: '同名角色' }, { name: '同名角色', mes: '原始消息', is_user: false, extra: { preserved: true }, swipes: ['原始消息', '分支'] }, { name: 'User', mes: '原始回复', is_user: true }].map(value => JSON.stringify(value)).join('\n')),
  };
  if (!missingMemo) members['Memos/memo_m3.png'] = image;
  return zipSync(members);
}
