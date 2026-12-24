import axiosInstance from "@core/api/axios";
import { getWithDedupe, invalidateCache } from "@core/api/dedupe";

export const customerApi = {
  checkPhone: (data) => axiosInstance.post("/customer/check-phone", data),
  sendLoginOtp: (data) => axiosInstance.post("/customer/send-login-otp", data),
  sendSignupOtp: (data) =>
    axiosInstance.post("/customer/send-signup-otp", data),
  verifyOtp: (data) => axiosInstance.post("/customer/verify-otp", data),
  firebaseLogin: (data) => axiosInstance.post("/customer/firebase-login", data),
  getProfile: () => getWithDedupe("/customer/profile", {}, { ttl: 5000 }), // Short cache for profile
  updateProfile: (data) => axiosInstance.put("/customer/profile", data),
  acknowledgeAppUpdatePrompt: () =>
    axiosInstance.post("/customer/app-update-prompt/acknowledge", null, { timeout: 3000 }),
  getWalletTransactions: (params) =>
    getWithDedupe("/customer/transactions", params),
  // Customer Unreachable charges (pending recovery on the next order)
  getMyUnreachableCharges: () =>
    axiosInstance.get("/customer-unreachable/my-charges"),
  getCategories: (params) =>
    getWithDedupe("/categories", params, { ttl: 60 * 1000 }), // 1 min for categories
  getProducts: (params) => getWithDedupe("/products", params),
  getProductById: (id, params) => getWithDedupe(`/products/${id}`, params),

  // Sellers & Location
  getNearbySellers: (params) => getWithDedupe("/seller/nearby", params),
  getStorefront: (sellerId, params = {}) =>
    axiosInstance.get(`/seller/storefront/${sellerId}`, { params }),

  // Cart
  getCart: () => getWithDedupe("/cart", {}, { ttl: 2000 }), // Very short cache for cart
  addToCart: (data) => {
    invalidateCache("/cart"); // Invalidate cart cache
    return axiosInstance.post("/cart/add", data);
  },
  updateCartQuantity: (data) => {
    invalidateCache("/cart");
    return axiosInstance.put("/cart/update", data);
  },
  removeFromCart: (productId, variantSku = "") => {
    invalidateCache("/cart");
    const params = {};
    const normalizedVariantSku = String(variantSku || "").trim();
    if (normalizedVariantSku) params.variantSku = normalizedVariantSku;
    return axiosInstance.delete(`/cart/remove/${productId}`, { params });
  },
  clearCart: () => {
    invalidateCache("/cart");
    return axiosInstance.delete("/cart/clear");
  },

  // Wishlist
  getWishlist: (params) => getWithDedupe("/wishlist", params, { ttl: 5000 }),
  addToWishlist: (data) => {
    invalidateCache("/wishlist");
    return axiosInstance.post("/wishlist/add", data);
  },
  toggleWishlist: (data) => {
    invalidateCache("/wishlist");
    return axiosInstance.post("/wishlist/toggle", data);
  },
  removeFromWishlist: (productId) => {
    invalidateCache("/wishlist");
    return axiosInstance.delete(`/wishlist/remove/${productId}`);
  },

  // Zone on/off switch (public) — drives "shop closed" header + popup
  getZoneServiceStatus: (lat, lng) =>
    axiosInstance.get("/zones/service-status", { params: { lat, lng } }),

  // Orders
  // Explicit timeout so checkout never waits forever if the server blocks (e.g. Redis/Bull).
  checkoutPreview: (data) =>
    axiosInstance.post("/orders/checkout/preview", data, { timeout: 120000 }),
  createOrder: (data) =>
    axiosInstance.post("/orders", data, { timeout: 120000 }),
  verifyOnlineOrderPayment: (orderId, data) =>
    axiosInstance.post(`/orders/${orderId}/payment/verify-online`, data),
  markOrderDelivered: (orderId, data) =>
    axiosInstance.post(`/orders/${orderId}/delivered`, data || {}),
  markOrderCodCollected: (orderId, data) =>
    axiosInstance.post(`/orders/${orderId}/cod/mark-collected`, data || {}),
  reconcileOrderCod: (orderId, data) =>
    axiosInstance.post(`/orders/${orderId}/cod/reconcile`, data),
  placeOrder: (data) =>
    axiosInstance.post("/orders/place", data, { timeout: 120000 }),
  getMyOrders: (params = {}) => getWithDedupe("/orders/my-orders", params, { ttl: 30 * 1000 }),
  /**
   * Order details must reflect live workflow, but we still dedupe in-flight requests to avoid
   * network spam when multiple effects/events trigger refresh simultaneously.
   * ttl=0 means "no caching" (only in-flight dedupe).
   */
  getOrderDetails: (orderId) =>
    getWithDedupe(
      `/orders/details/${encodeURIComponent(String(orderId ?? "").trim())}`,
      {},
      { ttl: 0 },
    ),
  getOrderTrackingState: (orderId) =>
    axiosInstance.get(`/orders/tracking/${encodeURIComponent(String(orderId ?? "").trim())}`),
  // Route polyline fallback — used when Firebase cache is not yet populated by the delivery map
  getOrderRoute: (orderId, params, config = {}) =>
    axiosInstance.get(`/orders/workflow/${orderId}/route`, { params, ...config }),
  cancelOrder: (orderId, data) =>
    axiosInstance.put(`/orders/cancel/${orderId}`, data),
  requestReturn: (orderId, data) =>
    axiosInstance.post(`/orders/${orderId}/returns`, data),
  getReturnDetails: (orderId) =>
    axiosInstance.get(`/orders/${encodeURIComponent(String(orderId ?? "").trim())}/returns`),

  // Delivery Ratings
  submitDeliveryRating: (data) =>
    axiosInstance.post("/delivery-ratings", data),
  getOrderDeliveryRating: (orderId) =>
    axiosInstance.get(`/delivery-ratings/order/${encodeURIComponent(String(orderId ?? "").trim())}`),

  // Payments
  createPaymentOrder: (data) =>
    axiosInstance.post("/payments/create-order", data),
  verifyPaymentStatus: (id) => axiosInstance.get(`/payments/status/${id}`),

  // Support & Reviews
  getProductReviews: (productId, params = {}) =>
    getWithDedupe(`/reviews/product/${productId}`, params),
  getOrderReviewEligibility: (orderId) =>
    axiosInstance.get(`/reviews/order/${encodeURIComponent(String(orderId ?? "").trim())}/eligibility`),
  getMyReviews: (params = {}) => getWithDedupe("/reviews/mine", params, { ttl: 0 }),
  submitReview: (data) => axiosInstance.post("/reviews", data),
  updateReview: (reviewId, data) => axiosInstance.patch(`/reviews/${reviewId}`, data),
  createTicket: (data) => axiosInstance.post("/tickets/create", data),
  getMyTickets: () => getWithDedupe("/tickets/my-tickets"),
  replyTicket: (ticketId, text, options = {}) => {
    const {
      mediaUrl = "",
      mediaType = "",
      mimeType = "",
    } = options || {};

    return axiosInstance.post(`/tickets/reply/${encodeURIComponent(String(ticketId))}`, {
      text,
      isAdmin: false,
      mediaUrl,
      mediaType,
      mimeType,
    });
  },

  // Experience sections (home / header pages)
  getExperienceSections: (params) => getWithDedupe("/experience", params),

  // Hero config (separate hero banners + categories per page; fallback to home)
  getHeroConfig: (params) =>
    getWithDedupe("/experience/hero", params, { ttl: 60 * 1000 }),

  // Public offers
  getOffers: () => getWithDedupe("/offers"),
  // Offer sections (category → products, banner + side image)
  getOfferSections: (params) => getWithDedupe("/offer-sections", params),

  // Coupons
  validateCoupon: (data) => axiosInstance.post("/coupons/validate", data),
  getActiveCoupons: (params = {}) => getWithDedupe("/coupons", { status: "active", ...params }),

  // Maps (server-side geocoding)
  geocodeAddress: (address, params = {}) =>
    axiosInstance.get("/maps/geocode", { params: { address, ...params } }),
  geocodePlaceId: (placeId, params = {}) =>
    axiosInstance.get("/maps/geocode", { params: { placeId, ...params } }),
  reverseGeocode: (lat, lng, params = {}) =>
    axiosInstance.get("/maps/reverse-geocode", { params: { lat, lng, ...params } }),

  // Push (FCM) test
  testPushNotification: () => axiosInstance.post("/push/test"),
  getTestPushNotificationStatus: (orderId) =>
    axiosInstance.get(`/push/test-status/${encodeURIComponent(String(orderId || "").trim())}`),

  // Write to the Founder
  submitFounderMessage: (message) =>
    axiosInstance.post("/founder-messages", { message }),
  getMyFounderMessages: () =>
    axiosInstance.get("/founder-messages/my"),
};
