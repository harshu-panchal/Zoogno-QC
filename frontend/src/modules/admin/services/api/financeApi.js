import axiosInstance from '@core/api/axios';

/**
 * Admin finance, wallet, payouts, and cash-collection endpoints.
 * Per-domain split (P4.5).
 */
export const adminFinanceApi = {
    getAdminWalletData: (params) =>
        axiosInstance.get('/admin/wallet-data', { params }),

    getFinanceSummary: () => axiosInstance.get('/admin/finance/summary'),
    getFinanceLedger: (params) =>
        axiosInstance.get('/admin/finance/ledger', { params }),
    getFinancePayouts: (params) =>
        axiosInstance.get('/admin/finance/payouts', { params }),
    processFinancePayouts: (data) =>
        axiosInstance.post('/admin/finance/payouts/process', data),
    exportFinanceStatement: (params) =>
        axiosInstance.get('/admin/finance/export-statement', {
            params,
            responseType: 'blob',
        }),
    getAdminEarnings: (params) =>
        axiosInstance.get('/admin/finance/earnings', { params }),
    exportAdminEarnings: (params) =>
        axiosInstance.get('/admin/finance/export-earnings', {
            params,
            responseType: 'blob',
        }),

    // Delivery payouts / funds
    getDeliveryTransactions: (params) =>
        axiosInstance.get('/admin/delivery-transactions', { params }),
    settleTransaction: (id) =>
        axiosInstance.put(`/admin/transactions/${id}/settle`),
    bulkSettleDelivery: () =>
        axiosInstance.put('/admin/transactions/bulk-settle-delivery'),

    getSellerTransactions: (params) =>
        axiosInstance.get('/admin/seller-transactions', { params }),

    // Settlements / Payouts (admin-only manual payout system)
    getSellerBeneficiaries: (params) =>
        axiosInstance.get('/settlements/sellers', { params }),
    getDeliveryBeneficiaries: (params) =>
        axiosInstance.get('/settlements/delivery-partners', { params }),
    getSettlementSummary: () => axiosInstance.get('/settlements/summary'),
    getSellerSettlementDetail: (sellerId) =>
        axiosInstance.get(`/settlements/seller/${sellerId}`),
    getDeliverySettlementDetail: (partnerId) =>
        axiosInstance.get(`/settlements/delivery-partner/${partnerId}`),
    getRiderEarningHistory: (partnerId, params) =>
        axiosInstance.get(`/settlements/earnings/${partnerId}`, { params }),
    getSettlementHistory: (userId, params) =>
        axiosInstance.get(`/settlements/history/${userId}`, { params }),
    createSettlementPayout: (data) =>
        axiosInstance.post('/settlements/payout', data),
    getAllSettlementPayouts: (params) =>
        axiosInstance.get('/settlements/payouts', { params }),
    getSettlementPayoutById: (payoutId) =>
        axiosInstance.get(`/settlements/payout/${payoutId}`),
    cancelSettlementPayout: (payoutId, data) =>
        axiosInstance.put(`/settlements/payout/${payoutId}/cancel`, data),

    // Cash Collection Hub
    getDeliveryCashBalances: (params) =>
        axiosInstance.get('/admin/delivery-cash', { params }),
    getRiderCashDetails: (id) =>
        axiosInstance.get(`/admin/rider-cash-details/${id}`),
    settleRiderCash: (data) => axiosInstance.post('/admin/settle-cash', data),
    getCashSettlementHistory: (params) =>
        axiosInstance.get('/admin/cash-history', { params }),
    getCodCollectionHistory: (params) =>
        axiosInstance.get('/admin/cod-collections', { params }),

    // GST Config (CA-configurable)
    getGstConfig: () =>
        axiosInstance.get('/admin/finance/gst/config'),
    updateGstConfig: (data) =>
        axiosInstance.put('/admin/finance/gst/config', data),

    // GST Transactions (raw ledger)
    getGstTransactions: (params) =>
        axiosInstance.get('/admin/finance/gst/transactions', { params }),

    // Invoice register - every seller's dual-numbered tax invoices / credit & debit notes.
    // `search` matches either number (Zoogno reference or seller invoice no.), the linked
    // original numbers, the order id or the seller name.
    getInvoices: (params) =>
        axiosInstance.get('/admin/finance/invoices', { params }),
    getInvoice: (invoiceId) =>
        axiosInstance.get(`/admin/finance/invoices/${encodeURIComponent(invoiceId)}`),

    // Zoogno's own documents under its GSTIN: ZF (restaurant orders, 9(5)), ZS (order fees),
    // CR / CU (commission to registered / unregistered sellers). `series` is a comma list.
    getZoognoDocuments: (params) =>
        axiosInstance.get('/admin/finance/zoogno-documents', { params }),
    getZoognoDocument: (documentId) =>
        axiosInstance.get(`/admin/finance/zoogno-documents/${encodeURIComponent(documentId)}`),

    // GST Report Downloads (individual CSVs, or &format=json for the JSON equivalent)
    downloadGstReport: (reportType, params = {}) =>
        axiosInstance.get('/admin/finance/gst/download', {
            params: { reportType, ...params },
            responseType: params.format === 'json' ? 'json' : 'blob',
        }),

    // CA Package (all CSVs as base64 JSON, or the full JSON package with &format=json)
    downloadCaPackage: (params = {}) =>
        axiosInstance.get('/admin/finance/gst/download', {
            params: { reportType: 'ca_package', ...params },
        }),

    // GST export field-mapping templates (admin-configurable labels/order/visibility)
    listGstExportTemplates: (reportType) =>
        axiosInstance.get('/admin/finance/gst/export-templates', { params: { reportType } }),
    saveGstExportTemplate: (template) =>
        axiosInstance.post('/admin/finance/gst/export-templates', template),
    deleteGstExportTemplate: (id) =>
        axiosInstance.delete(`/admin/finance/gst/export-templates/${encodeURIComponent(id)}`),
};

export default adminFinanceApi;
