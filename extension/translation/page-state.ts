export type PageMode = 'bilingual' | 'translation';
export type PageState = {
  phase: 'idle' | 'running' | 'paused' | 'done' | 'failed';
  mode: PageMode;
  completed: number;
  total: number;
  error?: string;
};

export type PageCommand =
  | { type: 'page:start'; expectedUrl?: string }
  | { type: 'page:mode'; mode: PageMode }
  | { type: 'page:restore' }
  | { type: 'page:pause' }
  | { type: 'page:resume' }
  | { type: 'page:retry' }
  | { type: 'page:status' };

export const originalState: PageState = { phase: 'idle', mode: 'bilingual', completed: 0, total: 0 };

export function samePageUrl(left: string, right: string) {
  return left.split('#', 1)[0] === right.split('#', 1)[0];
}
