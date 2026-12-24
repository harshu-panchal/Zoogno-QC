import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';

/**
 * Animated green envelope with playful stickers:
 * 1. 'closed'    - Envelope is sealed with top flap folded down; card is hidden inside.
 * 2. 'open-flap' - Top flap flips open, revealing layered cards peeking inside (clipped at envelope bottom).
 * 3. 'card-out'  - Founder's letter rises smoothly out above the envelope.
 */
const FounderEnvelope = ({ appName = 'Zoogno' }) => {
    const [stage, setStage] = useState('closed'); // 'closed' | 'open-flap' | 'card-out'

    useEffect(() => {
        const openFlapTimer = setTimeout(() => {
            setStage('open-flap');
        }, 750);
        const showCardTimer = setTimeout(() => {
            setStage('card-out');
        }, 1600);

        return () => {
            clearTimeout(openFlapTimer);
            clearTimeout(showCardTimer);
        };
    }, []);

    const isFlapOpen = stage === 'open-flap' || stage === 'card-out';
    const isCardOut = stage === 'card-out';

    const handleAdvance = () => {
        if (stage === 'closed') setStage('open-flap');
        else if (stage === 'open-flap') setStage('card-out');
    };

    const containerHeight = stage === 'closed' ? 225 : stage === 'open-flap' ? 345 : 545;

    return (
        <div
            className="relative w-full max-w-[350px] sm:max-w-[370px] mx-auto select-none"
            onClick={handleAdvance}
            role={!isCardOut ? 'button' : undefined}
            tabIndex={!isCardOut ? 0 : undefined}
            aria-label={!isCardOut ? 'Open letter from founder' : undefined}
            onKeyDown={(e) => {
                if (!isCardOut && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    handleAdvance();
                }
            }}
        >
            {/* Subtle status hint while opening */}
            <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: isCardOut ? 0 : 0.85 }}
                transition={{ duration: 0.25 }}
                className="text-center mb-2 h-4 text-[11px] font-medium tracking-wide text-[#E9F9B8]/85 pointer-events-none"
            >
                {stage === 'closed' && 'Tap or wait to open...'}
                {stage === 'open-flap' && 'Opening your letter...'}
            </motion.div>

            {/* Stage container: grows smoothly as envelope opens and letter rises */}
            <motion.div
                initial={{ height: 225 }}
                animate={{ height: containerHeight }}
                transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1] }}
                className="relative w-full flex justify-center"
                style={{ perspective: 1200 }}
            >
                {/* 1. Envelope Back Wall & Animated Top Flap (anchored at bottom) */}
                <div
                    className="absolute bottom-0 left-0 right-0 h-[195px]"
                    style={{ zIndex: 0 }}
                >
                    {/* Animated Top Flap: starts folded down (closed), flips up 180deg (open-flap) */}
                    <motion.div
                        initial={{ rotateX: 0 }}
                        animate={{ rotateX: isFlapOpen ? 180 : 0 }}
                        transition={{ duration: 0.58, ease: [0.22, 1, 0.36, 1] }}
                        style={{
                            transformOrigin: 'top center',
                            transformStyle: 'preserve-3d',
                            zIndex: isFlapOpen ? 0 : 5,
                        }}
                        className="absolute top-0 left-0 right-0 pointer-events-none"
                    >
                        <svg
                            viewBox="0 0 360 112"
                            className="w-full block drop-shadow-[0_8px_16px_rgba(0,0,0,0.32)]"
                            fill="none"
                        >
                            <defs>
                                <linearGradient id="closedFlapGrad" x1="180" y1="0" x2="180" y2="112" gradientUnits="userSpaceOnUse">
                                    <stop offset="0%" stopColor="#1D8346" />
                                    <stop offset="100%" stopColor="#136132" />
                                </linearGradient>
                                <linearGradient id="openFlapGrad" x1="180" y1="0" x2="180" y2="112" gradientUnits="userSpaceOnUse">
                                    <stop offset="0%" stopColor="#0C4222" />
                                    <stop offset="100%" stopColor="#12582F" />
                                </linearGradient>
                            </defs>
                            <path
                                d="M6 0 L354 0 L194 102 C185 107.5, 175 107.5, 166 102 Z"
                                fill={isFlapOpen ? 'url(#openFlapGrad)' : 'url(#closedFlapGrad)'}
                                stroke="rgba(233, 249, 184, 0.14)"
                                strokeWidth="1"
                            />
                            {!isFlapOpen && (
                                <g transform="translate(180, 86)">
                                    <circle cx="0" cy="2" r="16" fill="rgba(0,0,0,0.18)" />
                                    <circle cx="0" cy="0" r="15" fill="#FDF8EE" />
                                    <circle cx="0" cy="0" r="12" fill="none" stroke="#15803D" strokeOpacity="0.28" strokeWidth="1.2" />
                                    <path
                                        d="M0 5.2 C0 5.2, -5.8 0.8, -5.8 -2.8 C-5.8 -4.8, -4.2 -6.2, -2.4 -6.2 C-1.1 -6.2, -0.3 -5.3, 0 -4.4 C0.3 -5.3, 1.1 -6.2, 2.4 -6.2 C4.2 -6.2, 5.8 -4.8, 5.8 -2.8 C5.8 0.8, 0 5.2, 0 5.2 Z"
                                        fill="#15803D"
                                    />
                                </g>
                            )}
                        </svg>
                    </motion.div>

                    {/* Envelope Back Wall */}
                    <div className="w-full h-full rounded-b-[24px] rounded-t-[10px] bg-[#0B3F20]" />
                </div>

                {/* 2. Card Clip Box: clips everything at the bottom of the envelope so the card NEVER pokes out below */}
                <div
                    className="absolute inset-0 overflow-hidden rounded-b-[24px] flex justify-center pointer-events-none"
                    style={{ zIndex: isCardOut ? 4 : 2 }}
                >
                    {/* Backing Cream Card (peeks inside envelope during 'open-flap') */}
                    <motion.div
                        initial={{ opacity: 0, y: 180, rotate: -3.5, scale: 0.9 }}
                        animate={{
                            opacity: stage === 'open-flap' ? 0.92 : 0,
                            y: stage === 'open-flap' ? 42 : stage === 'card-out' ? -20 : 180,
                            rotate: -3.5,
                            scale: 0.93,
                        }}
                        transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
                        className="absolute top-0 w-[86%] h-[200px] rounded-[20px] bg-[#E8E0D0] border border-[#2F7A4D]/25 shadow-md"
                    />

                    {/* Main Founder Letter Card */}
                    <motion.div
                        initial={{
                            opacity: 0,
                            y: 220,
                            scale: 0.86,
                            rotate: 2,
                        }}
                        animate={{
                            opacity: isFlapOpen ? 1 : 0,
                            y: !isFlapOpen ? 220 : isCardOut ? 0 : 72,
                            scale: isCardOut ? 1 : 0.89,
                            rotate: isCardOut ? -2 : 2,
                        }}
                        transition={{
                            type: 'spring',
                            stiffness: 120,
                            damping: 18,
                            mass: 0.95,
                        }}
                        whileHover={isCardOut ? { rotate: 0, scale: 1.015 } : undefined}
                        className="w-[92%] h-fit rounded-[22px] bg-[#FDF8EE] p-2.5 sm:p-3 shadow-[0_22px_55px_rgba(0,0,0,0.42)] pointer-events-auto"
                    >
                        <div className="rounded-[16px] border border-[#2F7A4D]/45 px-5 py-6 sm:px-6 sm:py-7 relative">
                            {/* Top-right sparkle burst */}
                            <motion.div
                                initial={{ opacity: 0, scale: 0 }}
                                animate={{ opacity: isCardOut ? 1 : 0, scale: isCardOut ? 1 : 0 }}
                                transition={{ delay: 0.2, type: 'spring' }}
                                className="absolute top-3.5 right-4 text-[#2F7A4D]"
                            >
                                <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
                                    <path
                                        d="M12 3V8M18.5 6.5L15 10M21 13H16"
                                        stroke="currentColor"
                                        strokeWidth="1.8"
                                        strokeLinecap="round"
                                    />
                                </svg>
                            </motion.div>

                            <h2
                                className="text-center text-[22px] sm:text-[25px] font-semibold text-[#184E32] leading-tight"
                                style={{ fontFamily: 'Georgia, "Times New Roman", serif', fontStyle: 'italic' }}
                            >
                                I&apos;d love to hear
                                <br />
                                from you
                            </h2>

                            {/* Green curved underline */}
                            <div className="flex justify-center mt-1 mb-4 sm:mb-5">
                                <svg width="135" height="12" viewBox="0 0 135 12" fill="none">
                                    <motion.path
                                        d="M4 9.5 C42 2.5, 92 2, 131 4.5"
                                        stroke="#15803D"
                                        strokeWidth="3.2"
                                        strokeLinecap="round"
                                        initial={{ pathLength: 0 }}
                                        animate={{ pathLength: isCardOut ? 1 : 0 }}
                                        transition={{ duration: 0.6, delay: 0.15, ease: 'easeOut' }}
                                    />
                                </svg>
                            </div>

                            <div className="space-y-3 text-[13px] sm:text-[13.5px] leading-relaxed text-[#2F3A32] font-normal">
                                <p>Hi there,</p>
                                <p>
                                    I believe the best brands and restaurants are built by people who cheer us on and call us out.
                                </p>
                                <p>
                                    If something delighted you, bothered you, or made you think, I would love to know.
                                </p>
                                <p>
                                    Let&apos;s build <span className="font-bold text-[#184E32]">{appName}</span> together!
                                </p>
                            </div>

                            {/* Bottom Row: Signature + Zoogno Heart Badge */}
                            <div className="mt-5 sm:mt-6 flex items-end justify-between gap-2">
                                <div>
                                    <p
                                        className="text-[21px] sm:text-[22px] text-[#1F2922] leading-none mb-1.5 select-none"
                                        style={{ fontFamily: '"Brush Script MT", "Segoe Script", Georgia, cursive' }}
                                    >
                                        Ankit Rana
                                    </p>
                                    <p className="text-xs font-bold text-[#1A241E]">Ankit Rana</p>
                                    <p className="text-[11px] text-[#5C665E]">Founder, {appName}</p>
                                </div>

                                <div className="flex flex-col items-center text-center shrink-0">
                                    <div className="relative">
                                        {/* Green sparkles */}
                                        <svg
                                            width="16"
                                            height="16"
                                            viewBox="0 0 20 20"
                                            fill="none"
                                            className="absolute -top-2 -right-3 text-[#15803D]"
                                        >
                                            <path
                                                d="M5 10L9 4M11 12L17 9"
                                                stroke="currentColor"
                                                strokeWidth="2.2"
                                                strokeLinecap="round"
                                            />
                                        </svg>
                                        {/* 3D Red Heart */}
                                        <svg width="36" height="32" viewBox="0 0 36 32" fill="none">
                                            <defs>
                                                <radialGradient id="heart3d" cx="35%" cy="30%" r="70%">
                                                    <stop offset="0%" stopColor="#FF6B6B" />
                                                    <stop offset="55%" stopColor="#DC2626" />
                                                    <stop offset="100%" stopColor="#991B1B" />
                                                </radialGradient>
                                            </defs>
                                            <ellipse cx="18" cy="29.5" rx="12" ry="2.2" fill="#22C55E" fillOpacity="0.35" />
                                            <path
                                                d="M18 28.5 C18 28.5 4 20.2 4 10.6 C4 6.2 7.4 3 11.5 3 C14.2 3 16.5 4.4 18 6.6 C19.5 4.4 21.8 3 24.5 3 C28.6 3 32 6.2 32 10.6 C32 20.2 18 28.5 18 28.5 Z"
                                                fill="url(#heart3d)"
                                            />
                                        </svg>
                                    </div>
                                    <span className="text-[15px] font-extrabold text-[#184E32] leading-tight tracking-tight mt-0.5">
                                        {appName}
                                    </span>
                                    <span className="text-[7px] font-bold text-[#184E32] tracking-wider uppercase">
                                        — FOOD DELIVERY APP —
                                    </span>
                                </div>
                            </div>
                        </div>
                    </motion.div>
                </div>

                {/* 3. Front Envelope Flaps & Stickers (anchored at bottom, zIndex 3) */}
                <div
                    className="absolute bottom-0 left-0 right-0 pointer-events-none"
                    style={{ zIndex: 3 }}
                >
                    <svg
                        viewBox="0 0 360 195"
                        className="w-full block drop-shadow-[0_20px_38px_rgba(0,0,0,0.48)]"
                        fill="none"
                    >
                        <defs>
                            <clipPath id="envBodyClip">
                                <rect x="0" y="0" width="360" height="195" rx="24" />
                            </clipPath>
                            <linearGradient id="leftFlapGrad" x1="0" y1="0" x2="180" y2="195" gradientUnits="userSpaceOnUse">
                                <stop offset="0%" stopColor="#1E8748" />
                                <stop offset="100%" stopColor="#146736" />
                            </linearGradient>
                            <linearGradient id="rightFlapGrad" x1="360" y1="0" x2="180" y2="195" gradientUnits="userSpaceOnUse">
                                <stop offset="0%" stopColor="#1A7940" />
                                <stop offset="100%" stopColor="#115B2F" />
                            </linearGradient>
                            <linearGradient id="bottomFlapGrad" x1="180" y1="88" x2="180" y2="195" gradientUnits="userSpaceOnUse">
                                <stop offset="0%" stopColor="#11582F" />
                                <stop offset="100%" stopColor="#0B3F20" />
                            </linearGradient>
                        </defs>

                        <g clipPath="url(#envBodyClip)">
                            {/* Left Wing Flap */}
                            <path d="M0 4 L185 110 L0 195 Z" fill="url(#leftFlapGrad)" />
                            {/* Right Wing Flap */}
                            <path d="M360 4 L175 110 L360 195 Z" fill="url(#rightFlapGrad)" />
                            {/* Soft shadow under bottom flap */}
                            <path d="M0 195 L168 89 C175 84.5, 185 84.5, 192 89 L360 195 Z" fill="rgba(0,0,0,0.22)" />
                            {/* Bottom Center Flap */}
                            <path
                                d="M0 195 L168 92 C175 87.5, 185 87.5, 192 92 L360 195 Z"
                                fill="url(#bottomFlapGrad)"
                            />
                            {/* Crisp paper fold highlight lines */}
                            <path
                                d="M1 194 L168 92 C175 87.5, 185 87.5, 192 92 L359 194"
                                stroke="rgba(233, 249, 184, 0.16)"
                                strokeWidth="1.1"
                                fill="none"
                            />
                            <path
                                d="M0 4 L145 87 M360 4 L215 87"
                                stroke="rgba(233, 249, 184, 0.12)"
                                strokeWidth="1"
                                fill="none"
                            />
                            {/* Subtle outer border */}
                            <rect
                                x="0.75"
                                y="0.75"
                                width="358.5"
                                height="193.5"
                                rx="23.5"
                                stroke="rgba(233, 249, 184, 0.14)"
                                strokeWidth="1.2"
                            />
                        </g>
                    </svg>
                </div>
            </motion.div>
        </div>
    );
};

export default FounderEnvelope;
