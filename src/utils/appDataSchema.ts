import type { AppData } from '../types';

type Field = { kind: 'array' | 'object' | 'string' | 'number'; fallback?: unknown };
const array = (fallback: unknown[] = []): Field => ({ kind: 'array', fallback });
const object = (fallback?: object): Field => ({ kind: 'object', fallback });
// Every AppData field must explicitly opt into persistence and a loading default.
// Adding a field to AppData without updating this schema is a TypeScript error.
export const APP_DATA_SCHEMA = {
  importRecords: array(), stagedDuplicateCards: array(), cards: array(), groups: array(['默认']),
  phoneLinks: array(), themes: array(), themeCategories: array(['默认']), themeTags: array(),
  beautifications: array(), beautificationCategories: array(['默认']), beautificationTags: array(),
  presets: array(), presetCategories: array(['默认']), presetTags: array(),
  plugins: array(), pluginCategories: array(['默认']), pluginTags: array(), stPluginTags: array(),
  scripts: array(), scriptCategories: array(['默认']), scriptTags: array(),
  stWorldBooks: array(), stWorldBookCategories: array(['默认']), stWorldBookTags: array(),
  stRegexScripts: array(), stRegexCategories: array(['默认']), stRegexTags: array(),
  chatLogs: array(), chatLogCategories: array(['默认']), chatLogTags: array(),
  normalCards: array(), normalCardCategories: array(['默认']), normalCardTags: array(),
  npcCardCategories: array(), npcCardTags: array(),
  apis: array(), apiKeys: array(), apiCategories: array(['默认']), apiTags: array(),
  fonts: array(), fontCategories: array(['默认']), fontTags: array(),
  extraStories: array(), extraStoryCategories: array(['默认']), extraStoryTags: array(),
  stickerPacks: array(), stickerCategories: array(['默认']), stickerTags: array(),
  worldBooks: array(), worldBookCategories: array(['默认']), worldBookTags: array(),
  chatMemes: array(), chatMemeCategories: array(['默认']), chatMemeTags: array(),
  mobilePresets: array(), mobilePresetCategories: array(['默认']), mobilePresetTags: array(),
  htmlStorages: array(), htmlStorageCategories: array(['默认']), htmlStorageTags: array(),
  userPersonas: array(), userPersonaCategories: array(['默认']), userPersonaTags: array(),
  backgroundImages: array(), backgroundImageCategories: array(['默认']), backgroundImageTags: array(),
  cardCovers: array(), cardCoverCategories: array(['默认']), cardCoverTags: array(),
  Categories: array(), cardCategories: array(), cardTags: array(), cardsTags: array(),
  lastScannedFolder: { kind: 'string' }, lastScanTime: { kind: 'number' },
  pinnedDirectory: object(), extraScanFolders: array(), scannedDirectories: array(),
  customOverrides: object({}), aiRefineSettings: object(),
} satisfies Record<keyof AppData, Field>;
export const APP_DATA_FIELDS = Object.keys(APP_DATA_SCHEMA) as (keyof AppData)[];
export function normalizeAppData(input: any): AppData {
  const data: any = {};
  for (const key of APP_DATA_FIELDS) {
    const schema: Field = APP_DATA_SCHEMA[key], value = input?.[key];
    const valid = schema.kind === 'array' ? Array.isArray(value) : schema.kind === 'object'
      ? !!value && typeof value === 'object' && !Array.isArray(value)
      : typeof value === schema.kind && (schema.kind !== 'number' || Number.isFinite(value));
    data[key] = valid ? value : Array.isArray(schema.fallback) ? [...schema.fallback]
      : schema.fallback && typeof schema.fallback === 'object' ? { ...schema.fallback } : schema.fallback;
  }
  if (!data.groups.length) data.groups = ['默认'];
  return data;
}
