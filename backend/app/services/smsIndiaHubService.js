import axios from "axios";
import { buildMessage, toIndianNumber } from "../utils/smsHelpers.js";

const SMS_INDIA_SUCCESS_CODE = "000";
const SMS_PATH = "/vendorsms/pushsms.aspx";
const DEFAULT_BASE_URL = "https://cloud.smsindiahub.in";
const SEND_FAILED_MESSAGE = "We could not send the OTP. Please try again.";

function getSmsIndiaConfig() {
  const configuredTimeout = Number.parseInt(process.env.SMS_INDIA_HUB_TIMEOUT_MS || "15000", 10);
  return {
    apiKey: String(process.env.SMS_INDIA_HUB_API_KEY || "").trim(),
    senderId: String(process.env.SMS_INDIA_HUB_SENDER_ID || "").trim(),
    dltTemplateId: String(process.env.SMS_INDIA_HUB_DLT_TEMPLATE_ID || "").trim(),
    gatewayId: String(process.env.SMS_INDIA_HUB_GWID || "2").trim(),
    peId: String(process.env.SMS_INDIA_HUB_PE_ID || "").trim(),
    baseUrl: String(process.env.SMS_INDIA_HUB_URL || "").trim() || DEFAULT_BASE_URL,
    timeoutMs: Number.isFinite(configuredTimeout) ? Math.max(15000, configuredTimeout) : 15000,
  };
}

function parseSmsIndiaResponse(payload) {
  let body = payload;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      return { code: null };
    }
  }
  return {
    code: body && typeof body === "object" && !Array.isArray(body)
      ? String(body.ErrorCode ?? "") || null
      : null,
  };
}

function mapSmsIndiaError(code) {
  const messages = {
    "001": "SMS India HUB configuration issue",
    "006": "SMS India HUB DLT template mismatch",
    "007": "SMS India HUB API key is invalid",
    "021": "SMS India HUB credits exhausted",
  };
  const error = new Error(messages[code] || SEND_FAILED_MESSAGE);
  error.statusCode = code === "001" || code === "006" || code === "007" ? 500 : 502;
  error.providerCode = code || undefined;
  return error;
}

function logSendFailure({ status, code, phone }) {
  console.warn("SMS India HUB send failed", {
    status,
    errorCode: code || "none",
    phoneLast4: String(phone || "").replace(/\D/g, "").slice(-4),
  });
}

export async function sendSmsIndiaHubOtp({ phone, otp, message }) {
  // Read configuration at call time, after dotenv has loaded the backend environment.
  const config = getSmsIndiaConfig();
  const missing = [
    ["apiKey", config.apiKey],
    ["senderId", config.senderId],
  ].filter(([, value]) => !value).map(([name]) => name);
  if (missing.length) {
    const error = new Error(`Missing SMS India HUB config: ${missing.join(", ")}`);
    error.statusCode = 500;
    throw error;
  }

  let url;
  try {
    url = new URL(SMS_PATH, config.baseUrl).toString();
  } catch {
    const error = new Error("Invalid SMS India HUB URL configuration");
    error.statusCode = 500;
    throw error;
  }

  const msisdn = toIndianNumber(phone);
  let response;
  try {
    response = await axios.get(url, {
      params: {
        APIKey: config.apiKey,
        msisdn,
        sid: config.senderId,
        msg: message || buildMessage(otp),
        fl: "0",
        gwid: config.gatewayId,
        ...(config.dltTemplateId
          ? {
              TemplateID: config.dltTemplateId,
              DLT_TE_ID: config.dltTemplateId,
              TE_ID: config.dltTemplateId,
            }
          : {}),
        ...(config.peId
          ? {
              PE_ID: config.peId,
              EntityId: config.peId,
            }
          : {}),
      },
      timeout: config.timeoutMs,
      validateStatus: () => true,
    });
  } catch (cause) {
    const status = cause?.response?.status || 0;
    const code = parseSmsIndiaResponse(cause?.response?.data).code;
    logSendFailure({ status, code, phone });
    throw mapSmsIndiaError(code);
  }

  const status = response.status;
  const { code } = parseSmsIndiaResponse(response.data);
  if (status < 200 || status >= 300 || code !== SMS_INDIA_SUCCESS_CODE) {
    logSendFailure({ status, code, phone });
    throw mapSmsIndiaError(code);
  }

  return { provider: "sms_india_hub", providerCode: code };
}

export const __testables = {
  getSmsIndiaConfig,
  mapSmsIndiaError,
  parseSmsIndiaResponse,
};
