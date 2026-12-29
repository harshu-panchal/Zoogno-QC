import { jest } from "@jest/globals";

const mockAxiosGet = jest.fn();
jest.unstable_mockModule("axios", () => ({ default: { get: mockAxiosGet } }));

const { sendSmsIndiaHubOtp } = await import("../app/services/smsIndiaHubService.js");

describe("SMS India Hub transport", () => {
  let warning;

  beforeEach(() => {
    mockAxiosGet.mockReset();
    warning = jest.spyOn(console, "warn").mockImplementation(() => {});
    process.env.SMS_INDIA_HUB_API_KEY = "test-secret-key";
    process.env.SMS_INDIA_HUB_SENDER_ID = "SENDER";
    process.env.SMS_INDIA_HUB_DLT_TEMPLATE_ID = "dlt-template";
    process.env.SMS_INDIA_HUB_TEMPLATE_TEXT = "Your OTP is {{OTP}}";
    delete process.env.SMS_INDIA_HUB_URL;
    delete process.env.SMS_INDIA_HUB_TIMEOUT_MS;
  });

  afterEach(() => warning.mockRestore());

  it.each(["9123456789", "+919123456789"])(
    "uses direct HTTPS and normalizes %s to 91 plus ten digits",
    async (phone) => {
      mockAxiosGet.mockResolvedValue({ status: 200, data: { ErrorCode: "000" } });

      const result = await sendSmsIndiaHubOtp({ phone, otp: "4321" });

      expect(mockAxiosGet).toHaveBeenCalledWith(
        "https://cloud.smsindiahub.in/vendorsms/pushsms.aspx",
        expect.objectContaining({
          timeout: 15000,
          params: expect.objectContaining({
            APIKey: "test-secret-key",
            msisdn: "919123456789",
            sid: "SENDER",
            msg: "Your OTP is 4321",
            TemplateID: "dlt-template",
          }),
        }),
      );
      expect(result).toEqual({ provider: "sms_india_hub", providerCode: "000" });
      expect(JSON.stringify(result)).not.toContain("4321");
    },
  );

  it("uses the configured Worker base URL and appends the provider path", async () => {
    process.env.SMS_INDIA_HUB_URL = "https://sms-relay.example.workers.dev";
    process.env.SMS_INDIA_HUB_TIMEOUT_MS = "10000";
    mockAxiosGet.mockResolvedValue({ status: 200, data: '{"ErrorCode":"000"}' });

    await sendSmsIndiaHubOtp({ phone: "9123456789", otp: "4321" });

    expect(mockAxiosGet.mock.calls[0][0]).toBe(
      "https://sms-relay.example.workers.dev/vendorsms/pushsms.aspx",
    );
    expect(mockAxiosGet.mock.calls[0][1].timeout).toBe(15000);
    expect(mockAxiosGet.mock.calls[0][1].validateStatus(403)).toBe(true);
  });

  it.each([
    ["provider error", { status: 200, data: { ErrorCode: "006" } }, "006"],
    ["plain refusal", { status: 200, data: "Failed#Parameter Missing" }, "none"],
    ["relay forbidden", { status: 403, data: { ErrorCode: "000" } }, "000"],
  ])("rejects %s without leaking the response", async (_case, response, code) => {
    mockAxiosGet.mockResolvedValue(response);

    await expect(sendSmsIndiaHubOtp({ phone: "9123456789", otp: "4321" }))
      .rejects.toMatchObject({ statusCode: expect.any(Number) });
    expect(warning).toHaveBeenCalledWith("SMS India HUB send failed", {
      status: response.status,
      errorCode: code,
      phoneLast4: "6789",
    });
    expect(JSON.stringify(warning.mock.calls)).not.toContain("4321");
    expect(JSON.stringify(warning.mock.calls)).not.toContain("test-secret-key");
  });

  it("returns a send error after a timeout without retrying", async () => {
    mockAxiosGet.mockRejectedValue({ code: "ECONNABORTED", message: "test-secret-key 4321" });

    await expect(sendSmsIndiaHubOtp({ phone: "9123456789", otp: "4321" }))
      .rejects.toMatchObject({
        message: "We could not send the OTP. Please try again.",
        statusCode: 502,
      });
    expect(mockAxiosGet).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warning.mock.calls)).not.toContain("test-secret-key");
  });
});
