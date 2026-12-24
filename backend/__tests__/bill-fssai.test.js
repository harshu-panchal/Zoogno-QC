import { describe, expect, it } from "@jest/globals";

const { commonFssai, isValidFssai } = await import("../app/services/gst/fssaiService.js");

describe("seller FSSAI from the products", () => {
  it("accepts only 14-digit licence numbers", () => {
    expect(isValidFssai("22026037000168")).toBe(true);
    expect(isValidFssai("2202 6037 0001 68")).toBe(true);
    expect(isValidFssai("123456789")).toBe(false);
    expect(isValidFssai("-087543213456789")).toBe(false);
  });

  it("uses the licence when all products agree, ignoring blanks and junk", () => {
    expect(commonFssai(["22026037000168", "", null, "22026037000168", "123"])).toBe("22026037000168");
  });

  it("guesses nothing when products carry different licences (e.g. manufacturers')", () => {
    expect(commonFssai(["10012012000065", "10012031000312"])).toBe("");
    expect(commonFssai([])).toBe("");
  });
});
