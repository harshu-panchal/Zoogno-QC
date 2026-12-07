import React from "react";
import { Clipboard, Tag, Heart, Wallet } from "lucide-react";
import { motion } from "framer-motion";

/**
 * CheckoutPricingBreakdown
 *
 * Props:
 *   pricingPreview    – breakdown object from the preview API (or null)
 *   isPreviewLoading  – boolean
 *   selectedTip       – number
 *   onSelectTip       – (value) => void
 *   tipAmounts        – array of { value, label }
 *   walletAmountToUse – number
 *   finalAmountToPay  – number
 *   cartTotal         – number (fallback when preview is loading)
 *   selectedCoupon    – coupon object or null
 *   discountAmount    – number
 */
const CheckoutPricingBreakdown = React.memo(function CheckoutPricingBreakdown({
  pricingPreview,
  isPreviewLoading,
  selectedTip,
  onSelectTip,
  tipAmounts,
  walletAmountToUse,
  finalAmountToPay,
  cartTotal,
  selectedCoupon,
  discountAmount,
}) {
  const deliveryFee = pricingPreview?.deliveryFeeCharged || 0;
  const handlingFee = pricingPreview?.handlingFeeCharged || 0;
  const platformFee = pricingPreview?.platformFeeCharged || 0;
  const tipAmount = pricingPreview?.tipTotal || selectedTip || 0;
  const packagingCharge = pricingPreview?.packagingCharge || 0;
  // GST added on top (only on orders priced after the switch; older pricing is GST-inclusive).
  const foodGst = pricingPreview?.foodGstTotal || 0;
  const foodGstRate = pricingPreview?.foodGstRate ?? 5;
  const feeGst = pricingPreview?.serviceFeeGstTotal || 0;
  const money = (v) => Number(v || 0).toFixed(2);

  return (
    <>
      {/* Tip for Partner */}
      <motion.div className="bg-gradient-to-r from-pink-50 to-purple-50 rounded-2xl p-4 border border-pink-100">
        <div className="flex items-center gap-2 mb-3">
          <Heart size={18} className="text-pink-500 fill-pink-500" />
          <h3 className="font-black text-slate-800">Tip your delivery partner</h3>
        </div>
        <p className="text-xs text-slate-600 mb-3">100% of the tip goes to them</p>
        <div className="grid grid-cols-4 gap-2">
          {tipAmounts.map((tip) => (
            <button
              key={tip.value}
              onClick={() => onSelectTip(tip.value)}
              className={`py-2 rounded-xl border-2 transition-all font-bold text-sm ${
                selectedTip === tip.value
                  ? "border-pink-500 bg-pink-100 text-pink-700"
                  : "border-pink-200 bg-white text-slate-700 hover:border-pink-300"
              }`}>
              {tip.label}
            </button>
          ))}
        </div>
      </motion.div>

      {/* Bill Details */}
      <motion.div className="bg-white rounded-[2rem] p-6 shadow-xl shadow-gray-200/50 border border-slate-100">
        <div className="flex items-center gap-2 mb-6">
          <div className="h-10 w-10 rounded-2xl bg-brand-50 flex items-center justify-center">
            <Clipboard size={20} className="text-primary" />
          </div>
          <h3 className="font-[1000] text-slate-800 text-xl tracking-tight uppercase">
            Order Summary
          </h3>
        </div>

        <div className="space-y-4">
          <div className="flex justify-between items-center px-2">
            <span className="text-slate-500 font-bold text-[13px] uppercase tracking-wider">
              Item Total
            </span>
            <span className="font-black text-slate-800">
              ₹{pricingPreview?.mrpSubtotal ?? pricingPreview?.productSubtotal ?? cartTotal}
            </span>
          </div>
          {(pricingPreview?.itemDiscountTotal > 0) && (
            <div className="flex justify-between items-center px-2">
              <span className="text-green-600 font-bold text-[13px] uppercase tracking-wider">
                Item Discount
              </span>
              <span className="font-black text-green-600">
                -₹{pricingPreview.itemDiscountTotal}
              </span>
            </div>
          )}
          <div className="flex justify-between items-center px-2">
            <span className="text-slate-500 font-bold text-[13px] uppercase tracking-wider">
              Delivery Fee
            </span>
            <span className="font-black text-slate-800">₹{deliveryFee}</span>
          </div>
          {pricingPreview &&
            typeof pricingPreview.distanceKmActual === "number" &&
            typeof pricingPreview.distanceKmRounded === "number" && (
              <div className="px-2 -mt-3 flex items-center justify-between text-[11px] font-semibold text-slate-400">
                <span>
                  Distance: {pricingPreview.distanceKmActual.toFixed(2)} km
                  {pricingPreview.distanceKmRounded
                    ? ` (billed ${pricingPreview.distanceKmRounded.toFixed(2)} km)`
                    : ""}
                </span>
                <span className="uppercase tracking-wider">
                  {pricingPreview?.snapshots?.deliverySettings?.deliveryPricingMode ||
                    pricingPreview?.snapshots?.deliverySettings?.pricingMode ||
                    ""}
                </span>
              </div>
            )}
          <div className="flex justify-between items-center px-2">
            <span className="text-slate-500 font-bold text-[13px] uppercase tracking-wider">
              Handling Fee
            </span>
            <span className="font-black text-slate-800">₹{handlingFee}</span>
          </div>

          {(platformFee > 0) && (
            <div className="flex justify-between items-center px-2">
              <span className="text-slate-500 font-bold text-[13px] uppercase tracking-wider">
                Platform Fee
              </span>
              <span className="font-black text-slate-800">₹{platformFee}</span>
            </div>
          )}

          {packagingCharge > 0 && (
            <div className="flex justify-between items-center px-2">
              <span className="text-slate-500 font-bold text-[13px] uppercase tracking-wider">
                Restaurant Packaging
              </span>
              <span className="font-black text-slate-800">₹{money(packagingCharge)}</span>
            </div>
          )}

          {(pricingPreview?.surgeChargeCharged > 0) && (
            <div className="flex justify-between items-center px-2">
              <span className="text-rose-500 font-bold text-[13px] uppercase tracking-wider flex items-center gap-1">
                Surge Charge
              </span>
              <span className="font-black text-rose-500">₹{pricingPreview.surgeChargeCharged}</span>
            </div>
          )}

          {(pricingPreview?.unreachableChargeCharged > 0) && (
            <div className="px-3 py-2 bg-amber-50 rounded-xl border border-amber-200">
              <div className="flex justify-between items-center">
                <span className="text-amber-700 font-black text-xs uppercase tracking-wider">
                  Customer Unreachable Charge
                </span>
                <span className="font-black text-amber-700">
                  +₹{pricingPreview.unreachableChargeCharged}
                </span>
              </div>
              <p className="text-[11px] text-amber-700/80 mt-1 leading-snug">
                You have a pending delivery charge from a previous order where the delivery partner
                could not reach you. It is added to this order.
              </p>
            </div>
          )}

          {pricingPreview?.offerDiscount > 0 && (
            <motion.div
              initial={{ opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              className="flex justify-between items-center px-3 py-2 bg-purple-50 rounded-xl border border-purple-100">
              <span className="text-purple-700 font-black text-xs flex items-center gap-2 uppercase tracking-wider">
                <Tag size={14} />
                {pricingPreview?.offerSnapshot?.offerText
                  ? `Store Offer (${pricingPreview.offerSnapshot.offerText})`
                  : "Store Offer (by Seller)"}
              </span>
              <span className="font-black text-purple-700">-₹{pricingPreview.offerDiscount}</span>
            </motion.div>
          )}

          {selectedCoupon && (
            <motion.div
              initial={{ opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              className="flex justify-between items-center px-3 py-2 bg-brand-50 rounded-xl border border-brand-100">
              <span className="text-primary font-black text-xs flex items-center gap-2 uppercase tracking-wider">
                <Tag size={14} />
                Platform Coupon
              </span>
              <span className="font-black text-primary">
                -₹{pricingPreview?.couponDiscount ?? discountAmount}
              </span>
            </motion.div>
          )}

          {foodGst > 0 && (
            <div className="flex justify-between items-center px-2">
              <span className="text-slate-500 font-bold text-[13px] uppercase tracking-wider">
                GST on Food ({foodGstRate}%)
              </span>
              <span className="font-black text-slate-800">₹{money(foodGst)}</span>
            </div>
          )}

          {feeGst > 0 && (
            <div className="flex justify-between items-center px-2">
              <span className="text-slate-500 font-bold text-[13px] uppercase tracking-wider">
                GST on Fees
              </span>
              <span className="font-black text-slate-800">₹{money(feeGst)}</span>
            </div>
          )}

          {tipAmount > 0 && (
            <div className="flex justify-between items-center px-3 py-2 bg-pink-50 rounded-xl border border-pink-100 italic">
              <span className="text-pink-600 font-bold text-xs flex items-center gap-2">
                <Heart size={14} className="fill-pink-500" />
                Partner Support
              </span>
              <span className="font-black text-pink-600">₹{tipAmount}</span>
            </div>
          )}

          {walletAmountToUse > 0 && (
            <motion.div
              initial={{ opacity: 0, x: -5 }}
              animate={{ opacity: 1, x: 0 }}
              className="flex justify-between items-center px-3 py-2 bg-brand-50 rounded-xl border border-brand-100 mb-2">
              <span className="text-primary font-black text-[11px] flex items-center gap-2 uppercase tracking-tight">
                <Wallet size={14} />
                Wallet Applied
              </span>
              <span className="font-black text-primary">-₹{walletAmountToUse}</span>
            </motion.div>
          )}

          <div className="mt-4 pt-6 border-t-2 border-dashed border-slate-100">
            <div className="flex justify-between items-center">
              <div className="flex flex-col">
                <span className="font-[1000] text-slate-800 text-lg uppercase tracking-tight">
                  {finalAmountToPay === 0 ? "Fully Covered" : "Total Payable"}
                </span>
                <span className="text-[10px] text-slate-400 font-bold uppercase tracking-[0.2em]">
                  {finalAmountToPay === 0 ? "Paid via Wallet" : "Safe & Secure Payment"}
                </span>
              </div>
              <span className="font-[1000] text-primary text-3xl tracking-tighter italic">
                {isPreviewLoading ? "Calculating..." : `₹${Math.ceil(finalAmountToPay)}`}
              </span>
            </div>
          </div>
        </div>
      </motion.div>
    </>
  );
});

export default CheckoutPricingBreakdown;
