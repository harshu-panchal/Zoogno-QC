import { jest } from "@jest/globals";

const mockCustomerFindOne = jest.fn();
const mockDeliveryFindOne = jest.fn();
const mockSendSms = jest.fn();

jest.unstable_mockModule("../app/models/customer.js", () => ({
  default: { findOne: mockCustomerFindOne },
}));
jest.unstable_mockModule("../app/models/delivery.js", () => ({
  default: { findOne: mockDeliveryFindOne },
}));
jest.unstable_mockModule("../app/services/smsIndiaHubService.js", () => ({
  sendSmsIndiaHubOtp: mockSendSms,
}));
jest.unstable_mockModule("../app/utils/otp.js", () => ({
  generateOTP: jest.fn(() => "4567"),
  useRealSMS: jest.fn(() => true),
}));
jest.unstable_mockModule("../app/services/mediaService.js", () => ({
  uploadToCloudinary: jest.fn(),
}));
jest.unstable_mockModule("../app/models/driverStatus.js", () => ({ default: {} }));
jest.unstable_mockModule("../app/config/firebaseAdmin.js", () => ({
  getFirebaseAdminApp: jest.fn(),
}));
jest.unstable_mockModule("../app/modules/notifications/token.model.js", () => ({ default: {} }));
jest.unstable_mockModule("../app/services/deliveryBroadcastCatchUp.js", () => ({
  offerOpenBroadcastsToDeliveryPartner: jest.fn(),
}));

const { issueCustomerOtp } = await import("../app/services/otpAuthService.js");
const { loginDelivery } = await import("../app/controller/deliveryAuthController.js");

function response() {
  const res = { status: jest.fn(), json: jest.fn() };
  res.status.mockReturnValue(res);
  return res;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockSendSms.mockResolvedValue({ provider: "sms_india_hub", providerCode: "000" });
  process.env.OTP_HASH_SECRET = "test-secret";
  process.env.OTP_RESEND_COOLDOWN_SECONDS = "15";
});

it("uses the approved fixed code only for customer login", async () => {
  const customer = {
    _id: "customer-1",
    phone: "+916268423925",
    otpSessionVersion: 0,
    save: jest.fn().mockResolvedValue({}),
  };
  mockCustomerFindOne.mockReturnValue({ select: jest.fn().mockResolvedValue(customer) });

  await issueCustomerOtp({ rawPhone: "6268423925", flow: "login" });

  expect(mockSendSms).not.toHaveBeenCalled();
  expect(customer.otpHash).toBeTruthy();
  expect(customer.otpHash).not.toBe("1234");
});

it("sends a real SMS to a former customer test number", async () => {
  const customer = {
    _id: "customer-2",
    phone: "+918982292201",
    otpSessionVersion: 0,
    save: jest.fn().mockResolvedValue({}),
  };
  mockCustomerFindOne.mockReturnValue({ select: jest.fn().mockResolvedValue(customer) });

  await issueCustomerOtp({ rawPhone: "8982292201", flow: "login" });

  expect(mockSendSms).toHaveBeenCalledWith({ phone: "+918982292201", otp: "4567" });
});

it("uses the approved fixed code only for delivery login", async () => {
  const delivery = { isVerified: true, save: jest.fn().mockResolvedValue({}) };
  mockDeliveryFindOne.mockResolvedValue(delivery);
  const res = response();

  await loginDelivery({ body: { phone: "6268423925" } }, res);

  expect(delivery.otp).toBe("1234");
  expect(mockSendSms).not.toHaveBeenCalled();
  expect(res.status).toHaveBeenCalledWith(200);
});

it("sends a real SMS to a former delivery test number", async () => {
  const delivery = { isVerified: true, save: jest.fn().mockResolvedValue({}) };
  mockDeliveryFindOne.mockResolvedValue(delivery);
  const res = response();

  await loginDelivery({ body: { phone: "8982292201" } }, res);

  expect(delivery.otp).toBe("4567");
  expect(mockSendSms).toHaveBeenCalledWith({ phone: "8982292201", otp: "4567" });
  expect(res.status).toHaveBeenCalledWith(200);
});

it("does not report a customer OTP as sent when the relay refuses it", async () => {
  const customer = {
    _id: "customer-2",
    phone: "+918982292201",
    otpSessionVersion: 0,
    save: jest.fn().mockResolvedValue({}),
  };
  mockCustomerFindOne.mockReturnValue({ select: jest.fn().mockResolvedValue(customer) });
  mockSendSms.mockRejectedValue(new Error("We could not send the OTP. Please try again."));

  await expect(issueCustomerOtp({ rawPhone: "8982292201", flow: "login" }))
    .rejects.toThrow("We could not send the OTP. Please try again.");
});

it("returns an error instead of delivery OTP sent when the relay refuses it", async () => {
  mockDeliveryFindOne.mockResolvedValue({
    isVerified: true,
    save: jest.fn().mockResolvedValue({}),
  });
  mockSendSms.mockRejectedValue(new Error("We could not send the OTP. Please try again."));
  const res = response();

  await loginDelivery({ body: { phone: "8982292201" } }, res);

  expect(res.status).toHaveBeenCalledWith(500);
  expect(res.json.mock.calls[0][0]).toMatchObject({
    success: false,
    message: "We could not send the OTP. Please try again.",
  });
});
