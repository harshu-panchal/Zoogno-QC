import axiosInstance from '@core/api/axios';

const PRODUCT_UPLOAD_TIMEOUT_MS = 120000;

export const sellerApi = {
    login: (data) => axiosInstance.post('/seller/login', data),
    signup: (data) => axiosInstance.post('/seller/signup', data),
    sendVerificationOtp: (data) => axiosInstance.post('/seller/verification/send-otp', data),
    verifyVerificationOtp: (data) => axiosInstance.post('/seller/verification/verify-otp', data),
    // Forgot Password
    sendForgotPasswordOtp: (data) => axiosInstance.post('/seller/forgot-password/send-otp', data),
    verifyForgotPasswordOtp: (data) => axiosInstance.post('/seller/forgot-password/verify-otp', data),
    resetPassword: (data) => axiosInstance.post('/seller/reset-password', data),
    // Products
    getProducts: (params) => axiosInstance.get('/products/seller/me', { params }),
    generateSku: (name) => axiosInstance.get('/products/seller/generate-sku', { params: { name } }),
    getProductById: (id) => axiosInstance.get(`/products/${id}`),
    createProduct: (data) => axiosInstance.post('/products', data, { timeout: PRODUCT_UPLOAD_TIMEOUT_MS }),
    updateProduct: (id, data) => axiosInstance.put(`/products/${id}`, data, { timeout: PRODUCT_UPLOAD_TIMEOUT_MS }),
    deleteProduct: (id) => axiosInstance.delete(`/products/${id}`),
    getProductSettlementPreview: (data) => axiosInstance.post('/products/seller/settlement-preview', data),

    // Categories (Public)
    getCategories: () => axiosInstance.get('/admin/categories'),
    getCategoryTree: () => axiosInstance.get('/admin/categories?tree=true'),

    // Settings (Public)
    getSettings: () => axiosInstance.get('/settings'),
    getPublicPage: (slug) => axiosInstance.get(`/pages/public/${slug}`),

    // Store Status
    getStoreStatus: () => axiosInstance.get('/seller/store-status'),
    updateStoreStatus: (data) => axiosInstance.patch('/seller/store-status', data),

    // Shop Schedule (auto open/close)
    getShopSchedule: () => axiosInstance.get('/seller/shop-schedule'),
    updateShopSchedule: (data) => axiosInstance.put('/seller/shop-schedule', data),

    // Others
    getStats: (range) => axiosInstance.get('/seller/stats', { params: { range } }),
    getOrders: (params) => axiosInstance.get('/orders/seller-orders', { params }),
    updateOrderStatus: (orderId, data) => axiosInstance.put(`/orders/status/${orderId}`, data),
    dispatchOrderToDelivery: (orderId) => axiosInstance.post(`/orders/dispatch/${orderId}`),
    setOrderPreparationTime: (orderId, preparationMinutes) => axiosInstance.put(`/orders/preparation/${orderId}`, { preparationMinutes }),
    getEarnings: () => axiosInstance.get('/seller/earnings'),
    getWalletSummary: () => axiosInstance.get('/seller/wallet/summary'),
    getProfile: () => axiosInstance.get('/seller/profile'),
    updateProfile: (data) => axiosInstance.put('/seller/profile', data),
    // Step-up OTP before changing bank/UPI payout details
    sendBankUpdateOtp: (data) => axiosInstance.post('/seller/profile/bank-update/send-otp', data),
    verifyBankUpdateOtp: (data) => axiosInstance.post('/seller/profile/bank-update/verify-otp', data),
    // GST report download (reportType: seller_sales | documents_issued | commission | zoogno_commission | settlement)
    downloadGstReport: (params) => axiosInstance.get('/seller/gst/download', { params, responseType: 'blob' }),

    // This seller's OWN issued tax invoices / credit notes / debit notes, each with both numbers.
    // The seller is identified by the auth token server-side; no seller id is ever sent.
    getInvoices: (params) => axiosInstance.get('/seller/invoices', { params }),
    // Zoogno's commission invoices to this seller (CR / CU series). Same token-only scoping.
    getCommissionInvoices: (params) => axiosInstance.get('/seller/commission-invoices', { params }),
    getZones: (params = {}) => axiosInstance.get('/seller/zones', { params }),
    uploadMedia: (formData) => axiosInstance.post('/media/upload', formData, { headers: { 'Content-Type': 'multipart/form-data' } }),

    // Stock
    adjustStock: (data) => axiosInstance.post('/products/adjust-stock', data),
    getStockHistory: () => axiosInstance.get('/products/stock-history'),

    // Notifications
    getNotifications: () => axiosInstance.get('/notifications'),
    markNotificationRead: (id) => axiosInstance.put(`/notifications/${id}/read`),
    markAllNotificationsRead: () => axiosInstance.put('/notifications/mark-all-read'),

    // Settlements / Payouts (admin-recorded, read-only for sellers)
    getMySettlementSummary: () => axiosInstance.get('/settlements/me'),
    getMyPenalties: (params) => axiosInstance.get('/penalties/me', { params }),
    // Product-condition photos (mandatory before packing)
    getOrderEvidence: (orderId) => axiosInstance.get(`/order-evidence/${encodeURIComponent(orderId)}`),
    getMySettlementHistory: (params) => axiosInstance.get('/settlements/me/history', { params }),

    // Returns
    getReturns: (params) => axiosInstance.get('/orders/seller-returns', { params }),
    getReturnDetails: (orderId) => axiosInstance.get(`/orders/${orderId}/returns`),
    approveReturn: (orderId, data) => axiosInstance.put(`/orders/returns/${orderId}/approve`, data),
    rejectReturn: (orderId, data) => axiosInstance.put(`/orders/returns/${orderId}/reject`, data),
    assignReturnDelivery: (orderId, data) => axiosInstance.put(`/orders/returns/${orderId}/assign-delivery`, data),
    requestReturnDropOtp: (orderId) => axiosInstance.post(`/orders/workflow/${orderId}/return-drop-otp/request`),

    // QR Paper Bags
    requestBags: (data) => axiosInstance.post('/seller/bag-requests', data),
    getBagRequests: (params) => axiosInstance.get('/seller/bag-requests', { params }),
    getPendingBagRequestCount: () => axiosInstance.get('/seller/bag-requests/pending-count'),
    payForBagRequest: (id) => axiosInstance.post(`/seller/bag-requests/${id}/pay`),
    verifyBagPayment: (id) => axiosInstance.get(`/seller/bag-requests/${id}/verify`),
    getMyBags: (params) => axiosInstance.get('/seller/bags', { params }),
    validateBag: (bagId) => axiosInstance.get(`/seller/bags/${bagId}/validate`),
    scanAndAttachBag: (data) => axiosInstance.post('/seller/bags/attach', data),
    detachBag: (bagId) => axiosInstance.post(`/seller/bags/${bagId}/detach`),
    getLabelData: (orderId) => axiosInstance.get(`/seller/bags/label/${orderId}`),

    // Baskets (Bulky Orders)
    getBasketInventory: (params) => axiosInstance.get('/seller/baskets', { params }),
    validateBasket: (basketId) => axiosInstance.get(`/seller/baskets/${basketId}/validate`),
    scanAndAttachBasket: (data) => axiosInstance.post('/seller/baskets/attach', data),
    detachBasket: (basketId) => axiosInstance.post(`/seller/baskets/${basketId}/detach`),
    
    // Basket Requests & Inventory
    getBasketInventory: (params) => axiosInstance.get('/seller/baskets', { params }),
    getBasketRequests: (params) => axiosInstance.get('/seller/baskets/requests', { params }),
    createBasketRequest: (data) => axiosInstance.post('/seller/baskets/requests', data),
    getPendingBasketRequestCount: () => axiosInstance.get('/seller/baskets/requests/pending-count'),
    payForBasketRequest: (id) => axiosInstance.post(`/seller/baskets/requests/${id}/pay`),
    verifyBasketPayment: (id) => axiosInstance.post(`/seller/baskets/requests/${id}/verify-payment`),

    // Support Tickets
    createTicket: (data) => axiosInstance.post('/tickets/create', data),
    getMyTickets: () => axiosInstance.get('/tickets/my-tickets'),
    replyTicket: (id, text, options = {}) => axiosInstance.post(`/tickets/reply/${id}`, { text, ...options }),
};

