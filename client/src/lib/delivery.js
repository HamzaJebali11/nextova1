// the delivery fee shown before ordering (the server decides it again with the same rule, utils/pricing.js):
// free from the threshold, else the fee of the chosen area (areaFee, from GET /areas), else the store's fee
export function deliveryFor(subtotal, settings, areaFee) {
  const free = Number(settings?.freeDeliveryThreshold) || 0
  const fee = typeof areaFee === 'number' && Number.isFinite(areaFee) && areaFee >= 0 ? areaFee : Number(settings?.deliveryFee) || 0
  return free > 0 && subtotal >= free ? 0 : fee
}
