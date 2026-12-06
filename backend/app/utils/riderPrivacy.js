/**
 * A rider's personal photo and KYC documents are visible only to that rider and to admins.
 * Call this on lean orders with a populated `deliveryBoy` before sending them to anyone.
 */
export function redactRiderPrivateFields(order, { role, userId } = {}) {
  const rider = order?.deliveryBoy;
  if (!rider || typeof rider !== "object") return order;

  const viewer = String(role || "").toLowerCase();
  if (viewer === "admin") return order;
  if (viewer === "delivery" && String(rider._id) === String(userId || "")) return order;

  const { profileImage, documents, ...publicRider } = rider;
  order.deliveryBoy = publicRider;
  return order;
}
