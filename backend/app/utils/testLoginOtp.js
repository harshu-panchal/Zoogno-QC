// This approved test account uses a fixed code only for login flows.
export const TEST_LOGIN_OTP = "1234";

export function isTestLoginOtpPhone(phone) {
  return ["6268423925", "916268423925", "+916268423925"].includes(
    String(phone || "").trim(),
  );
}
