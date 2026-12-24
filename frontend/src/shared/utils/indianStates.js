/**
 * Indian States / UTs with their GST state codes, and the PIN-code check used at checkout.
 * Mirrors backend/app/utils/placeOfSupply.js: the server checks again when the order is placed.
 */
export const INDIAN_STATES = [
  { code: '35', name: 'Andaman and Nicobar Islands' },
  { code: '37', name: 'Andhra Pradesh' },
  { code: '12', name: 'Arunachal Pradesh' },
  { code: '18', name: 'Assam' },
  { code: '10', name: 'Bihar' },
  { code: '04', name: 'Chandigarh' },
  { code: '22', name: 'Chhattisgarh' },
  { code: '26', name: 'Dadra and Nagar Haveli and Daman and Diu' },
  { code: '07', name: 'Delhi' },
  { code: '30', name: 'Goa' },
  { code: '24', name: 'Gujarat' },
  { code: '06', name: 'Haryana' },
  { code: '02', name: 'Himachal Pradesh' },
  { code: '01', name: 'Jammu and Kashmir' },
  { code: '20', name: 'Jharkhand' },
  { code: '29', name: 'Karnataka' },
  { code: '32', name: 'Kerala' },
  { code: '38', name: 'Ladakh' },
  { code: '31', name: 'Lakshadweep' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '27', name: 'Maharashtra' },
  { code: '14', name: 'Manipur' },
  { code: '17', name: 'Meghalaya' },
  { code: '15', name: 'Mizoram' },
  { code: '13', name: 'Nagaland' },
  { code: '21', name: 'Odisha' },
  { code: '34', name: 'Puducherry' },
  { code: '03', name: 'Punjab' },
  { code: '08', name: 'Rajasthan' },
  { code: '11', name: 'Sikkim' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '36', name: 'Telangana' },
  { code: '16', name: 'Tripura' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '05', name: 'Uttarakhand' },
  { code: '19', name: 'West Bengal' },
];

const squash = (s) => String(s || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z]/g, '');

const NAME_TO_CODE = (() => {
  const map = {};
  for (const s of INDIAN_STATES) map[squash(s.name)] = s.code;
  Object.assign(map, {
    andhrapradeshnew: '37', orissa: '21', orisha: '21', odhisa: '21', odisa: '21', odissa: '21',
    nctofdelhi: '07', newdelhi: '07', pondicherry: '34', uttaranchal: '05', telengana: '36',
    chattisgarh: '22', chhatisgarh: '22', damananddiu: '26', dadraandnagarhaveli: '26',
    dadranagarhaveli: '26', andamanandnicobar: '35', jammukashmir: '01',
  });
  return map;
})();

export const stateNameOf = (code) => INDIAN_STATES.find((s) => s.code === code)?.name || '';

/** "Odisha" / "orissa" / "21" -> "21"; unknown -> "". */
export function stateCodeOf(nameOrCode) {
  const raw = String(nameOrCode || '').trim();
  if (/^\d{1,2}$/.test(raw)) {
    const code = raw.padStart(2, '0');
    return stateNameOf(code) ? code : '';
  }
  return NAME_TO_CODE[squash(raw)] || '';
}

export const isValidPincode = (pin) => /^[1-9]\d{5}$/.test(String(pin || '').trim());

/** The last 6-digit PIN in a text ("Nuapada - 766105"). */
export function extractPincode(text) {
  const m = String(text || '').match(/(?<!\d)[1-9]\d{5}(?!\d)/g);
  return m ? m[m.length - 1] : '';
}

const PIN3 = {
  194: '38', 403: '30', 605: null, 609: null, 682: null, 737: '11', 744: '35', 160: null,
  790: '12', 791: '12', 792: '12', 793: '17', 794: '17', 795: '14', 796: '15', 797: '13',
  798: '13', 799: '16', 814: '20', 815: '20', 816: '20',
};
const PIN2 = {
  11: '07', 12: '06', 13: '06', 14: '03', 15: '03', 17: '02', 18: '01', 19: '01', 20: '09',
  21: '09', 22: '09', 23: '09', 25: '09', 27: '09', 28: '09', 30: '08', 31: '08', 32: '08',
  33: '08', 34: '08', 36: '24', 37: '24', 38: '24', 40: '27', 41: '27', 42: '27', 43: '27',
  44: '27', 45: '23', 46: '23', 47: '23', 48: '23', 49: '22', 50: '36', 52: '37', 53: '37',
  56: '29', 57: '29', 58: '29', 59: '29', 61: '33', 62: '33', 63: '33', 64: '33', 67: '32',
  69: '32', 70: '19', 71: '19', 72: '19', 73: '19', 74: '19', 75: '21', 76: '21', 77: '21',
  78: '18', 80: '10', 81: '10', 82: '20', 83: '20', 84: '10', 85: '10',
};

/** State code for a PIN, or '' when the prefix is shared by two States or unknown. */
export function stateCodeFromPincode(pin) {
  if (!isValidPincode(pin)) return '';
  const p = String(pin).trim();
  const p3 = Number(p.slice(0, 3));
  if (Object.prototype.hasOwnProperty.call(PIN3, p3)) return PIN3[p3] || '';
  if (p3 >= 390 && p3 <= 395) return '24';
  if (p3 >= 600 && p3 <= 608) return '33';
  if (p3 >= 680 && p3 <= 689) return '32';
  if ((p3 >= 800 && p3 <= 813) || (p3 >= 817 && p3 <= 821)) return '10';
  return PIN2[Number(p.slice(0, 2))] || '';
}

/** Problem with a State + PIN pair, as a message, or '' when it is fine. */
export function deliveryRegionProblem({ stateCode, pincode }) {
  if (!isValidPincode(pincode)) return 'Please enter the 6-digit PIN code of the delivery address.';
  if (!stateCode) return 'Please select the State of the delivery address.';
  const pinState = stateCodeFromPincode(pincode);
  if (pinState && pinState !== stateCode) {
    return `PIN code ${pincode} is in ${stateNameOf(pinState)}, not ${stateNameOf(stateCode)}. Please check the delivery address.`;
  }
  return '';
}
