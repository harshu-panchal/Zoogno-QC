/**
 * placeOfSupply.js - PURE helpers for the customer's delivery State / PIN code and the GST
 * Place of Supply (POS) of each kind of supply on an order.
 *
 * POS rules used (IGST Act, 2017), as chosen by the client on 2026-12-08:
 *   - Goods sold by a seller (delivered to the customer)   -> delivery State   (s.10(1)(a))
 *   - Restaurant food + packaging (s.9(5), on Zoogno's ZF) -> restaurant's State (s.12(4))
 *   - Delivery / surge / handling / platform fees           -> delivery State   (s.12(2)(b))
 *   - Commission to the seller                             -> seller's State  (s.12(2)(a))
 * Same State as the supplier -> CGST + SGST, otherwise IGST.
 *
 * Orders placed before the delivery State was captured have no `address.stateCode`; for them
 * every POS falls back to the supplier's State, exactly as before (nothing issued changes).
 */
import { GST_STATE_CODES } from "../constants/finance.js";

const squash = (s) =>
  String(s || "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z]/g, "");

// State / UT name -> GST state code. Built from the official table plus common spellings.
const NAME_TO_CODE = (() => {
  const map = {};
  for (const [code, name] of Object.entries(GST_STATE_CODES)) {
    if (code === "97" || code === "99") continue;
    map[squash(name)] = code;
  }
  Object.assign(map, {
    andhrapradesh: "37", // code 28 is the pre-2014 state
    andhrapradeshnew: "37",
    orissa: "21", orisha: "21", odhisa: "21", odisa: "21", odissa: "21",
    nctofdelhi: "07", newdelhi: "07", delhinct: "07",
    pondicherry: "34",
    uttaranchal: "05",
    telengana: "36",
    chattisgarh: "22", chhatisgarh: "22", chattisgad: "22",
    damananddiu: "26", // merged into code 26 since 2020
    dadraandnagarhavelianddamananddiu: "26",
    dadranagarhaveli: "26",
    andamanandnicobar: "35", andamannicobarislands: "35", andamannicobar: "35",
    jammukashmir: "01",
  });
  return map;
})();

/** "Odisha", "orissa ", "Odhisa" -> "21"; also accepts a 2-digit code. Unknown -> null. */
export function stateCodeFromName(name) {
  if (name == null) return null;
  const raw = String(name).trim();
  if (/^\d{1,2}$/.test(raw)) {
    const code = raw.padStart(2, "0");
    return GST_STATE_CODES[code] && code !== "97" && code !== "99" ? code : null;
  }
  return NAME_TO_CODE[squash(raw)] || null;
}

// ISO 3166-2:IN subdivision (Mapbox region short_code "IN-OR") -> GST state code.
const ISO_TO_CODE = {
  AN: "35", AP: "37", AR: "12", AS: "18", BR: "10", CH: "04", CT: "22", CG: "22",
  DH: "26", DN: "26", DD: "26", DL: "07", GA: "30", GJ: "24", HP: "02", HR: "06",
  JH: "20", JK: "01", KA: "29", KL: "32", LA: "38", LD: "31", MH: "27", ML: "17",
  MN: "14", MP: "23", MZ: "15", NL: "13", OR: "21", OD: "21", PB: "03", PY: "34",
  RJ: "08", SK: "11", TG: "36", TS: "36", TN: "33", TR: "16", UP: "09", UT: "05",
  UK: "05", WB: "19",
};

export function stateCodeFromIsoRegion(shortCode) {
  if (!shortCode) return null;
  const m = String(shortCode).trim().toUpperCase().match(/^IN-([A-Z]{2})$/);
  return m ? ISO_TO_CODE[m[1]] || null : null;
}

// PIN code -> state code, only where the prefix belongs to ONE state. Prefixes shared by
// two states (e.g. 160 Chandigarh/Punjab, 396 Gujarat/Daman) return null: no guess.
const PIN3 = {
  194: "38", 403: "30", 605: null, 609: null, 682: null, 737: "11", 744: "35",
  790: "12", 791: "12", 792: "12", 793: "17", 794: "17", 795: "14", 796: "15",
  797: "13", 798: "13", 799: "16", 814: "20", 815: "20", 816: "20",
};
const PIN2 = {
  11: "07", 12: "06", 13: "06", 14: "03", 15: "03", 17: "02", 18: "01", 19: "01",
  20: "09", 21: "09", 22: "09", 23: "09", 25: "09", 27: "09", 28: "09",
  30: "08", 31: "08", 32: "08", 33: "08", 34: "08", 36: "24", 37: "24", 38: "24",
  40: "27", 41: "27", 42: "27", 43: "27", 44: "27",
  45: "23", 46: "23", 47: "23", 48: "23", 49: "22",
  50: "36", 52: "37", 53: "37", 56: "29", 57: "29", 58: "29", 59: "29",
  61: "33", 62: "33", 63: "33", 64: "33", 67: "32", 69: "32",
  70: "19", 71: "19", 72: "19", 73: "19", 74: "19",
  75: "21", 76: "21", 77: "21", 78: "18",
  80: "10", 81: "10", 82: "20", 83: "20", 84: "10", 85: "10",
};

export function isValidPincode(pin) {
  return /^[1-9]\d{5}$/.test(String(pin || "").trim());
}

export function stateCodeFromPincode(pin) {
  if (!isValidPincode(pin)) return null;
  const p = String(pin).trim();
  const p3 = Number(p.slice(0, 3));
  if (Object.prototype.hasOwnProperty.call(PIN3, p3)) return PIN3[p3];
  if (p3 === 160) return null;
  if (p3 >= 390 && p3 <= 395) return "24";
  if (p3 >= 600 && p3 <= 608) return "33";
  if (p3 >= 680 && p3 <= 689) return "32";
  if (p3 >= 800 && p3 <= 813) return "10";
  if (p3 >= 817 && p3 <= 821) return "10";
  return PIN2[Number(p.slice(0, 2))] || null;
}

/** The last 6-digit PIN code in a piece of text ("Nuapada - 766105" -> "766105"). */
export function extractPincode(text) {
  const matches = String(text || "").match(/(?<!\d)[1-9]\d{2}\s?\d{3}(?!\d)/g);
  if (!matches) return null;
  return matches[matches.length - 1].replace(/\s/g, "");
}

/**
 * Work out the delivery PIN code and State of an address given by the customer.
 * Explicit fields win; the PIN may also be read from the city / address text (older clients
 * send "City - 766105"). The State may come from stateCode, the State name, or - only when
 * neither is given - the PIN code.
 *
 * Returns { pincode, stateCode, state, problems[] } where problems is empty when the address
 * has a valid 6-digit PIN and a State consistent with it.
 */
export function resolveDeliveryAddress(address = {}) {
  const problems = [];
  const pincode =
    (isValidPincode(address.pincode) && String(address.pincode).trim()) ||
    extractPincode(address.pincode) ||
    extractPincode(address.city) ||
    extractPincode(address.address) ||
    null;
  if (!pincode) problems.push("PIN_MISSING");

  const pinState = pincode ? stateCodeFromPincode(pincode) : null;
  let stateCode = stateCodeFromName(address.stateCode) || stateCodeFromName(address.state);
  if (!stateCode && !address.state && !address.stateCode) stateCode = pinState;
  if (!stateCode) problems.push(address.state ? "STATE_UNKNOWN" : "STATE_MISSING");
  else if (pinState && pinState !== stateCode) problems.push("PIN_STATE_MISMATCH");

  return {
    pincode,
    stateCode: stateCode || null,
    state: stateCode ? displayStateName(stateCode) : String(address.state || "").trim(),
    pinStateCode: pinState,
    problems,
  };
}

/** Customer-facing state name: "Andhra Pradesh (New)" shows as "Andhra Pradesh". */
export function displayStateName(code) {
  const name = GST_STATE_CODES[String(code || "").padStart(2, "0")] || "";
  return name.replace(/\s*\(New\)$/, "");
}

export const SUPPLY_KIND = Object.freeze({
  GOODS: "GOODS", // seller's goods delivered to the customer
  FOOD: "FOOD", // restaurant food and its packaging (s.9(5))
  SERVICE_FEE: "SERVICE_FEE", // delivery / surge / handling / platform fees to the customer
  COMMISSION: "COMMISSION", // Zoogno's commission to the seller
});

/**
 * Place of Supply state code for one kind of supply.
 * deliveryStateCode: the order's confirmed delivery State (null on older orders).
 * sellerStateCode:   the seller's / restaurant's State.
 * Fallback for missing data: the seller's State, the old behaviour (Zoogno's if that is unknown).
 */
export function placeOfSupplyFor(kind, { deliveryStateCode, sellerStateCode, supplierStateCode } = {}) {
  // The old rule was "the seller's State" for everything; Zoogno's own State only when the
  // seller's is unknown.
  const fallback = sellerStateCode || supplierStateCode || "";
  switch (kind) {
    case SUPPLY_KIND.GOODS:
    case SUPPLY_KIND.SERVICE_FEE:
      return deliveryStateCode || fallback;
    case SUPPLY_KIND.FOOD:
    case SUPPLY_KIND.COMMISSION:
      return sellerStateCode || fallback;
    default:
      return fallback;
  }
}

/** The order's confirmed delivery State code, or null when it was never captured. */
export function deliveryStateCodeOf(order) {
  return stateCodeFromName(order?.address?.stateCode) || null;
}
