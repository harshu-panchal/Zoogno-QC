import { describe, expect, it, jest } from "@jest/globals";

jest.unstable_mockModule("../app/models/category.js", () => ({
  default: {
    find: () => ({
      select: () => ({
        lean: async () => [
          { _id: "sub-1", name: "Meals", isCommissionActive: true, adminCommissionType: "percentage", adminCommissionValue: 20 },
        ],
        session() {
          return this;
        },
      }),
    }),
  },
}));

const pos = await import("../app/utils/placeOfSupply.js");
const { generateOrderPaymentBreakdown } = await import("../app/services/finance/pricingService.js");
const { buildCustomerDocument, buildCommissionDocument, buildReturnCreditLines } = await import(
  "../app/services/gst/zoognoDocumentLines.js"
);
const { buildSection95, buildPlaceOfSupplySummary, linePlaceOfSupply } = await import(
  "../app/services/gst/zoognoReportService.js"
);
const { placeOfSupplyText } = await import("../app/services/gst/billService.js");
const { resolveOrderAddressState } = await import("../app/services/orderPlacementService.js");
const { addressPartsFromFeature } = await import("../app/services/mapboxClient.js");

describe("delivery State and PIN code", () => {
  it("reads State names, common spellings and GST codes", () => {
    expect(pos.stateCodeFromName("Odisha")).toBe("21");
    expect(pos.stateCodeFromName("odhisa ")).toBe("21");
    expect(pos.stateCodeFromName("Orissa")).toBe("21");
    expect(pos.stateCodeFromName("Andhra Pradesh")).toBe("37");
    expect(pos.stateCodeFromName("Jammu & Kashmir")).toBe("01");
    expect(pos.stateCodeFromName("22")).toBe("22");
    expect(pos.stateCodeFromName("99")).toBeNull();
    expect(pos.stateCodeFromName("Atlantis")).toBeNull();
  });

  it("reads Mapbox ISO regions", () => {
    expect(pos.stateCodeFromIsoRegion("IN-OR")).toBe("21");
    expect(pos.stateCodeFromIsoRegion("IN-CT")).toBe("22");
    expect(pos.stateCodeFromIsoRegion("US-CA")).toBeNull();
  });

  it("maps a PIN code to its State only where the prefix is unambiguous", () => {
    expect(pos.stateCodeFromPincode("766105")).toBe("21"); // Nuapada, Odisha
    expect(pos.stateCodeFromPincode("493445")).toBe("22"); // Chhattisgarh
    expect(pos.stateCodeFromPincode("452018")).toBe("23"); // Indore
    expect(pos.stateCodeFromPincode("403001")).toBe("30"); // Goa, not Maharashtra
    expect(pos.stateCodeFromPincode("160055")).toBeNull(); // Chandigarh / Punjab
    expect(pos.stateCodeFromPincode("06610")).toBeNull();
  });

  it("finds the PIN in the city text older clients send", () => {
    expect(pos.extractPincode("Nuapada - 766105")).toBe("766105");
    expect(pos.extractPincode("no pin here")).toBeNull();
  });

  it("resolves and checks an address", () => {
    expect(pos.resolveDeliveryAddress({ state: "Odisha", pincode: "766105" })).toMatchObject({
      stateCode: "21", state: "Odisha", pincode: "766105", problems: [],
    });
    expect(pos.resolveDeliveryAddress({ state: "Madhya Pradesh", city: "Nuapada - 766105" }).problems).toEqual([
      "PIN_STATE_MISMATCH",
    ]);
    expect(pos.resolveDeliveryAddress({ city: "Raipur" }).problems).toEqual(["PIN_MISSING", "STATE_MISSING"]);
    // No State given: taken from the PIN.
    expect(pos.resolveDeliveryAddress({ pincode: "493445" }).stateCode).toBe("22");
  });
});

describe("order placement", () => {
  it("stores the confirmed State and PIN", () => {
    expect(resolveOrderAddressState({ state: "Chhattisgarh", stateCode: "22", pincode: "493445" })).toEqual({
      pincode: "493445", stateCode: "22", state: "Chhattisgarh", stateConfirmed: true,
    });
  });

  it("refuses a confirmed address whose PIN is not in the State", () => {
    expect(() => resolveOrderAddressState({ stateCode: "23", pincode: "766105" })).toThrow(/PIN code does not belong/);
    expect(() => resolveOrderAddressState({ stateCode: "21", pincode: "12" })).toThrow(/6-digit PIN/);
  });

  it("keeps older clients working, without a confirmed State", () => {
    const r = resolveOrderAddressState({ state: "Madhya Pradesh", city: "Indore - 452018" });
    expect(r).toMatchObject({ pincode: "452018", stateCode: undefined, stateConfirmed: false });
  });
});

describe("Mapbox address parts", () => {
  it("takes City, State and PIN from the feature context", () => {
    const feature = {
      id: "address.1",
      context: [
        { id: "postcode.1", text: "766105" },
        { id: "place.1", text: "Nuapada" },
        { id: "region.1", text: "Odisha", short_code: "IN-OR" },
      ],
    };
    expect(addressPartsFromFeature(feature)).toEqual({ city: "Nuapada", state: "Odisha", stateCode: "21", pincode: "766105" });
  });
});

describe("Place of Supply per kind of supply", () => {
  const args = { deliveryStateCode: "22", sellerStateCode: "21", supplierStateCode: "21" };
  it("goods and fees at the delivery State, food and commission at the seller's", () => {
    expect(pos.placeOfSupplyFor(pos.SUPPLY_KIND.GOODS, args)).toBe("22");
    expect(pos.placeOfSupplyFor(pos.SUPPLY_KIND.SERVICE_FEE, args)).toBe("22");
    expect(pos.placeOfSupplyFor(pos.SUPPLY_KIND.FOOD, args)).toBe("21");
    expect(pos.placeOfSupplyFor(pos.SUPPLY_KIND.COMMISSION, args)).toBe("21");
  });
  it("orders without a confirmed delivery State stay at the seller's State", () => {
    expect(pos.placeOfSupplyFor(pos.SUPPLY_KIND.GOODS, { sellerStateCode: "21" })).toBe("21");
    expect(pos.deliveryStateCodeOf({ address: { state: "Odisha" } })).toBeNull();
    expect(pos.deliveryStateCodeOf({ address: { stateCode: "22" } })).toBe("22");
  });
});

const restaurant = { gstStatus: "REGISTERED", gstin: "21ABCDE1234F1ZC", businessType: "RESTAURANT", ecoTaxMechanism: "SECTION_9_5" };
const gstConfig = { deliveryFeeSac: "996813", handlingFeeSac: "998599", platformFeeSac: "998599" };

const restaurantOrder = async () => ({
  _id: "o1",
  orderId: "ORD-1",
  items: [{ product: "p1", name: "Thali", quantity: 2, price: 100 }],
  paymentBreakdown: await generateOrderPaymentBreakdown({
    preHydratedItems: [
      { productId: "p1", productName: "Thali", quantity: 2, price: 100, sellerId: "s1", subcategoryId: "sub-1", productGstRate: 5, productType: "FOOD" },
    ],
    distanceKm: 0,
    deliverySettings: { gstConfig: { gstOnTopEnabled: true }, globalPlatformFeeType: "fixed", globalPlatformFeeValue: 10 },
    commissionBase: "original",
    sellerTaxProfile: restaurant,
    packagingCharge: 20,
  }),
});

describe("ZF invoice for a customer in another State", () => {
  it("food and packaging CGST+SGST at the restaurant's State, the fees IGST at the customer's", async () => {
    const order = await restaurantOrder();
    const doc = buildCustomerDocument(order, { supplierStateCode: "21", foodPosCode: "21", feePosCode: "22", gstConfig });
    const food = doc.lines.find((l) => l.kind === "FOOD");
    const packaging = doc.lines.find((l) => l.kind === "PACKAGING");
    const fee = doc.lines.find((l) => l.kind === "PLATFORM_FEE");
    expect(food).toMatchObject({ placeOfSupplyCode: "21", placeOfSupply: "Odisha", isInterState: false, cgstAmount: 5, sgstAmount: 5, igstAmount: 0 });
    expect(packaging).toMatchObject({ placeOfSupplyCode: "21", isInterState: false, igstAmount: 0 });
    expect(fee).toMatchObject({ placeOfSupplyCode: "22", placeOfSupply: "Chhattisgarh", isInterState: true, cgstAmount: 0, igstAmount: 1.8 });
    expect(doc.isInterState).toBe(true);
    // The totals are the same GST, only split differently.
    expect(doc.gstAmount).toBe(12.8);
    expect(doc.igstAmount).toBe(1.8);
  });

  it("all lines intra-State when the customer is in the restaurant's State", async () => {
    const order = await restaurantOrder();
    const doc = buildCustomerDocument(order, { supplierStateCode: "21", foodPosCode: "21", feePosCode: "21", gstConfig });
    expect(doc.isInterState).toBe(false);
    expect(doc.igstAmount).toBe(0);
  });

  it("the old single posCode still works", async () => {
    const order = await restaurantOrder();
    const doc = buildCustomerDocument(order, { supplierStateCode: "21", posCode: "21", gstConfig });
    expect(doc.lines.every((l) => l.placeOfSupplyCode === "21" && !l.isInterState)).toBe(true);
  });

  it("a credit note for returned food keeps the food line's split", async () => {
    const order = await restaurantOrder();
    const doc = buildCustomerDocument(order, { supplierStateCode: "21", foodPosCode: "21", feePosCode: "22", gstConfig });
    const [credit] = buildReturnCreditLines(doc, order, [{ itemIndex: 0, quantity: 1 }]);
    expect(credit).toMatchObject({ igstAmount: 0, cgstAmount: 2.5, sgstAmount: 2.5, placeOfSupplyCode: "21" });
  });

  it("commission stays at the seller's State", async () => {
    const order = await restaurantOrder();
    const doc = buildCommissionDocument(order, { supplierStateCode: "21", posCode: "21", gstConfig });
    expect(doc.lines[0]).toMatchObject({ placeOfSupplyCode: "21", isInterState: false });
  });
});

describe("reports and the bill", () => {
  const zf = {
    series: "ZF",
    docType: "INVOICE",
    status: "ISSUED",
    financialYear: "2026-27",
    documentNo: "ZF/26-27/000010",
    issuedAt: new Date("2026-12-08T06:00:00Z"),
    supplyType: "B2C",
    supplierStateCode: "21",
    placeOfSupply: "Chhattisgarh",
    placeOfSupplyCode: "22",
    isInterState: true,
    sellerGstin: "21ABCDE1234F1ZC",
    lines: [
      { kind: "FOOD", gstRate: 5, taxableValue: 200, cgstAmount: 5, sgstAmount: 5, igstAmount: 0, gstAmount: 10, lineTotal: 210, placeOfSupply: "Odisha", placeOfSupplyCode: "21", isInterState: false },
      { kind: "PLATFORM_FEE", gstRate: 18, taxableValue: 10, cgstAmount: 0, sgstAmount: 0, igstAmount: 1.8, gstAmount: 1.8, lineTotal: 11.8, placeOfSupply: "Chhattisgarh", placeOfSupplyCode: "22", isInterState: true },
    ],
  };

  it("the 9(5) report puts food at the restaurant's State", () => {
    const { register, summary } = buildSection95([zf]);
    const posCol = register.headers.indexOf("Place_Of_Supply_Code");
    expect(register.rows[0][posCol]).toBe("21");
    expect(summary.rows[0]).toContain("21");
  });

  it("the Place of Supply summary splits one ZF into intra- and inter-State rows", () => {
    const { summary } = buildPlaceOfSupplySummary([zf]);
    const rows = summary.rows.filter((r) => r[0] !== "TOTAL");
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r[3] === "21")).toEqual(expect.arrayContaining(["Intra-State", 5]));
    expect(rows.find((r) => r[3] === "22")).toEqual(expect.arrayContaining(["Inter-State", 18]));
    const total = summary.rows.at(-1);
    expect(total.slice(-5)).toEqual(["210.00", "1.80", "5.00", "5.00", "11.80"]);
  });

  it("documents issued before lines had a POS use the document's", () => {
    const old = { placeOfSupply: "Odisha", placeOfSupplyCode: "21", isInterState: false };
    expect(linePlaceOfSupply({ gstAmount: 10, cgstAmount: 5 }, old)).toEqual({ code: "21", name: "Odisha", interState: false });
  });

  it("the bill names each State when the supplies differ", () => {
    expect(placeOfSupplyText(zf, null)).toBe("Odisha (21): food & packaging; Chhattisgarh (22): charges");
    expect(placeOfSupplyText({ ...zf, lines: [zf.lines[0]] }, null)).toBe("Odisha (21)");
    expect(placeOfSupplyText(null, { placeOfSupply: "Chhattisgarh", placeOfSupplyCode: "22" })).toBe("Chhattisgarh (22)");
  });
});
