import {
  validateGstin,
  gstinCheckDigit,
  effectiveGstStatus,
  taxProfileForSeller,
  sellerForOrderTax,
  planGstUpdate,
  verificationStatusOf,
} from "../app/utils/sellerGst.js";

const VALID = "27AAPFU0939F1ZV"; // published example GSTIN with a correct check digit
const VALID_21 = `21ABCDE1234F1Z${gstinCheckDigit("21ABCDE1234F1Z")}`;
const ADMIN = "64b000000000000000000001";

describe("validateGstin", () => {
  test("accepts a GSTIN with the right format, state and check digit", () => {
    expect(validateGstin(VALID)).toMatchObject({ valid: true, stateCode: "27" });
    expect(validateGstin(" 27aapfu0939f1zv ")).toMatchObject({ valid: true, gstin: VALID });
  });

  test("rejects a typing mistake through the check digit", () => {
    expect(validateGstin("27AAPFU0939F1ZW")).toMatchObject({ valid: false });
    expect(validateGstin("27AAPFU0939F1ZW").reason).toMatch(/check digit/);
  });

  test("rejects a bad format, unknown state and empty value", () => {
    expect(validateGstin("27AAPFU0939F1Z").valid).toBe(false);
    expect(validateGstin(`00${VALID.slice(2)}`).valid).toBe(false);
    expect(validateGstin("").reason).toMatch(/required/);
  });
});

describe("effectiveGstStatus", () => {
  test("a registration counts only once verified", () => {
    const seller = { gstStatus: "REGISTERED", gstin: VALID };
    expect(effectiveGstStatus(seller)).toBe("UNREGISTERED");
    expect(effectiveGstStatus({ ...seller, gstVerification: { status: "PENDING" } })).toBe("UNREGISTERED");
    expect(effectiveGstStatus({ ...seller, gstVerification: { status: "REJECTED" } })).toBe("UNREGISTERED");
    expect(effectiveGstStatus({ ...seller, gstVerification: { status: "VERIFIED" } })).toBe("REGISTERED");
  });

  test("a verified record with an invalid GSTIN is still not registered", () => {
    expect(
      effectiveGstStatus({ gstStatus: "REGISTERED", gstin: "27AAPFU0939F1ZW", gstVerification: { status: "VERIFIED" } }),
    ).toBe("UNREGISTERED");
  });

  test("legacy records without verification: registered waits, unregistered needs nothing", () => {
    expect(verificationStatusOf({ gstStatus: "REGISTERED" })).toBe("PENDING");
    expect(verificationStatusOf({ gstStatus: "UNREGISTERED" })).toBe("NOT_APPLICABLE");
  });
});

describe("taxProfileForSeller", () => {
  test("hides the GSTIN of an unverified seller", () => {
    const profile = taxProfileForSeller({ gstStatus: "REGISTERED", gstin: VALID, ecoTaxMechanism: "SECTION_52_TCS" });
    expect(profile).toMatchObject({ gstStatus: "UNREGISTERED", declaredGstStatus: "REGISTERED", gstin: null });
  });

  test("keeps the GSTIN and state once verified", () => {
    const profile = taxProfileForSeller({ gstStatus: "REGISTERED", gstin: VALID, gstVerification: { status: "VERIFIED" } });
    expect(profile).toMatchObject({ gstStatus: "REGISTERED", gstin: VALID, stateCode: "27", businessType: "GOODS" });
  });
});

describe("sellerForOrderTax", () => {
  const verified = { _id: "s1", gstStatus: "REGISTERED", gstin: VALID, gstVerification: { status: "VERIFIED" } };

  test("the status frozen on the order wins over the seller's current one", () => {
    const order = { paymentBreakdown: { sellerTaxProfile: { gstStatus: "UNREGISTERED", gstin: null } } };
    expect(sellerForOrderTax(verified, order)).toMatchObject({ _id: "s1", gstStatus: "UNREGISTERED", gstin: null });
  });

  test("orders without a snapshot use the current effective status", () => {
    expect(sellerForOrderTax(verified, {})).toMatchObject({ gstStatus: "REGISTERED", gstin: VALID });
  });
});

describe("planGstUpdate", () => {
  const now = new Date("2026-12-07T10:00:00Z");

  test("signup as registered needs a valid GSTIN and starts PENDING", () => {
    expect(() => planGstUpdate({}, { gstStatus: "REGISTERED", gstin: "" }, { actorType: "seller" })).toThrow(/required/);
    const plan = planGstUpdate({}, { gstStatus: "REGISTERED", gstin: VALID }, { actorType: "seller", now });
    expect(plan.set).toMatchObject({ gstStatus: "REGISTERED", gstin: VALID, stateCode: "27", businessType: "GOODS" });
    expect(plan.set.gstVerification.status).toBe("PENDING");
  });

  test("unregistered does not need or keep a GSTIN", () => {
    const plan = planGstUpdate({}, { gstStatus: "UNREGISTERED", gstin: VALID }, { actorType: "seller" });
    expect(plan.set.gstStatus).toBe("UNREGISTERED");
    expect(plan.unset).toContain("gstin");
    expect(plan.set.gstVerification.status).toBe("NOT_APPLICABLE");
  });

  test("admin verifies: records who and when", () => {
    const current = { gstStatus: "REGISTERED", gstin: VALID, gstVerification: { status: "PENDING" } };
    const plan = planGstUpdate(current, { verificationStatus: "VERIFIED" }, { actorId: ADMIN, now });
    expect(plan.changed).toBe(true);
    expect(plan.set.gstVerification).toMatchObject({
      status: "VERIFIED",
      gstin: VALID,
      method: "MANUAL",
      verifiedAt: now,
      verifiedBy: ADMIN,
    });
    expect(plan.before.verificationStatus).toBe("PENDING");
    expect(plan.after.verificationStatus).toBe("VERIFIED");
  });

  test("rejecting needs a reason", () => {
    const current = { gstStatus: "REGISTERED", gstin: VALID };
    expect(() => planGstUpdate(current, { verificationStatus: "REJECTED" })).toThrow(/reason/);
    const plan = planGstUpdate(current, { verificationStatus: "REJECTED", remarks: "Name mismatch" });
    expect(plan.set.gstVerification).toMatchObject({ status: "REJECTED", remarks: "Name mismatch", verifiedAt: null });
  });

  test("a seller changing a verified GSTIN sends it back to PENDING", () => {
    const current = { gstStatus: "REGISTERED", gstin: VALID, gstVerification: { status: "VERIFIED", verifiedAt: now } };
    const plan = planGstUpdate(current, { gstin: VALID_21 }, { actorType: "seller" });
    expect(plan.set).toMatchObject({ gstin: VALID_21, stateCode: "21" });
    expect(plan.set.gstVerification).toMatchObject({ status: "PENDING", verifiedAt: null });
  });

  test("a seller clearing the GSTIN becomes unregistered", () => {
    const current = { gstStatus: "REGISTERED", gstin: VALID, gstVerification: { status: "VERIFIED" } };
    const plan = planGstUpdate(current, { gstin: "" }, { actorType: "seller" });
    expect(plan.set.gstStatus).toBe("UNREGISTERED");
    expect(plan.set.gstVerification.status).toBe("NOT_APPLICABLE");
  });

  test("a seller cannot verify themselves", () => {
    const current = {
      gstStatus: "REGISTERED",
      gstin: VALID,
      stateCode: "27",
      ecoTaxMechanism: "SECTION_52_TCS",
      gstVerification: { status: "PENDING" },
    };
    const plan = planGstUpdate(current, { verificationStatus: "VERIFIED", gstin: VALID }, { actorType: "seller" });
    expect(plan.set.gstVerification.status).toBe("PENDING");
    expect(plan.changed).toBe(false);
  });

  test("restaurants move to Section 9(5); goods move back to Section 52", () => {
    const toRestaurant = planGstUpdate({ ecoTaxMechanism: "SECTION_52_TCS" }, { businessType: "RESTAURANT" });
    expect(toRestaurant.set).toMatchObject({ businessType: "RESTAURANT", ecoTaxMechanism: "SECTION_9_5" });
    const toGoods = planGstUpdate(
      { businessType: "RESTAURANT", ecoTaxMechanism: "SECTION_9_5" },
      { businessType: "GOODS" },
    );
    expect(toGoods.set).toMatchObject({ businessType: "GOODS", ecoTaxMechanism: "SECTION_52_TCS" });
  });

  test("FSSAI number must be 14 digits when given", () => {
    expect(() => planGstUpdate({}, { fssaiNumber: "1234" })).toThrow(/14 digits/);
    expect(planGstUpdate({}, { fssaiNumber: "12345678901234" }).set.fssaiNumber).toBe("12345678901234");
  });

  test("no real change means nothing to save", () => {
    const current = {
      gstStatus: "REGISTERED",
      gstin: VALID,
      stateCode: "27",
      businessType: "GOODS",
      ecoTaxMechanism: "SECTION_52_TCS",
      gstVerification: { status: "VERIFIED" },
    };
    expect(planGstUpdate(current, { gstin: VALID }, { actorType: "seller" }).changed).toBe(false);
  });
});
