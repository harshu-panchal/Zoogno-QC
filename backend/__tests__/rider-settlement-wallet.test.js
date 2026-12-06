import { beforeEach, describe, expect, it, jest } from "@jest/globals";

const mockOrderAggregate = jest.fn();
const mockTxnAggregate = jest.fn();
const mockPayoutAggregate = jest.fn();
const mockPenaltyAggregate = jest.fn();

jest.unstable_mockModule("../app/models/order.js", () => ({
  default: { aggregate: mockOrderAggregate },
}));
jest.unstable_mockModule("../app/models/transaction.js", () => ({
  default: { aggregate: mockTxnAggregate, find: jest.fn() },
}));
jest.unstable_mockModule("../app/models/seller.js", () => ({ default: {} }));
jest.unstable_mockModule("../app/models/delivery.js", () => ({ default: {} }));
jest.unstable_mockModule("../app/models/settlementPayout.js", () => ({
  default: { aggregate: mockPayoutAggregate },
  BENEFICIARY_TYPE: { SELLER: "SELLER", DELIVERY_PARTNER: "DELIVERY_PARTNER" },
  SETTLEMENT_PAYOUT_STATUS: { PAID: "PAID", CANCELLED: "CANCELLED" },
  COMMITTED_PAYOUT_STATUSES: ["PAID"],
  PAYOUT_CHANNEL: { MANUAL: "MANUAL" },
}));
jest.unstable_mockModule("../app/models/penalty.js", () => ({
  default: { aggregate: mockPenaltyAggregate },
  PENALTY_STATUS: { APPLIED: "APPLIED" },
}));
jest.unstable_mockModule("../app/services/emailService.js", () => ({ sendSettlementEmail: jest.fn() }));

const { getEligibleEarnings, getRemainingPayable, getTotalPaid } = await import(
  "../app/services/finance/settlementService.js"
);

const RIDER = "6999788ed49e8099e8a7b11f";

beforeEach(() => {
  jest.clearAllMocks();
  mockOrderAggregate.mockResolvedValue([{ total: 1000 }]);
  // First Transaction aggregate of a kind: extra earnings; the Withdrawal one: old withdrawals.
  mockTxnAggregate.mockImplementation(async ([{ $match }]) =>
    $match.type === "Withdrawal" ? [{ total: 200 }] : [{ total: 150 }],
  );
  mockPayoutAggregate.mockResolvedValue([{ total: 300 }]);
  mockPenaltyAggregate.mockResolvedValue([{ total: 50, count: 1 }]);
});

describe("delivery partner settlement wallet", () => {
  it("credits delivered orders at once, without the seller return window", async () => {
    await expect(getEligibleEarnings("DELIVERY_PARTNER", RIDER)).resolves.toBe(1150);

    const { $match } = mockOrderAggregate.mock.calls[0][0][0];
    expect(JSON.stringify($match)).not.toContain("returnWindowExpiresAt");
    expect($match.$or).toEqual([{ status: "delivered" }, { workflowStatus: "DELIVERED" }]);
    expect($match["settlementStatus.riderPayout"]).toEqual({ $nin: ["HOLD", "CANCELLED"] });
  });

  it("counts surge, incentive, bonus and return-pickup credits", async () => {
    await getEligibleEarnings("DELIVERY_PARTNER", RIDER);

    const { $match } = mockTxnAggregate.mock.calls[0][0][0];
    expect($match.status).toBe("Settled");
    expect($match.$or[0]).toEqual({ type: { $in: ["Surge", "Incentive", "Bonus"] } });
    expect($match.$or[1].reference.test("RET-PICK-ORD-1")).toBe(true);
    expect($match.$or[1].reference.test("DEL-ERN-ORD-1")).toBe(false);
  });

  it("counts settled old withdrawals as already paid, so they are not paid twice", async () => {
    await expect(getTotalPaid("DELIVERY_PARTNER", RIDER)).resolves.toBe(500);
    await expect(getRemainingPayable("DELIVERY_PARTNER", RIDER)).resolves.toEqual({
      earned: 1150,
      committed: 500,
      penalty: 50,
      remaining: 600,
    });
  });

  it("leaves seller earnings gated by the return window", async () => {
    await expect(getEligibleEarnings("SELLER", RIDER)).resolves.toBe(1000);
    const { $match } = mockOrderAggregate.mock.calls[0][0][0];
    expect(JSON.stringify($match)).toContain("returnWindowExpiresAt");
    expect(mockTxnAggregate).not.toHaveBeenCalled();
    await expect(getTotalPaid("SELLER", RIDER)).resolves.toBe(300);
  });
});
