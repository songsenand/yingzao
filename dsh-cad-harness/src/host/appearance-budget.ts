// The envelope budget's verdict, as a pure function.
//
// WHY it is separate: two ways to get a false all-clear lived in the middle of a
// 200-line tool body and could not be tested without Python + renders.
//   1. a budget that compared NOTHING (no groups, no whole-machine envelope) still
//      set verdict "not-excluded" with the note "all groups are within";
//   2. a group declared by the manifest but missing from the budget was in no
//      comparison at all (it is not "unassigned" either — that list only holds
//      parts with no group), so its parts were silently unmeasured.
// Both are the same failure: "nothing measured" printed as "within". The rule
// here is the project's: a skipped check is never a pass.

export interface BudgetVerdictInput {
  /** One entry per overrun, in the order they were found. */
  statuses: ('unjustified' | 'pending' | 'accepted' | string)[];
  /** True when at least one envelope (a group's or the whole machine's) was compared. */
  compared: boolean;
  /** Manifest groups the budget does not list. */
  unbudgeted: string[];
}

export interface BudgetVerdict {
  verdict: 'excluded' | 'check' | 'not-excluded';
  note: string;
}

export function budgetVerdict({ statuses, compared, unbudgeted }: BudgetVerdictInput): BudgetVerdict {
  const blocking = statuses.filter((status) => status !== 'accepted');
  if (blocking.length > 0) {
    const unjustified = blocking.filter((status) => status === 'unjustified').length;
    const pending = blocking.filter((status) => status === 'pending').length;
    return {
      verdict: 'excluded',
      note: `包络超界 ${statuses.length} 项：未声明 ${unjustified}、待批准 ${pending}。`
        + '超预算是允许的，但必须写明理由并由人批准（budget.json 的 overruns 数组）。',
    };
  }
  if (!compared) {
    return {
      verdict: 'check',
      note: '没有任何包络被比较（没有组、也没有整机包络）——没量过不是通过。',
    };
  }
  if (unbudgeted.length > 0) {
    return {
      verdict: 'check',
      note: `${unbudgeted.length} 个组不在预算里、未被量（${unbudgeted.join('、')}）——其余组在界内不构成通过。`,
    };
  }
  if (statuses.length > 0) {
    return { verdict: 'not-excluded', note: `${statuses.length} 项超界全部已批准。` };
  }
  return { verdict: 'not-excluded', note: '所有组都在声明包络内。' };
}
