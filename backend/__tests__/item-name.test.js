import { describe, expect, it } from "@jest/globals";
import { nameWithVariant } from "../app/utils/itemName.js";

describe("nameWithVariant", () => {
  const item = (name, variantName, variantSlot = "momo-0D9877") => ({ name, variantName, variantSlot });

  it("appends the variant, tidying double spaces", () => {
    expect(nameWithVariant(item("Chicken Momo", "5 piece"))).toBe("Chicken Momo (5 piece)");
    expect(nameWithVariant(item("Non- veg Thukpa", "4  peice"))).toBe("Non- veg Thukpa (4 peice)");
  });

  it("leaves off variants that say nothing", () => {
    for (const v of ["", undefined, "1", "2.5", "Default", "momo-0D9877"]) {
      expect(nameWithVariant(item("Fries", v))).toBe("Fries");
    }
  });

  it("does not repeat a variant the name already carries", () => {
    expect(nameWithVariant(item("Cold Drink 500 ml", "500 ML"))).toBe("Cold Drink 500 ml");
    expect(nameWithVariant(item("Chicken Momo (5 piece)", "5 piece"))).toBe("Chicken Momo (5 piece)");
    expect(nameWithVariant(item("Atta, 5 kg", "5KG"))).toBe("Atta, 5 kg");
  });

  it("matches the name as whole words only", () => {
    expect(nameWithVariant(item("Halfmoon Cake", "Half"))).toBe("Halfmoon Cake (Half)");
  });

  it("keeps a real variant that was also saved as the slot", () => {
    expect(nameWithVariant(item("Atta", "5 kg", "5 kg"))).toBe("Atta (5 kg)");
  });

  it("uses the name passed in", () => {
    expect(nameWithVariant({ variantName: "Full" }, "Biryani")).toBe("Biryani (Full)");
  });
});
