import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@core/context/AuthContext';
import { useSettings } from '@core/context/SettingsContext';
import { ChevronLeft, Check } from 'lucide-react';
import { toast } from 'sonner';
import { customerApi } from '../services/customerApi';
import LoginImage from '@/assets/login_page_image.png';
// Firebase Auth (+ its otpHelpers, which also pulls in RecaptchaVerifier) is
// loaded on demand rather than imported at module scope. CustomerAuth is the
// one route the customer app keeps as a static import (every guest needs it
// immediately), which meant the full Firebase Auth SDK previously shipped in
// the eager bundle for every page — Home, browsing, everywhere — not just
// this screen. Loading it lazily here keeps this page static (no route-level
// Suspense change) while no longer taxing every other page's load with it.
// It's also simply unused when otpProvider !== 'firebase'.
let firebaseAuthModulePromise = null;
function loadFirebaseAuthModule() {
    if (!firebaseAuthModulePromise) {
        firebaseAuthModulePromise = Promise.all([
            import('@/firebase/firebase'),
            import('@/firebase/otpHelpers'),
        ]).then(([firebaseMod, otpHelpersMod]) => ({
            auth: firebaseMod.auth,
            signInWithPhoneNumber: firebaseMod.signInWithPhoneNumber,
            firebaseErrorMessage: otpHelpersMod.firebaseErrorMessage,
            getRecaptchaVerifier: otpHelpersMod.getRecaptchaVerifier,
            resetRecaptcha: otpHelpersMod.resetRecaptcha,
        }));
    }
    return firebaseAuthModulePromise;
}

const CustomerAuth = () => {
    const [isLoading, setIsLoading] = useState(false);
    const [showOtp, setShowOtp] = useState(false);
    // New numbers get an extra name step. isNewUser is null until the phone has been checked.
    const [showName, setShowName] = useState(false);
    const [isNewUser, setIsNewUser] = useState(null);
    const [timer, setTimer] = useState(0);
    const [remember, setRemember] = useState(true);
    const { login } = useAuth();
    const { settings } = useSettings();
    const appName = settings?.appName || 'App';
    const otpProvider = settings?.otpProvider || 'smsIndiaHub';
    const navigate = useNavigate();

    const [formData, setFormData] = useState({
        phone: '',
        otp: '',
        name: ''
    });

    useEffect(() => {
        let interval;
        if (timer > 0) {
            interval = setInterval(() => setTimer(t => t - 1), 1000);
        }
        return () => clearInterval(interval);
    }, [timer]);

    // Warm the Firebase Auth module as soon as this screen mounts (not before),
    // so it's very likely already loaded by the time the user submits the
    // form. Skipped entirely when this deployment doesn't use Firebase OTP.
    useEffect(() => {
        if (otpProvider === 'firebase') {
            loadFirebaseAuthModule().catch(() => { });
        }
    }, [otpProvider]);

    // Tear down the reCAPTCHA verifier when leaving the page so a stale,
    // single-use verifier is never reused on the next visit.
    useEffect(() => {
        return () => {
            if (firebaseAuthModulePromise) {
                firebaseAuthModulePromise.then((m) => m.resetRecaptcha()).catch(() => { });
            }
        };
    }, []);

    const handleSendOtp = async (e) => {
        e?.preventDefault();
        // Guard against concurrent / double submits, which can render reCAPTCHA twice.
        if (isLoading) return;
        if (!/^[6-9]\d{9}$/.test(formData.phone)) {
            toast.error('Enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9');
            return;
        }
        setIsLoading(true);
        let firebaseAuth = null;
        try {
            if (otpProvider === 'firebase') {
                firebaseAuth = await loadFirebaseAuthModule();
            }

            // First submit for this number: find out whether it is registered.
            // New numbers are asked for their name before an OTP is sent.
            let newUser = isNewUser;
            if (newUser === null) {
                const res = await customerApi.checkPhone({ phone: formData.phone });
                newUser = !res?.data?.result?.exists;
                setIsNewUser(newUser);
                if (newUser) {
                    setShowName(true);
                    return;
                }
            }

            if (otpProvider === 'firebase') {
                const formattedPhone = `+91${formData.phone}`;
                // Start every attempt from a clean container + fresh verifier to avoid
                // "reCAPTCHA has already been rendered in this element".
                firebaseAuth.resetRecaptcha();
                // No timeout: with the VISIBLE reCAPTCHA the user solves the checkbox
                // manually, which can take a while. A timeout would reject a valid
                // attempt mid-solve, so we await the real result instead.
                const confirmationResult = await firebaseAuth.signInWithPhoneNumber(
                    firebaseAuth.auth,
                    formattedPhone,
                    firebaseAuth.getRecaptchaVerifier()
                );
                window.confirmationResult = confirmationResult;
            } else {
                if (newUser) {
                    await customerApi.sendSignupOtp({ name: formData.name.trim(), phone: formData.phone });
                } else {
                    await customerApi.sendLoginOtp({ phone: formData.phone });
                }
            }
            setShowName(false);
            setFormData((prev) => ({ ...prev, otp: '' }));
            setShowOtp(true);
            setTimer(30);
            toast.success('OTP sent!');
        } catch (error) {
            // Always log the raw Firebase code so the root cause is visible in DevTools.
            console.error('[Firebase OTP] code:', error?.code, '| message:', error?.message, error);
            if (error?.response?.data?.message) {
                toast.error(error.response.data.message);
            } else {
                toast.error(otpProvider === 'firebase' && firebaseAuth
                    ? firebaseAuth.firebaseErrorMessage(error)
                    : (error?.message || 'Failed to send OTP'));
            }
            // reCAPTCHA token is single-use; reset so retries / resend don't fail silently.
            if (otpProvider === 'firebase' && firebaseAuth) firebaseAuth.resetRecaptcha();
        } finally {
            setIsLoading(false);
        }
    };

    const handleVerifyOtp = async (e) => {
        e.preventDefault();
        if (formData.otp.length !== 4 && formData.otp.length !== 6) {
            toast.error('Enter valid code');
            return;
        }
        if (otpProvider === 'firebase' && !window.confirmationResult) {
            toast.error('Session expired. Please request a new OTP.');
            return;
        }
        setIsLoading(true);
        let firebaseAuth = null;
        try {
            if (otpProvider === 'firebase') {
                firebaseAuth = await loadFirebaseAuthModule();
            }

            let token, customer;
            if (otpProvider === 'firebase') {
                const result = await window.confirmationResult.confirm(formData.otp);
                const firebaseToken = await result.user.getIdToken();
                const response = await customerApi.firebaseLogin({ token: firebaseToken, name: formData.name.trim() });
                ({ token, customer } = response.data.result);
            } else {
                const response = await customerApi.verifyOtp({ phone: formData.phone, otp: formData.otp });
                ({ token, customer } = response.data.result);
            }
            login({ ...customer, token, role: 'customer' });
            if (otpProvider === 'firebase' && firebaseAuth) firebaseAuth.resetRecaptcha();
            window.confirmationResult = null;
            toast.success('Successfully Logged In!');
            navigate('/');
        } catch (error) {
            console.error('[Firebase OTP verify] code:', error?.code, '| message:', error?.message, error);
            const apiMessage = error?.response?.data?.message
                || (otpProvider === 'firebase' && firebaseAuth ? firebaseAuth.firebaseErrorMessage(error) : error.message);
            toast.error(apiMessage || 'Invalid OTP');
        } finally {
            setIsLoading(false);
        }
    };



    const otpLength = otpProvider === 'firebase' ? 6 : 4;

    // Fill the code in automatically when the SMS arrives. Chrome's Web OTP API reads
    // SMS that end with "@<site-domain> #<code>"; other keyboards/browsers use the
    // autocomplete="one-time-code" attribute on the first box instead.
    useEffect(() => {
        if (!showOtp || !('OTPCredential' in window)) return undefined;
        const controller = new AbortController();
        navigator.credentials
            .get({ otp: { transport: ['sms'] }, signal: controller.signal })
            .then((credential) => {
                const code = String(credential?.code || '').replace(/\D/g, '');
                if (code) setFormData((prev) => ({ ...prev, otp: code.slice(0, otpLength) }));
            })
            .catch(() => { });
        return () => controller.abort();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [showOtp]);

    // Autofill / paste can drop the whole code into one box: spread it across all boxes.
    const handleOtpChange = (e, i) => {
        const digits = e.target.value.replace(/\D/g, '');
        if (digits.length > 1 && i === 0) {
            setFormData({ ...formData, otp: digits.slice(0, otpLength) });
            e.target.parentElement.children[Math.min(digits.length, otpLength) - 1]?.focus();
            return;
        }
        const digit = digits.slice(-1);
        const otpArr = Array.from({ length: otpLength }, (_, k) => formData.otp[k] || ' ');
        otpArr[i] = digit || ' ';
        setFormData({ ...formData, otp: otpArr.join('').replace(/\s+$/, '') });
        if (digit && i < otpLength - 1) e.target.nextElementSibling?.focus();
    };

    const handleNameSubmit = (e) => {
        e.preventDefault();
        if (formData.name.trim().length < 2) {
            toast.error('Please enter your name');
            return;
        }
        handleSendOtp();
    };

    // Back to the phone screen: forget the registered/new check so a changed number is re-checked.
    const goBackToPhone = () => {
        setShowOtp(false);
        setShowName(false);
        setIsNewUser(null);
    };


    return (
        <div className="fixed inset-0 flex justify-center bg-black font-['Outfit',_sans-serif]">
            {/* Phone-width column; centred on wider screens */}
            <div className="flex h-full w-full max-w-[430px] flex-col bg-white">

                {/* Hero image */}
                <div className="relative min-h-[200px] flex-1 overflow-hidden bg-black">
                    <img
                        src={LoginImage}
                        alt={`${appName} - India's #1 food delivery app`}
                        className="h-full w-full object-cover object-center"
                    />
                    {(showOtp || showName) && (
                        <button
                            type="button"
                            onClick={goBackToPhone}
                            aria-label="Back"
                            className="absolute left-4 top-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/90 text-gray-700 shadow"
                        >
                            <ChevronLeft size={22} />
                        </button>
                    )}
                </div>

                {/* Bottom sheet */}
                <div className="shrink-0 overflow-y-auto bg-white px-5 pb-6 pt-6" data-lenis-prevent="true">
                    <AnimatePresence mode="wait">
                        {showName ? (
                            <motion.div
                                key="name-view"
                                initial={{ opacity: 0, x: 20 }}
                                animate={{ opacity: 1, x: 0 }}
                            >
                                <p className="text-center text-[17px] font-medium text-slate-600">
                                    Looks like you're new here
                                </p>
                                <p className="mb-5 mt-1 text-center text-[17px] text-gray-800">+91 {formData.phone}</p>
                                <form onSubmit={handleNameSubmit}>
                                    <div className="flex h-[60px] items-center rounded-xl border border-gray-200 bg-white px-4 shadow-sm focus-within:border-[var(--primary)]">
                                        <input
                                            required
                                            autoFocus
                                            type="text"
                                            name="name"
                                            autoComplete="name"
                                            maxLength={80}
                                            value={formData.name}
                                            placeholder="Enter your full name"
                                            className="min-w-0 flex-1 bg-transparent text-[17px] text-gray-800 outline-none placeholder:text-gray-400"
                                            onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                                        />
                                    </div>
                                    <button
                                        type="submit"
                                        disabled={isLoading}
                                        className="mt-5 h-[60px] w-full rounded-xl bg-[var(--primary)] text-[20px] font-medium text-white transition active:scale-[0.98] disabled:opacity-70"
                                    >
                                        {isLoading ? 'Sending OTP...' : 'Continue'}
                                    </button>
                                    <div id="recaptcha-container" className="mt-1 flex justify-center empty:mt-0"></div>
                                </form>
                            </motion.div>
                        ) : !showOtp ? (
                            <motion.div
                                key="main-form"
                                initial={{ opacity: 0, y: 12 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, x: -20 }}
                            >
                                <p className="mb-5 text-center text-[17px] font-medium text-slate-600">
                                    Log in or sign up
                                </p>

                                <form onSubmit={handleSendOtp}>
                                    <div className="flex gap-3">
                                        {/* Country (India only) */}
                                        <div
                                            className="flex h-[60px] w-[84px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white shadow-sm"
                                            aria-label="Country: India"
                                        >
                                            <svg width="28" height="20" viewBox="0 0 28 20" className="rounded-[2px]">
                                                <rect width="28" height="7" y="0" fill="#FF9933" />
                                                <rect width="28" height="6.5" y="6.5" fill="#FFFFFF" />
                                                <rect width="28" height="7" y="13" fill="#138808" />
                                                <circle cx="14" cy="10" r="2.6" fill="none" stroke="#000080" strokeWidth="0.7" />
                                            </svg>
                                            <svg width="12" height="12" viewBox="0 0 12 12" fill="#9ca3af">
                                                <path d="M1 3.5h10L6 9z" />
                                            </svg>
                                        </div>

                                        {/* Phone number */}
                                        <div
                                            className="flex h-[60px] min-w-0 flex-1 items-center rounded-xl border border-gray-200 bg-white px-4 shadow-sm focus-within:border-[var(--primary)]"
                                        >
                                            <span className="mr-2 text-[17px] text-gray-800">+91</span>
                                            <input
                                                required
                                                type="tel"
                                                inputMode="numeric"
                                                autoComplete="tel-national"
                                                name="phone"
                                                maxLength={10}
                                                value={formData.phone}
                                                placeholder="Enter Phone Number"
                                                className="min-w-0 flex-1 bg-transparent text-[17px] text-gray-800 outline-none placeholder:text-gray-400"
                                                onChange={(e) => {
                                                    setIsNewUser(null);
                                                    setFormData({ ...formData, phone: e.target.value.replace(/\D/g, '') });
                                                }}
                                            />
                                        </div>
                                    </div>

                                    {/* Remember login */}
                                    <label className="mt-5 flex cursor-pointer select-none items-center gap-3">
                                        <input
                                            type="checkbox"
                                            className="sr-only"
                                            checked={remember}
                                            onChange={(e) => setRemember(e.target.checked)}
                                        />
                                        <span
                                            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md border-2 transition-colors ${remember ? 'border-[var(--primary)] bg-[var(--primary)]' : 'border-gray-300 bg-white'}`}
                                        >
                                            {remember && <Check size={18} strokeWidth={3} className="text-white" />}
                                        </span>
                                        <span className="text-[16px] text-gray-700">Remember my login for faster sign-in</span>
                                    </label>

                                    <button
                                        type="submit"
                                        disabled={isLoading}
                                        className="mt-5 h-[60px] w-full rounded-xl bg-[var(--primary)] text-[20px] font-medium text-white transition active:scale-[0.98] disabled:opacity-70"
                                    >
                                        {isLoading ? 'Sending OTP...' : 'Continue'}
                                    </button>
                                    <div id="recaptcha-container" className="mt-1 flex justify-center empty:mt-0"></div>
                                </form>

                                {/* Legal */}
                                <div className="mt-8 text-center text-[15px] text-slate-600">
                                    <p>By continuing, you agree to our</p>
                                    <div className="mt-1 flex items-center justify-center gap-4">
                                        <button
                                            type="button"
                                            onClick={() => navigate('/terms')}
                                            className="border-b border-dotted border-slate-500"
                                        >
                                            Terms of Service
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => navigate('/privacy')}
                                            className="border-b border-dotted border-slate-500"
                                        >
                                            Privacy Policy
                                        </button>
                                    </div>
                                </div>
                            </motion.div>
                        ) : (
                            <motion.div
                                key="otp-view"
                                initial={{ opacity: 0, x: 20 }}
                                animate={{ opacity: 1, x: 0 }}
                            >
                                <p className="text-center text-[17px] font-medium text-slate-600">
                                    Enter the code sent to
                                </p>
                                <p className="mb-5 mt-1 text-center text-[17px] text-gray-800">+91 {formData.phone}</p>

                                <form onSubmit={handleVerifyOtp}>
                                    <div className="flex w-full justify-center gap-3">
                                        {[...Array(otpLength)].map((_, i) => (
                                            <input
                                                key={i}
                                                type="tel"
                                                inputMode="numeric"
                                                autoComplete={i === 0 ? 'one-time-code' : 'off'}
                                                maxLength={i === 0 ? otpLength : 1}
                                                value={(formData.otp[i] || '').trim()}
                                                className="h-[60px] w-[52px] rounded-xl border border-gray-200 bg-white text-center text-[22px] text-gray-800 shadow-sm outline-none focus:border-[var(--primary)]"
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Backspace' && !e.target.value && i > 0) {
                                                        e.target.previousElementSibling.focus();
                                                    }
                                                }}
                                                onChange={(e) => handleOtpChange(e, i)}
                                            />
                                        ))}
                                    </div>

                                    <button
                                        type="submit"
                                        disabled={isLoading}
                                        className="mt-6 h-[60px] w-full rounded-xl bg-[var(--primary)] text-[20px] font-medium text-white transition active:scale-[0.98] disabled:opacity-70"
                                    >
                                        {isLoading ? 'Verifying...' : 'Continue'}
                                    </button>
                                    <div className="mt-4 flex justify-center">
                                        <button
                                            type="button"
                                            disabled={timer > 0}
                                            onClick={handleSendOtp}
                                            className={`text-[15px] ${timer > 0 ? 'text-gray-400' : 'border-b border-dotted border-slate-500 text-slate-600'}`}
                                        >
                                            {timer > 0 ? `Resend code in ${timer}s` : 'Resend code'}
                                        </button>
                                    </div>
                                </form>
                            </motion.div>
                        )}
                    </AnimatePresence>
                </div>
            </div>
        </div>
    );
};

export default CustomerAuth;
