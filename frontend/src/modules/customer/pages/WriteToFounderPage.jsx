import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { ArrowLeft, CheckCircle2, ChevronRight, Heart, Loader2, Mail, MessageSquareReply, Quote, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { useSettings } from '@core/context/SettingsContext';
import { customerApi } from '../services/customerApi';
import FounderEnvelope from '../components/FounderEnvelope';

const MAX_LENGTH = 2000;

const WriteToFounderPage = () => {
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const { settings } = useSettings();
    const appName = settings?.appName || 'Zoogno';

    const initialTab = searchParams.get('tab') === 'letters' ? 'letters' : 'intro';
    const [view, setView] = useState(initialTab); // 'intro' | 'compose' | 'letters'
    const [thought, setThought] = useState('');
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [submittedSuccess, setSubmittedSuccess] = useState(false);
    const [letters, setLetters] = useState([]);
    const [isLoadingLetters, setIsLoadingLetters] = useState(false);

    const fetchLetters = async () => {
        try {
            setIsLoadingLetters(true);
            const res = await customerApi.getMyFounderMessages();
            const items = res?.data?.result?.items || [];
            setLetters(Array.isArray(items) ? items : []);
        } catch {
            // Silent fail on initial badge check; show toast only when user opens letters tab
        } finally {
            setIsLoadingLetters(false);
        }
    };

    useEffect(() => {
        fetchLetters();
    }, []);

    const repliedCount = useMemo(
        () => letters.filter((item) => item.status === 'replied' && item.adminReply).length,
        [letters]
    );

    const handleBack = () => {
        if (view === 'founderProfile') {
            setView('compose');
            return;
        }
        if (view === 'compose' || view === 'letters') {
            setSubmittedSuccess(false);
            setView('intro');
            return;
        }
        navigate('/profile');
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        const trimmed = thought.trim();
        if (!trimmed || isSubmitting) return;

        try {
            setIsSubmitting(true);
            const res = await customerApi.submitFounderMessage(trimmed);
            const created = res?.data?.result;
            if (created) {
                setLetters((prev) => [created, ...prev]);
            } else {
                await fetchLetters();
            }
            setThought('');
            setSubmittedSuccess(true);
            toast.success('Your letter has been sent to our founder!');
        } catch (error) {
            const msg = error?.response?.data?.message || 'Failed to send your letter';
            toast.error(msg);
        } finally {
            setIsSubmitting(false);
        }
    };

    const formatDate = (dateStr) => {
        if (!dateStr) return '';
        try {
            return new Date(dateStr).toLocaleDateString('en-IN', {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
            });
        } catch {
            return '';
        }
    };

    return (
        <div className="min-h-screen w-full relative overflow-hidden font-sans">
            <AnimatePresence mode="wait">
                {view === 'intro' && (
                    <motion.div
                        key="intro"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0, y: -16 }}
                        transition={{ duration: 0.3 }}
                        className="min-h-screen flex flex-col justify-between relative px-5 pt-4 pb-8"
                        style={{
                            backgroundColor: '#0A361F',
                            backgroundImage: `radial-gradient(circle at 20% 18%, rgba(30, 102, 58, 0.35) 0%, transparent 45%),
                                              radial-gradient(circle at 82% 72%, rgba(22, 85, 48, 0.4) 0%, transparent 50%)`,
                        }}
                    >
                        {/* Clean deep forest-green backdrop */}

                        {/* Top Bar */}
                        <div className="relative z-10 max-w-md w-full mx-auto flex items-center justify-between">
                            <button
                                onClick={handleBack}
                                className="h-10 w-10 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors backdrop-blur-sm"
                                aria-label="Back to Profile"
                            >
                                <ArrowLeft size={20} />
                            </button>

                            <button
                                onClick={() => setView('letters')}
                                className="px-3.5 py-1.5 rounded-full bg-white/12 hover:bg-white/20 text-[#F8F3E6] text-xs font-semibold flex items-center gap-1.5 transition-colors backdrop-blur-sm"
                            >
                                <Mail size={14} />
                                <span>My Letters</span>
                                {letters.length > 0 && (
                                    <span className="ml-0.5 px-1.5 py-0.5 rounded-full bg-[#E9F9B8] text-[#0A361F] text-[10px] font-bold leading-none">
                                        {repliedCount > 0 ? `${repliedCount} reply` : letters.length}
                                    </span>
                                )}
                            </button>
                        </div>

                        {/* Center Header + Animated Letter Card */}
                        <div className="relative z-10 max-w-md w-full mx-auto flex flex-col items-center my-auto py-6">
                            {/* Pill Badge */}
                            <motion.div
                                initial={{ opacity: 0, y: -12, scale: 0.9 }}
                                animate={{ opacity: 1, y: 0, scale: 1 }}
                                transition={{ duration: 0.4, delay: 0.05 }}
                                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[#E9F9B8] text-[#0A361F] text-[11px] font-extrabold tracking-widest uppercase shadow-sm"
                            >
                                <span>✦</span>
                                <span>WRITE TO US</span>
                                <span>✦</span>
                            </motion.div>

                            {/* Main Heading */}
                            <motion.h1
                                initial={{ opacity: 0, y: 10 }}
                                animate={{ opacity: 1, y: 0 }}
                                transition={{ duration: 0.45, delay: 0.12 }}
                                className="mt-4 text-center text-2xl sm:text-3xl font-bold text-[#FDF8EE] leading-snug tracking-tight"
                            >
                                A message from
                                <br />
                                our founder
                            </motion.h1>

                            {/* Animated Envelope + Opening Letter Sequence */}
                            <div className="w-full mt-4">
                                <FounderEnvelope appName={appName} />
                            </div>
                        </div>

                        {/* Bottom CTA */}
                        <motion.div
                            initial={{ opacity: 0, y: 20 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ duration: 0.4, delay: 0.35 }}
                            className="relative z-20 max-w-md w-full mx-auto -mt-4 pt-2"
                        >
                            <button
                                onClick={() => {
                                    setSubmittedSuccess(false);
                                    setView('compose');
                                }}
                                className="w-full py-4 rounded-full bg-[#FDF8EE] hover:bg-white active:scale-[0.99] text-[#0F2418] text-base font-bold shadow-lg transition-all"
                            >
                                Write to the founder
                            </button>
                        </motion.div>
                    </motion.div>
                )}

                {view === 'compose' && (
                    <motion.div
                        key="compose"
                        initial={{ opacity: 0, y: 24 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: 24 }}
                        transition={{ duration: 0.3 }}
                        className="min-h-screen flex flex-col justify-between px-5 pt-4 pb-8"
                        style={{ backgroundColor: '#FBF3E4' }}
                    >
                        {/* Top Bar */}
                        <div className="max-w-md w-full mx-auto flex items-center justify-between">
                            <button
                                onClick={handleBack}
                                className="h-10 w-10 rounded-full bg-white/80 hover:bg-white text-[#1A241E] flex items-center justify-center shadow-sm transition-colors"
                                aria-label="Back"
                            >
                                <ArrowLeft size={20} />
                            </button>
                            <button
                                onClick={() => setView('letters')}
                                className="px-3.5 py-1.5 rounded-full bg-white/80 hover:bg-white text-[#0A361F] text-xs font-semibold flex items-center gap-1.5 shadow-sm transition-colors"
                            >
                                <Mail size={14} />
                                <span>My Letters ({letters.length})</span>
                            </button>
                        </div>

                        {submittedSuccess ? (
                            <motion.div
                                initial={{ opacity: 0, scale: 0.95 }}
                                animate={{ opacity: 1, scale: 1 }}
                                className="max-w-md w-full mx-auto my-auto bg-white rounded-3xl p-8 text-center shadow-sm border border-[#E8DEC8]"
                            >
                                <div className="h-16 w-16 rounded-full bg-[#E9F9B8] text-[#0A361F] flex items-center justify-center mx-auto mb-4">
                                    <CheckCircle2 size={32} />
                                </div>
                                <h2 className="text-xl font-bold text-[#1A241E]">Letter Posted!</h2>
                                <p className="text-sm text-[#5C665E] mt-2 leading-relaxed">
                                    Thank you for sharing your thoughts with us. Our founder reads every letter and you&apos;ll be notified when there&apos;s a reply.
                                </p>
                                <div className="mt-6 space-y-2.5">
                                    <button
                                        onClick={() => {
                                            setSubmittedSuccess(false);
                                            setView('letters');
                                        }}
                                        className="w-full py-3.5 rounded-full bg-[#0A361F] hover:bg-[#0D4628] text-[#FDF8EE] text-sm font-bold transition-colors"
                                    >
                                        View My Letters
                                    </button>
                                    <button
                                        onClick={() => setSubmittedSuccess(false)}
                                        className="w-full py-3 rounded-full bg-[#FBF3E4] hover:bg-[#F3E7D0] text-[#1A241E] text-sm font-semibold transition-colors"
                                    >
                                        Write Another Letter
                                    </button>
                                </div>
                            </motion.div>
                        ) : (
                            <form
                                onSubmit={handleSubmit}
                                className="max-w-md w-full mx-auto flex-1 flex flex-col justify-between pt-6"
                            >
                                <div>
                                    <div className="flex justify-center">
                                        <div className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[#F3E7D0] text-[#1A241E] text-[11px] font-extrabold tracking-widest uppercase">
                                            <span>✦</span>
                                            <span>WRITE TO US</span>
                                            <span>✦</span>
                                        </div>
                                    </div>

                                    <h1 className="mt-4 text-center text-2xl sm:text-[26px] font-bold text-[#1A241E] tracking-tight">
                                        Write a letter to our founder
                                    </h1>
                                    <p className="mt-2 text-center text-sm text-[#5C665E] leading-relaxed px-2">
                                        Tell us what you think, feel, love, dislike, question, recommend, or wish existed on {appName}.
                                    </p>

                                    {/* Founder Profile Pill (tap to visit founder profile) */}
                                    <button
                                        type="button"
                                        onClick={() => setView('founderProfile')}
                                        className="mt-5 w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-2xl bg-white/85 hover:bg-white border border-[#EDE3CF] shadow-sm transition-all active:scale-[0.99] text-left group"
                                    >
                                        <div className="flex items-center gap-3 min-w-0">
                                            <div className="relative shrink-0">
                                                {settings?.founderAvatar ? (
                                                    <img
                                                        src={settings.founderAvatar}
                                                        alt="Ankit Rana"
                                                        className="h-11 w-11 rounded-full object-cover ring-2 ring-[#0A361F]/15"
                                                    />
                                                ) : (
                                                    <div className="h-11 w-11 rounded-full bg-gradient-to-br from-[#0A361F] to-[#1D7844] text-[#FDF8EE] flex items-center justify-center font-bold text-sm tracking-wide ring-2 ring-[#E9F9B8]">
                                                        AR
                                                    </div>
                                                )}
                                                <span
                                                    className="absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full bg-[#15803D] border-2 border-white"
                                                    aria-hidden="true"
                                                />
                                            </div>
                                            <div className="min-w-0">
                                                <p className="text-sm font-bold text-[#1A241E] truncate">
                                                    Ankit Rana
                                                </p>
                                                <p className="text-xs text-[#5C665E] truncate">
                                                    Founder, {appName}
                                                </p>
                                            </div>
                                        </div>
                                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#0A361F] shrink-0 group-hover:translate-x-0.5 transition-transform">
                                            Profile
                                            <ChevronRight size={15} />
                                        </span>
                                    </button>

                                    <div className="mt-4 bg-white rounded-3xl p-4 shadow-sm border border-[#EDE3CF] focus-within:border-[#0A361F]/40 transition-colors">
                                        <textarea
                                            value={thought}
                                            onChange={(e) => setThought(e.target.value.slice(0, MAX_LENGTH))}
                                            placeholder="Share your thoughts..."
                                            rows={7}
                                            maxLength={MAX_LENGTH}
                                            className="w-full resize-none bg-transparent text-[#1A241E] placeholder:text-[#9CA39E] text-[15px] leading-relaxed focus:outline-none"
                                        />
                                        <div className="flex items-center justify-end pt-2 border-t border-slate-100">
                                            <span className="text-xs font-medium text-[#7A847D]">
                                                {thought.length}/{MAX_LENGTH}
                                            </span>
                                        </div>
                                    </div>
                                </div>

                                <div className="pt-6">
                                    <button
                                        type="submit"
                                        disabled={!thought.trim() || isSubmitting}
                                        className={`w-full py-4 rounded-full text-base font-bold transition-all flex items-center justify-center gap-2 ${
                                            thought.trim() && !isSubmitting
                                                ? 'bg-[#0A361F] hover:bg-[#0D4628] text-[#FDF8EE] shadow-md active:scale-[0.99]'
                                                : 'bg-[#F5F4F0] text-[#9CA39E] border border-[#E5E2DA] cursor-not-allowed'
                                        }`}
                                    >
                                        {isSubmitting ? (
                                            <>
                                                <Loader2 size={18} className="animate-spin" />
                                                <span>Posting...</span>
                                            </>
                                        ) : (
                                            <span>Post it!</span>
                                        )}
                                    </button>
                                </div>
                            </form>
                        )}
                    </motion.div>
                )}

                {view === 'letters' && (
                    <motion.div
                        key="letters"
                        initial={{ opacity: 0, y: 20 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: 20 }}
                        transition={{ duration: 0.25 }}
                        className="min-h-screen px-5 pt-4 pb-10"
                        style={{ backgroundColor: '#FBF3E4' }}
                    >
                        <div className="max-w-md w-full mx-auto">
                            <div className="flex items-center justify-between mb-6">
                                <button
                                    onClick={handleBack}
                                    className="h-10 w-10 rounded-full bg-white/80 hover:bg-white text-[#1A241E] flex items-center justify-center shadow-sm transition-colors"
                                    aria-label="Back"
                                >
                                    <ArrowLeft size={20} />
                                </button>
                                <h1 className="text-base font-bold text-[#1A241E]">My Letters</h1>
                                <button
                                    onClick={() => {
                                        setSubmittedSuccess(false);
                                        setView('compose');
                                    }}
                                    className="px-3.5 py-1.5 rounded-full bg-[#0A361F] text-[#FDF8EE] text-xs font-semibold hover:bg-[#0D4628] transition-colors"
                                >
                                    + New
                                </button>
                            </div>

                            {isLoadingLetters ? (
                                <div className="py-16 flex justify-center">
                                    <Loader2 size={28} className="animate-spin text-[#0A361F]" />
                                </div>
                            ) : letters.length === 0 ? (
                                <div className="bg-white rounded-3xl p-8 text-center border border-[#EDE3CF] shadow-sm">
                                    <div className="h-12 w-12 rounded-full bg-[#F3E7D0] text-[#0A361F] flex items-center justify-center mx-auto mb-3">
                                        <Sparkles size={22} />
                                    </div>
                                    <h2 className="text-base font-bold text-[#1A241E]">No letters yet</h2>
                                    <p className="text-xs text-[#5C665E] mt-1.5">
                                        Share your thoughts, feedback, or ideas directly with our founder.
                                    </p>
                                    <button
                                        onClick={() => setView('compose')}
                                        className="mt-5 px-6 py-3 rounded-full bg-[#0A361F] text-[#FDF8EE] text-xs font-bold hover:bg-[#0D4628] transition-colors"
                                    >
                                        Write your first letter
                                    </button>
                                </div>
                            ) : (
                                <div className="space-y-4">
                                    {letters.map((item) => (
                                        <div
                                            key={item._id}
                                            className="bg-white rounded-2xl p-4 border border-[#EDE3CF] shadow-sm space-y-3"
                                        >
                                            <div className="flex items-center justify-between">
                                                <span className="text-[11px] font-medium text-[#7A847D]">
                                                    {formatDate(item.createdAt)}
                                                </span>
                                                <span
                                                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide ${
                                                        item.status === 'replied'
                                                            ? 'bg-[#E9F9B8] text-[#0A361F]'
                                                            : item.status === 'read'
                                                            ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                                            : 'bg-slate-100 text-slate-600'
                                                    }`}
                                                >
                                                    {item.status === 'replied'
                                                        ? 'Founder Replied'
                                                        : item.status === 'read'
                                                        ? 'Read'
                                                        : 'Sent'}
                                                </span>
                                            </div>

                                            <p className="text-sm text-[#1A241E] whitespace-pre-wrap leading-relaxed">
                                                {item.message}
                                            </p>

                                            {item.adminReply && (
                                                <div className="rounded-xl bg-[#0A361F]/[0.05] border border-[#0A361F]/15 p-3.5 space-y-1.5">
                                                    <div className="flex items-center justify-between">
                                                        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#0A361F]">
                                                            <MessageSquareReply size={13} />
                                                            Reply from Founder
                                                        </span>
                                                        {item.repliedAt && (
                                                            <span className="text-[10px] text-[#5C665E]">
                                                                {formatDate(item.repliedAt)}
                                                            </span>
                                                        )}
                                                    </div>
                                                    <p className="text-xs text-[#2B3730] whitespace-pre-wrap leading-relaxed">
                                                        {item.adminReply}
                                                    </p>
                                                </div>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    </motion.div>
                )}

                {view === 'founderProfile' && (
                    <motion.div
                        key="founderProfile"
                        initial={{ opacity: 0, y: 20 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: 20 }}
                        transition={{ duration: 0.25 }}
                        className="min-h-screen flex flex-col justify-between px-5 pt-4 pb-8"
                        style={{ backgroundColor: '#FBF3E4' }}
                    >
                        <div className="max-w-md w-full mx-auto">
                            {/* Top Bar */}
                            <div className="flex items-center justify-between mb-5">
                                <button
                                    onClick={handleBack}
                                    className="h-10 w-10 rounded-full bg-white/85 hover:bg-white text-[#1A241E] flex items-center justify-center shadow-sm transition-colors"
                                    aria-label="Back to compose"
                                >
                                    <ArrowLeft size={20} />
                                </button>
                                <span className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-[#F3E7D0] text-[#0A361F] text-[11px] font-extrabold uppercase tracking-widest">
                                    <span>✦</span>
                                    <span>Founder Profile</span>
                                    <span>✦</span>
                                </span>
                                <div className="w-10" />
                            </div>

                            {/* Main Profile Card */}
                            <motion.div
                                initial={{ opacity: 0, scale: 0.97 }}
                                animate={{ opacity: 1, scale: 1 }}
                                transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
                                className="bg-white rounded-[28px] overflow-hidden shadow-[0_14px_40px_rgba(10,54,31,0.09)] border border-[#EDE3CF]"
                            >
                                {/* Forest-Green Hero Banner */}
                                <div
                                    className="h-28 relative overflow-hidden"
                                    style={{
                                        backgroundColor: '#0A361F',
                                        backgroundImage: `radial-gradient(circle at 20% 25%, rgba(36, 122, 69, 0.45) 0%, transparent 55%),
                                                          radial-gradient(circle at 85% 75%, rgba(233, 249, 184, 0.16) 0%, transparent 45%)`,
                                    }}
                                >
                                    <div className="absolute top-3.5 right-4 inline-flex items-center px-2.5 py-1 rounded-full bg-white/12 backdrop-blur-sm text-[#E9F9B8] text-[10px] font-bold tracking-wide">
                                        <span>Founder&apos;s Desk</span>
                                    </div>
                                </div>

                                <div className="px-6 pb-6 text-center">
                                    {/* Overlapping Circular Avatar */}
                                    <div className="relative inline-block -mt-14">
                                        {settings?.founderAvatar ? (
                                            <img
                                                src={settings.founderAvatar}
                                                alt="Ankit Rana"
                                                className="h-24 w-24 rounded-full object-cover ring-4 ring-white shadow-lg mx-auto"
                                            />
                                        ) : (
                                            <div className="h-24 w-24 rounded-full bg-gradient-to-br from-[#0D4A29] via-[#15713E] to-[#1E874B] text-[#FDF8EE] flex items-center justify-center font-bold text-2xl tracking-wider ring-4 ring-white shadow-lg mx-auto">
                                                AR
                                            </div>
                                        )}
                                        <span className="absolute bottom-1 right-1 h-7 w-7 rounded-full bg-[#E9F9B8] text-[#0A361F] flex items-center justify-center border-2 border-white shadow-sm">
                                            <Heart size={13} className="fill-current" />
                                        </span>
                                    </div>

                                    <h1 className="mt-3 text-[22px] font-bold text-[#1A241E] tracking-tight">
                                        Ankit Rana
                                    </h1>
                                    <p className="text-sm font-semibold text-[#15803D] mt-0.5">
                                        Founder, {appName}
                                    </p>

                                    <div className="mt-3 inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-[#E9F9B8] text-[#0A361F] text-[11px] font-bold">
                                        <CheckCircle2 size={12} />
                                        <span>Reads every letter personally</span>
                                    </div>

                                    {/* Founder Quote / Story */}
                                    <div className="mt-5 rounded-2xl bg-[#FBF3E4]/75 border border-[#EDE3CF] border-l-4 border-l-[#15803D] p-4 text-left">
                                        <Quote size={17} className="text-[#15803D]/50 mb-1.5" />
                                        <p className="text-[13.5px] text-[#2B3730] leading-relaxed">
                                            I started {appName} with a simple belief: great food and thoughtful service come from listening closely to the people we serve every day. Whether it&apos;s a small idea, a compliment, or something we need to fix, I&apos;m always here to listen.
                                        </p>
                                        <p
                                            className="mt-3 text-[21px] text-[#184E32] leading-none text-right pr-1 select-none"
                                            style={{ fontFamily: '"Brush Script MT", "Segoe Script", Georgia, cursive' }}
                                        >
                                            Ankit Rana
                                        </p>
                                    </div>

                                    {/* Highlights */}
                                    <div className="mt-4 grid grid-cols-2 gap-3 text-left">
                                        <div className="rounded-2xl bg-[#0A361F]/[0.04] border border-[#0A361F]/10 p-3.5 flex items-start gap-2.5">
                                            <div className="h-8 w-8 rounded-xl bg-[#0A361F] text-[#E9F9B8] flex items-center justify-center shrink-0">
                                                <Mail size={15} />
                                            </div>
                                            <div>
                                                <p className="text-[10px] font-extrabold uppercase tracking-wider text-[#5C665E]">
                                                    Direct Inbox
                                                </p>
                                                <p className="text-xs font-bold text-[#1A241E] mt-0.5 leading-snug">
                                                    100% Founder-read
                                                </p>
                                            </div>
                                        </div>

                                        <div className="rounded-2xl bg-[#0A361F]/[0.04] border border-[#0A361F]/10 p-3.5 flex items-start gap-2.5">
                                            <div className="h-8 w-8 rounded-xl bg-[#15803D] text-white flex items-center justify-center shrink-0">
                                                <MessageSquareReply size={15} />
                                            </div>
                                            <div>
                                                <p className="text-[10px] font-extrabold uppercase tracking-wider text-[#5C665E]">
                                                    Replies
                                                </p>
                                                <p className="text-xs font-bold text-[#1A241E] mt-0.5 leading-snug">
                                                    In My Letters
                                                </p>
                                            </div>
                                        </div>
                                    </div>

                                    {/* Topics you can share */}
                                    <div className="mt-4 pt-4 border-t border-[#EDE3CF]/70">
                                        <p className="text-[11px] font-semibold text-[#5C665E] mb-2">
                                            Always happy to hear about
                                        </p>
                                        <div className="flex flex-wrap justify-center gap-1.5">
                                            {['New Ideas', 'Food Quality', 'App Feedback', 'Shoutouts'].map((topic) => (
                                                <span
                                                    key={topic}
                                                    className="px-2.5 py-1 rounded-full bg-[#FBF3E4] border border-[#E8DEC8] text-[11px] font-semibold text-[#184E32]"
                                                >
                                                    {topic}
                                                </span>
                                            ))}
                                        </div>
                                    </div>
                                </div>
                            </motion.div>
                        </div>

                        {/* Bottom CTA */}
                        <div className="max-w-md w-full mx-auto pt-6">
                            <button
                                onClick={() => setView('compose')}
                                className="w-full py-4 rounded-full bg-[#0A361F] hover:bg-[#0D4628] text-[#FDF8EE] text-base font-bold shadow-md transition-all active:scale-[0.99]"
                            >
                                Write a letter to Ankit
                            </button>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
};

export default WriteToFounderPage;
