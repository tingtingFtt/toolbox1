import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AppData, CardEntry, ChatLogEntry } from '../types';
import { applyChatLinks, suggestChatLinks } from './chatAssociations';

const card = (id: string, author: string) => ({ id, author, name: '同名角色', rawData: {}, coverImage: null } as CardEntry);
const log: ChatLogEntry = { id: 'log', title: '记录', characterName: '同名角色', messages: [{ mes: '原文' }], messageCount: 1, createdAt: 1 };
const data: AppData = { cards: [card('a', '作者甲'), card('b', '作者乙')], groups: [], chatLogs: [log] };

test('same-name cards remain ambiguous; suggestions never mutate logs', () => {
  const suggested = suggestChatLinks(data);
  assert.deepEqual(suggested[0].candidates.map(item => item.cardId), ['a', 'b']);
  assert.equal(log.sourceCardId, undefined);
});
test('only explicit selections apply and can be undone without changing original messages', () => {
  const result = applyChatLinks(data, [{ logId: 'log', cardId: 'b', expectedCardId: undefined }], 100);
  assert.equal(result.changed, 1);
  assert.equal(result.data.chatLogs![0].sourceCardId, 'b');
  assert.equal(result.data.chatLogs![0].messages, log.messages);
  const undone = applyChatLinks(result.data, result.undo, 200);
  assert.equal(undone.data.chatLogs![0].sourceCardId, undefined);
  assert.equal(data.chatLogs![0], log);
});
test('stale, missing and concurrently changed relationships are never overwritten', () => {
  const result = applyChatLinks(data, [{ logId: 'log', cardId: 'a' }], 100);
  const later = { ...result.data, chatLogs: [{ ...result.data.chatLogs![0], updatedAt: 101 }] };
  assert.equal(applyChatLinks(later, result.undo).changed, 0);
  assert.equal(applyChatLinks(data, [{ logId: 'log', cardId: 'deleted' }]).changed, 0);
  assert.equal(applyChatLinks(data, [{ logId: 'log', cardId: 'a', expectedCardId: 'b' }]).changed, 0);
});
