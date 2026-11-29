export interface ApplySideOutcome {
  readonly changed: boolean;
  readonly sourceHits: number;
  readonly targetHits: number;
}

export type ApplyOutcome = 'changed' | 'already' | 'unmatched';

export const unmatchedVersionMessage = '当前 Cursor 版本对不上汉化规则，没有写入文件。';

export function describeApplyOutcome(workbench: ApplySideOutcome, nls: ApplySideOutcome): ApplyOutcome {
  if (workbench.changed || nls.changed) {
    return 'changed';
  }

  const nothingMatched = workbench.sourceHits === 0
    && workbench.targetHits === 0
    && nls.sourceHits === 0
    && nls.targetHits === 0;
  return nothingMatched ? 'unmatched' : 'already';
}
