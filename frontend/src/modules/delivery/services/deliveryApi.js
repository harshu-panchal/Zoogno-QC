import axiosInstance from "@core/api/axios";

export const deliveryApi = {
  sendLoginOtp: (data) => axiosInstance.post("/delivery/send-login-otp", data),
  sendSignupOtp: (data) =>
    axiosInstance.post("/delivery/send-signup-otp", data),
  verifyOtp: (data) => axiosInstance.post("/delivery/verify-otp", data),
  firebaseLogin: (data) => axiosInstance.post("/delivery/firebase-login", data),
  firebaseSignup: (formData) =>
    axiosInstance.post("/delivery/firebase-signup", formData),
  getProfile: () => axiosInstance.get("/delivery/profile"),
  updateProfile: (data) => axiosInstance.put("/delivery/profile", data),
  getStats: () => axiosInstance.get("/delivery/stats"),
  getEarnings: (timeframe, startDate, endDate, isHistory) => axiosInstance.get("/delivery/earnings", { params: { timeframe, startDate, endDate, isHistory } }),
  getCodCashSummary: () => axiosInstance.get("/delivery/cod/summary"),
  payCodCashToAdmin: (data) => axiosInstance.post("/delivery/cod/pay", data),
  verifyCodPayment: (merchantOrderId) => axiosInstance.post("/delivery/cod/verify-payment", { merchantOrderId }),
  createCodQr: (orderId) =>
    axiosInstance.post(`/delivery/orders/${encodeURIComponent(String(orderId))}/cod-qr`),
  getCodQrStatus: (orderId) =>
    axiosInstance.get(`/delivery/orders/${encodeURIComponent(String(orderId))}/cod-qr/status`),
  getWalletSummary: () => axiosInstance.get("/delivery/wallet/summary"),
  getOrderHistory: (params, config = {}) =>
    axiosInstance.get("/delivery/order-history", { params, ...config }),
  getAvailableOrders: (params = {}, config = {}) =>
    axiosInstance.get("/orders/available", { params, ...config }),
  acceptOrder: (orderId, idempotencyKey) =>
    axiosInstance.put(
      `/orders/accept/${encodeURIComponent(String(orderId))}`,
      {},
      {
        headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
      },
    ),
  skipOrder: (orderId) =>
    axiosInstance.put(`/orders/skip/${encodeURIComponent(String(orderId))}`),
  postLocation: (body, config = {}) =>
    axiosInstance.post("/delivery/location", body, config),
  confirmPickup: (orderId, body) =>
    axiosInstance.post(`/orders/workflow/${orderId}/pickup/confirm`, body),
  markArrivedAtStore: (orderId, body) =>
    axiosInstance.post(`/orders/workflow/${orderId}/pickup/ready`, body),
  advanceDeliveryRiderUi: (orderId) =>
    axiosInstance.post(`/orders/workflow/${orderId}/rider/advance-ui`, {}),
  requestDeliveryOtp: (orderId, body) =>
    axiosInstance.post(`/orders/workflow/${orderId}/otp/request`, body),
  verifyDeliveryOtp: (orderId, body) =>
    axiosInstance.post(`/orders/workflow/${orderId}/otp/verify`, body),
  generateDeliveryOtp: (orderId, body) =>
    axiosInstance.post(`/delivery/orders/${orderId}/generate-otp`, body),
  validateDeliveryOtp: (orderId, body) =>
    axiosInstance.post(`/delivery/orders/${orderId}/validate-otp`, body),
  getOrderRoute: (orderId, params, config = {}) =>
    axiosInstance.get(`/orders/workflow/${orderId}/route`, { params, ...config }),
  getOrderDetails: (orderId) =>
    axiosInstance.get(
      `/orders/details/${encodeURIComponent(String(orderId))}`,
    ),
  getNotifications: (config = {}) => axiosInstance.get("/notifications", config),
  markNotificationRead: (id) => axiosInstance.put(`/notifications/${id}/read`),
  markAllNotificationsRead: () =>
    axiosInstance.put("/notifications/mark-all-read"),
  // Settlements / Payouts (admin-recorded, read-only for delivery partners)
  getMySettlementSummary: () => axiosInstance.get("/settlements/me"),
  getMyPenalties: (params) => axiosInstance.get("/penalties/me", { params }),
  getMyEarningHistory: (params) =>
    axiosInstance.get("/settlements/me/earnings", { params }),
  getMySettlementHistory: (params) =>
    axiosInstance.get("/settlements/me/history", { params }),
  updateStatus: (orderId, data) =>
    axiosInstance.put(`/orders/status/${orderId}`, data),
  updateReturnStatus: (orderId, data) =>
    axiosInstance.put(`/orders/return-status/${orderId}`, data),
  acceptReturnPickup: (orderId) =>
    axiosInstance.put(`/orders/returns/${orderId}/accept-pickup`),
  rejectReturnPickup: (orderId) =>
    axiosInstance.put(`/orders/returns/${orderId}/reject-pickup`),
  requestReturnOtp: (orderId, body) =>
    axiosInstance.post(`/orders/workflow/${orderId}/return-otp/request`, body),
  verifyReturnOtp: (orderId, body) =>
    axiosInstance.post(`/orders/workflow/${orderId}/return-otp/verify`, body),
  uploadReturnPickupProof: (orderId, data) =>
    axiosInstance.post(`/orders/returns/${orderId}/pickup-proof`, data),
  requestReturnDropOtp: (orderId, body) =>
    axiosInstance.post(`/orders/workflow/${orderId}/return-drop-otp/request`, body),
  verifyReturnDropOtp: (orderId, body) =>
    axiosInstance.post(`/orders/workflow/${orderId}/return-drop-otp/verify`, body),

  // QR Bag Scans
  scanBagAtPickup: (orderId, bagId) =>
    axiosInstance.post(`/orders/workflow/${orderId}/bag/pickup-scan`, { bagId }),
  scanBagAtDelivery: (orderId, bagId) =>
    axiosInstance.post(`/orders/workflow/${orderId}/bag/delivery-scan`, { bagId }),

  // Baskets Verify
  verifyBaskets: (orderId, data) =>
    axiosInstance.post(`/orders/workflow/${orderId}/baskets/verify`, data),
  verifyBasketsAtDelivery: (orderId, data) =>
    axiosInstance.post(`/orders/workflow/${orderId}/baskets/verify-delivery`, data),

  // Support Tickets
  getMyTickets: () => axiosInstance.get("/tickets/my-tickets"),
  createTicket: (data) => axiosInstance.post("/tickets/create", data),
  replyTicket: (ticketId, text, opts = {}) =>
    axiosInstance.post(`/tickets/reply/${ticketId}`, { text, ...opts }),

  // Chats
  getMyChats: () => axiosInstance.get("/chat/order/my-chats"),

  // Slots
  getAvailableSlots: () => axiosInstance.get("/delivery/slots"),
  getDriverSlots: () => axiosInstance.get("/delivery/driver-slots"),
  bookSlot: (data) => axiosInstance.post("/delivery/driver-slots/book", data),
  cancelUpcomingSlot: (id) => axiosInstance.delete(`/delivery/driver-slots/${id}`),
  getDriverStatus: () => axiosInstance.get("/delivery/driver-status"),
  triggerSos: (data) => axiosInstance.post("/delivery/sos", data),

  // Bonuses
  getMyBonuses: () => axiosInstance.get("/delivery-bonus/my-bonuses"),
  getMyActiveIncentives: () => axiosInstance.get("/incentives/my-active"),
  getMyIncentiveHistory: (params) =>
    axiosInstance.get("/incentives/my-history", { params }),

  // Customer Unreachable (rider can report, only admin can finalize)
  getUnreachableState: (orderId) =>
    axiosInstance.get(`/customer-unreachable/rider/${encodeURIComponent(String(orderId))}`),
  markReachedCustomer: (orderId, body) =>
    axiosInstance.post(`/customer-unreachable/rider/${encodeURIComponent(String(orderId))}/reached`, body),
  recordCustomerCall: (orderId) =>
    axiosInstance.post(`/customer-unreachable/rider/${encodeURIComponent(String(orderId))}/call`, {}),
  markCustomerUnreachable: (orderId, body) =>
    axiosInstance.post(`/customer-unreachable/rider/${encodeURIComponent(String(orderId))}/unreachable`, body),

  // Ratings
  getMyRating: () => axiosInstance.get("/delivery-ratings/my-rating"),
  getMyReviews: (id, params) =>
    axiosInstance.get(`/delivery-ratings/delivery-boy/${encodeURIComponent(id)}`, { params }),
};
