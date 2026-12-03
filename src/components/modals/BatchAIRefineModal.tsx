import React from 'react';
import { AITaskCenter, AITaskCenterProps } from '../ai/AITaskCenter';
import { BaseButton } from '../ui/BaseButton';
interface Props extends AITaskCenterProps { isOpen: boolean; onClose: () => void; onOpenSettings?: (tab?: string) => void }
export function BatchAIRefineModal({ isOpen, onClose, onOpenSettings, ...props }: Props) {
  if (!isOpen) return null;
  return <div className="fixed inset-0 z-[150] bg-black/50 flex items-center justify-center p-3" role="dialog" aria-modal="true" aria-label="AI 任务中心弹窗"><div className="bg-white dark:bg-zinc-900 rounded-xl w-full max-w-4xl max-h-[90dvh] overflow-auto p-4 sm:p-6 space-y-4"><header className="flex justify-between gap-3 items-center"><h2 className="font-semibold">AI 任务中心</h2><BaseButton onClick={onClose}>关闭</BaseButton></header><AITaskCenter {...props} /></div></div>;
}
