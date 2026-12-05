export type PageMode = 'bilingual' | 'translation';
export type PageState = {
  phase: 'idle' | 'running' | 'done' | 'failed';
  mode: PageMode;
  completed: number;
  total: number;
  error?: string;
};

export type PageCommand =
  | { type: 'page:start' }
  | { type: 'page:mode'; mode: PageMode }
  | { type: 'page:restore' }
  | { type: 'page:status' };

export const originalState: PageState = { phase: 'idle', mode: 'bilingual', completed: 0, total: 0 };
