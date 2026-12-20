import Order from '../orders/order.model.js'

// THE number of the red circle on "Orders" in the admin menu, also used for the Home Screen icon badge (web push).
// One place, so both always show the same number: orders with the status "New" (waiting for you).
export const PENDING_FILTER = { status: 'new' }
export const pendingOrdersCount = () => Order.countDocuments(PENDING_FILTER)
