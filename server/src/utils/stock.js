import Product from '../modules/products/product.model.js'

// atomic, so two buyers can't take the last item.
// session (optional): run inside a MongoDB transaction (order edit: give back the old lines + take the new ones at once)
export async function reserveStock(productId, variantName, qty, session) {
  const opts = session ? { session } : undefined
  const res = variantName
    ? await Product.updateOne(
        { _id: productId, variants: { $elemMatch: { name: variantName, stock: { $gte: qty } } } },
        { $inc: { 'variants.$.stock': -qty, stock: -qty, soldCount: qty } }, opts)
    : await Product.updateOne(
        { _id: productId, stock: { $gte: qty } },
        { $inc: { stock: -qty, soldCount: qty } }, opts)
  return res.modifiedCount === 1
}

export async function releaseStock(productId, variantName, qty, session) {
  const opts = session ? { session } : undefined
  if (variantName) {
    await Product.updateOne({ _id: productId, 'variants.name': variantName },
      { $inc: { 'variants.$.stock': qty, stock: qty, soldCount: -qty } }, opts)
  } else {
    await Product.updateOne({ _id: productId }, { $inc: { stock: qty, soldCount: -qty } }, opts)
  }
}