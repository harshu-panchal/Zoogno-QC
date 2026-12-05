import React, { useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Sparkles, CheckCircle2, X } from "lucide-react";
import confetti from "canvas-confetti";

/**
 * Triggers a multi-stage sky shot / fireworks confetti celebration
 * bursting diagonally from the top corners and raining down glittering stars.
 */
export const triggerOfferCelebration = () => {
  // Wave 1: Sky shot bursts from top-left and top-right
  confetti({
    particleCount: 70,
    angle: 60,
    spread: 60,
    origin: { x: 0, y: 0.15 },
    colors: ["#10b981", "#6366f1", "#f59e0b", "#ec4899", "#3b82f6", "#14b8a6"],
    zIndex: 99999,
  });

  confetti({
    particleCount: 70,
    angle: 120,
    spread: 60,
    origin: { x: 1, y: 0.15 },
    colors: ["#10b981", "#6366f1", "#f59e0b", "#ec4899", "#3b82f6", "#14b8a6"],
    zIndex: 99999,
  });

  // Wave 2: Central sky shot bursting glittering golden stars & circles
  setTimeout(() => {
    confetti({
      particleCount: 80,
      spread: 90,
      origin: { x: 0.5, y: 0.2 },
      shapes: ["star", "circle"],
      colors: ["#fbbf24", "#f59e0b", "#10b981", "#ffffff", "#8b5cf6"],
      scalar: 1.2,
      zIndex: 99999,
    });
  }, 220);

  // Wave 3: Follow-up streamers from top sides
  setTimeout(() => {
    confetti({
      particleCount: 45,
      angle: 75,
      spread: 45,
      origin: { x: 0.15, y: 0.05 },
      colors: ["#10b981", "#fbbf24", "#3b82f6"],
      zIndex: 99999,
    });
    confetti({
      particleCount: 45,
      angle: 105,
      spread: 45,
      origin: { x: 0.85, y: 0.05 },
      colors: ["#ec4899", "#8b5cf6", "#fbbf24"],
      zIndex: 99999,
    });
  }, 480);
};

const CouponCelebrationModal = ({ data, onClose }) => {
  useEffect(() => {
    if (data) {
      triggerOfferCelebration();
    }
  }, [data]);

  if (!data) return null;

  const { code, discountAmount, discountType, description } = data;
  const formattedDiscount =
    discountAmount && Number(discountAmount) > 0
      ? `₹${Number(discountAmount).toFixed(0)}`
      : discountType === "percentage"
      ? "Extra Discount"
      : "Great Savings";

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
        {/* Backdrop */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="absolute inset-0 bg-black/65 backdrop-blur-md"
        />

        {/* Modal Card Container */}
        <motion.div
          initial={{ scale: 0.78, opacity: 0, y: 36 }}
          animate={{ scale: 1, opacity: 1, y: 0 }}
          exit={{ scale: 0.85, opacity: 0, y: 24 }}
          transition={{ type: "spring", stiffness: 340, damping: 26 }}
          className="relative w-full max-w-[360px] rounded-[32px] bg-white p-6 sm:p-7 shadow-[0_28px_70px_-12px_rgba(0,0,0,0.45),0_0_0_1px_rgba(255,255,255,0.9)] overflow-hidden text-center z-10 select-none"
        >
          {/* Top Decorative Celebration Glow (stays subtle on crisp white) */}
          <div className="absolute -top-20 left-1/2 -translate-x-1/2 w-72 h-48 bg-gradient-to-b from-amber-200/55 via-emerald-200/35 to-transparent rounded-full blur-2xl pointer-events-none" />
          <div className="absolute inset-x-0 top-0 h-1.5 bg-gradient-to-r from-amber-400 via-emerald-500 to-teal-500" />

          {/* Close Button */}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close celebration"
            className="absolute top-4 right-4 z-20 w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-800 flex items-center justify-center transition-all active:scale-90 cursor-pointer"
          >
            <X size={16} />
          </button>

          {/* Animated Hero Badge */}
          <div className="relative mx-auto mt-1 mb-5 flex items-center justify-center w-24 h-24">
            {/* Soft pulsing aura */}
            <motion.div
              animate={{ scale: [1, 1.22, 1], opacity: [0.55, 0.2, 0.55] }}
              transition={{ repeat: Infinity, duration: 2.2, ease: "easeInOut" }}
              className="absolute inset-1 rounded-full bg-gradient-to-tr from-amber-300 to-emerald-400 blur-lg pointer-events-none"
            />

            {/* Rosette Container */}
            <motion.div
              animate={{ y: [0, -4, 0] }}
              transition={{ repeat: Infinity, duration: 2.6, ease: "easeInOut" }}
              className="relative w-20 h-20 rounded-[26px] bg-gradient-to-br from-amber-400 via-orange-400 to-emerald-500 p-[3px] shadow-[0_12px_28px_-6px_rgba(16,185,129,0.45)]"
            >
              <div className="w-full h-full rounded-[23px] bg-white flex items-center justify-center">
                <span className="text-4xl leading-none">🎉</span>
              </div>
            </motion.div>

            {/* Sparkling Floating Stars */}
            <motion.div
              animate={{ rotate: [0, 15, -15, 0], scale: [1, 1.15, 1] }}
              transition={{ repeat: Infinity, duration: 3, ease: "easeInOut" }}
              className="absolute top-0 right-0 text-amber-500"
            >
              <Sparkles size={20} className="fill-amber-400 drop-shadow-sm" />
            </motion.div>
            <motion.div
              animate={{ scale: [0.85, 1.15, 0.85], opacity: [0.6, 1, 0.6] }}
              transition={{ repeat: Infinity, duration: 2.4, ease: "easeInOut", delay: 0.4 }}
              className="absolute bottom-1 left-0 text-emerald-500"
            >
              <Sparkles size={14} className="fill-emerald-400" />
            </motion.div>
          </div>

          {/* Celebratory Pill */}
          <div className="inline-flex items-center px-3.5 py-1 rounded-full bg-amber-50 border border-amber-200/80 text-amber-700 text-[11px] font-black uppercase tracking-widest mb-3">
            <span>Congratulations!</span>
          </div>

          {/* Savings Headline */}
          <h3 className="text-2xl sm:text-[28px] font-black text-slate-900 tracking-tight leading-tight">
            You Saved{" "}
            <span className="bg-gradient-to-r from-emerald-600 to-teal-600 bg-clip-text text-transparent">
              {formattedDiscount}
            </span>
          </h3>

          {/* Coupon / Offer Ticket Pill */}
          <div className="mt-3.5 inline-flex items-center gap-2 px-4 py-2 rounded-2xl bg-emerald-50 border border-dashed border-emerald-400/80 text-emerald-900 font-mono text-xs font-black tracking-wider uppercase shadow-xs">
            <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
            <span>{code}</span>
          </div>

          {/* Description */}
          <p className="mt-3.5 text-xs sm:text-[13px] font-medium text-slate-500 leading-relaxed px-2">
            {description
              ? description
              : "That's extra happiness in your pocket! Sit back while we prepare your delicious order."}
          </p>

          {/* Confirm Button */}
          <button
            type="button"
            onClick={onClose}
            className="mt-6 w-full py-3.5 px-6 rounded-2xl bg-gradient-to-r from-emerald-600 via-emerald-500 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-black text-sm uppercase tracking-wider shadow-[0_12px_26px_-6px_rgba(16,185,129,0.5)] hover:shadow-lg active:scale-[0.98] transition-all flex items-center justify-center gap-2 cursor-pointer"
          >
            <span>Awesome, Continue!</span>
            <span className="text-base">🚀</span>
          </button>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};

export default CouponCelebrationModal;
