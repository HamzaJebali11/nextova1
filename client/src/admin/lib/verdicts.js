// PRODUCT SCORECARD verdicts (Round 18): the labels and colours of the five verdicts, shown the same way on the
// Product scorecard page, the badge on the Product costs page and the Dashboard "Next actions" widget. The verdict and
// its reason always come from the server (server/src/utils/scorecard.js verdictOf): nothing is decided here.
export const VERDICTS = ['stop', 'restock', 'scale', 'keep', 'add_cost'] // the default sort priority
export const VERDICT_TEXT = {
  en: { stop: 'Stop', restock: 'Restock', scale: 'Scale', keep: 'Keep testing', add_cost: 'Add purchase cost' },
  ar: { stop: 'أوقف', restock: 'أعد التخزين', scale: 'وسّع', keep: 'تابع الاختبار', add_cost: 'أضف تكلفة الشراء' },
}
export const VERDICT_STYLE = {
  scale: 'bg-[#D1FAE5] text-[#047857]',
  restock: 'bg-[#DBEAFE] text-[#1D4ED8]',
  keep: 'bg-[#F1F4FA] text-[#334155]',
  stop: 'bg-[#FEE2E2] text-[#B91C1C]',
  add_cost: 'border border-dashed border-[#CBD5E1] bg-[#F1F4FA] text-[#334155]',
}
export const VERDICT_DOT = { scale: '#10B981', restock: '#2563EB', keep: '#94A3B8', stop: '#DC2626', add_cost: '#CBD5E1' }
