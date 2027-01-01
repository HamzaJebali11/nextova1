// PRODUCT SCORECARD verdicts (Round 18): the labels and colours of the five verdicts, shown the same way on the
// Product scorecard page, the badge on the Product costs page and the Dashboard "Next actions" widget. The verdict and
// its reason always come from the server (server/src/utils/scorecard.js verdictOf): nothing is decided here.
export const VERDICTS = ['stop', 'restock', 'scale', 'keep', 'add_cost'] // the default sort priority
export const VERDICT_TEXT = {
  en: { stop: 'Stop', restock: 'Restock', scale: 'Scale', keep: 'Keep testing', add_cost: 'Add purchase cost' },
  ar: { stop: 'أوقف', restock: 'أعد التخزين', scale: 'وسّع', keep: 'تابع الاختبار', add_cost: 'أضف تكلفة الشراء' },
}
export const VERDICT_STYLE = {
  scale: 'bg-a-mint-soft text-a-mint-text',
  restock: 'bg-a-blue-soft-3 text-a-blue-strong',
  keep: 'bg-a-inset text-a-text-slate',
  stop: 'bg-a-bad-soft-2 text-a-bad-text-2',
  add_cost: 'border border-dashed border-a-line-slate bg-a-inset text-a-text-slate',
}
export const VERDICT_DOT = { scale: 'var(--a-mint)', restock: 'var(--a-chart-blue)', keep: 'var(--a-grey-dot)', stop: 'var(--a-chart-red)', add_cost: 'var(--a-line-slate)' }
