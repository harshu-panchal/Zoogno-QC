import React from 'react';
import { MapPin } from 'lucide-react';
import { INDIAN_STATES, deliveryRegionProblem, stateCodeFromPincode } from '@shared/utils/indianStates';

/**
 * The delivery State and PIN code, filled in from the location and confirmed by the customer.
 * They decide the GST on the bill (CGST + SGST within the State, IGST across States).
 *
 * value: { stateCode, pincode }   onChange(next)   showError: show the problem, if any
 */
const DeliveryRegionConfirm = ({ value, onChange, showError = false }) => {
    const problem = deliveryRegionProblem(value);
    const setPin = (raw) => {
        const pincode = raw.replace(/\D/g, '').slice(0, 6);
        const next = { ...value, pincode, touched: true };
        // A complete PIN picks its State when none is chosen yet.
        if (pincode.length === 6 && !value.stateCode) next.stateCode = stateCodeFromPincode(pincode);
        onChange(next);
    };

    return (
        <div className="mt-4 rounded-2xl border border-slate-200 bg-white p-4">
            <div className="mb-3 flex items-center gap-2">
                <MapPin className="h-4 w-4 text-primary" />
                <p className="text-sm font-bold text-slate-800">Confirm delivery State and PIN code</p>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block">
                    <span className="mb-1 block text-xs font-semibold text-slate-500">State</span>
                    <select
                        value={value.stateCode || ''}
                        onChange={(e) => onChange({ ...value, stateCode: e.target.value, touched: true })}
                        className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-800 focus:border-primary focus:outline-none"
                    >
                        <option value="">Select State</option>
                        {INDIAN_STATES.map((s) => (
                            <option key={s.code} value={s.code}>{s.name}</option>
                        ))}
                    </select>
                </label>
                <label className="block">
                    <span className="mb-1 block text-xs font-semibold text-slate-500">PIN code</span>
                    <input
                        type="text"
                        inputMode="numeric"
                        autoComplete="postal-code"
                        maxLength={6}
                        value={value.pincode || ''}
                        onChange={(e) => setPin(e.target.value)}
                        placeholder="6-digit PIN"
                        className="h-11 w-full rounded-xl border border-slate-200 px-3 text-sm font-medium text-slate-800 focus:border-primary focus:outline-none"
                    />
                </label>
            </div>
            {showError && problem ? (
                <p className="mt-2 text-xs font-semibold text-red-600">{problem}</p>
            ) : (
                <p className="mt-2 text-xs text-slate-500">Used for the GST on your bill. Please check it is where the order is delivered.</p>
            )}
        </div>
    );
};

export default DeliveryRegionConfirm;
