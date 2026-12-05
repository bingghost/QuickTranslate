export type SelectionTransfer = {
  text: string;
  sourceLanguage?: string;
  targetLanguage?: string;
  reason?: 'restricted' | 'language' | 'download' | 'local';
};

export const transferPrefix = 'selection:';

export function isSelectionTransfer(value: unknown): value is SelectionTransfer {
  if (!value || typeof value !== 'object') return false;
  const transfer = value as Partial<SelectionTransfer>;
  return typeof transfer.text === 'string' && transfer.text.length > 0 && transfer.text.length <= 4_000
    && [transfer.sourceLanguage, transfer.targetLanguage].every((code) => code === undefined
      || (typeof code === 'string' && /^[a-z]{2,3}(?:-[a-zA-Z0-9]{2,8}){0,3}$/.test(code)));
}
