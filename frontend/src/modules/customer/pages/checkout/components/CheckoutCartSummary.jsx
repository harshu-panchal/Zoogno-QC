import React, { useState } from "react";
import { Plus, Minus, FileText, Utensils, X } from "lucide-react";
import { applyCloudinaryTransform } from "@/core/utils/imageUtils";

/**
 * CheckoutCartSummary
 *
 * Props:
 *   cart                 – array of cart items
 *   onUpdateQuantity     – (id, delta, variantSku) => void
 *   onRemoveFromCart     – (id, variantSku) => void
 *   onMoveToWishlist     – (item) => void
 *   onAddMoreItems       – () => void
 *   restaurantNote       – string
 *   onChangeNote         – (note: string) => void
 *   dontSendCutlery      – boolean
 *   onToggleCutlery      – () => void
 */
const CheckoutCartSummary = React.memo(function CheckoutCartSummary({
  cart,
  onUpdateQuantity,
  onRemoveFromCart,
  onMoveToWishlist,
  onAddMoreItems,
  restaurantNote = "",
  onChangeNote,
  dontSendCutlery = false,
  onToggleCutlery,
}) {
  const [isNoteOpen, setIsNoteOpen] = useState(false);

  return (
    <div className="bg-white rounded-2xl p-4 shadow-sm border border-slate-100 space-y-4">
      {cart.map((item) => (
        <div
          key={`${item.id}::${String(item.variantSku || "").trim()}`}
          className="flex items-start gap-3 pb-4 border-b border-slate-100 last:border-0 last:pb-0">
          <div className="h-20 w-20 rounded-xl overflow-hidden bg-slate-50 flex-shrink-0">
            <img
              src={applyCloudinaryTransform(item.image, "f_auto,q_auto,w_150")}
              alt={item.name}
              loading="lazy"
              className="h-full w-full object-cover"
            />
          </div>
          <div className="flex-1 min-w-0">
            <h4 className="font-bold text-slate-800 mb-1">{item.name}</h4>
            {(item.variantName || item.variantSku) && (
              <p className="text-xs text-slate-500 mb-1">
                Variant: {item.variantName || item.variantSku}
              </p>
            )}
            <button
              onClick={() => onMoveToWishlist(item)}
              className="text-xs text-slate-500 underline hover:text-primary transition-colors">
              Move to wishlist
            </button>
          </div>
          <div className="flex flex-col items-end gap-2">
            <div className="flex items-center gap-2 bg-primary rounded-lg px-2 py-1">
              <button
                onClick={() =>
                  item.quantity > 1
                    ? onUpdateQuantity(item.id, -1, item.variantSku)
                    : onRemoveFromCart(item.id, item.variantSku)
                }
                className="text-white p-1 hover:bg-white/20 rounded transition-colors">
                <Minus size={14} strokeWidth={3} />
              </button>
              <span className="text-white font-bold min-w-[20px] text-center">
                {item.quantity}
              </span>
              <button
                onClick={() => onUpdateQuantity(item.id, 1, item.variantSku)}
                className="text-white p-1 hover:bg-white/20 rounded transition-colors">
                <Plus size={14} strokeWidth={3} />
              </button>
            </div>
            {(() => {
              const mrp = Number(item.price || 0);
              const sale = Number(item.salePrice || 0);
              const qty = Math.max(0, Number(item.quantity || 0));
              const hasDiscount =
                Number.isFinite(mrp) &&
                Number.isFinite(sale) &&
                sale > 0 &&
                sale < mrp;
              const unit = hasDiscount ? sale : mrp;
              const total = Math.round(unit * qty);
              const totalMrp = Math.round(mrp * qty);
              return (
                <div className="text-right leading-tight">
                  <p className="text-base font-black text-slate-800">₹{total}</p>
                  {hasDiscount && (
                    <p className="text-[11px] font-bold text-slate-400 line-through">
                      ₹{totalMrp}
                    </p>
                  )}
                </div>
              );
            })()}
          </div>
        </div>
      ))}

      {/* Quick actions row: Add more items, Note for restaurant, Cutlery toggle */}
      <div className="pt-3 border-t border-slate-100 space-y-2.5">
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
          {onAddMoreItems && (
            <button
              type="button"
              onClick={onAddMoreItems}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-rose-600 hover:bg-rose-50/60 transition-colors whitespace-nowrap flex-shrink-0">
              <Plus size={14} strokeWidth={2.5} />
              <span>Add more items</span>
            </button>
          )}

          {onChangeNote && (
            <button
              type="button"
              onClick={() => setIsNoteOpen((v) => !v)}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap flex-shrink-0 ${
                restaurantNote.trim()
                  ? "border-primary/40 bg-primary/5 text-primary"
                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}>
              <FileText size={14} />
              <span>
                {restaurantNote.trim()
                  ? `Note: ${restaurantNote.trim().slice(0, 22)}${restaurantNote.trim().length > 22 ? "..." : ""}`
                  : "Add a note for the restaurant"}
              </span>
            </button>
          )}

          {onToggleCutlery && (
            <button
              type="button"
              onClick={onToggleCutlery}
              aria-pressed={dontSendCutlery}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap flex-shrink-0 ${
                dontSendCutlery
                  ? "border-emerald-500 bg-emerald-50 text-emerald-700"
                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}>
              <Utensils size={14} />
              <span>Don&apos;t send cutlery</span>
            </button>
          )}
        </div>

        {isNoteOpen && onChangeNote && (
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                Cooking / packing instructions
              </span>
              <button
                type="button"
                onClick={() => setIsNoteOpen(false)}
                className="text-slate-400 hover:text-slate-600 p-0.5"
                aria-label="Close note">
                <X size={14} />
              </button>
            </div>
            <textarea
              rows={2}
              maxLength={500}
              value={restaurantNote}
              onChange={(e) => onChangeNote(e.target.value)}
              placeholder="e.g. Less spicy, extra tissue, pack gravy separately..."
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary resize-none"
            />
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>{restaurantNote.length}/500</span>
              <div className="flex items-center gap-2">
                {restaurantNote && (
                  <button
                    type="button"
                    onClick={() => onChangeNote("")}
                    className="text-slate-500 hover:text-rose-600 font-semibold">
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsNoteOpen(false)}
                  className="px-2.5 py-1 rounded-lg bg-primary text-white font-semibold hover:opacity-90">
                  Done
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
});

export default CheckoutCartSummary;
