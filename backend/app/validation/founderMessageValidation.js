import Joi from "joi";

const trimmedString = Joi.string().trim();

export const createFounderMessageSchema = Joi.object({
    message: trimmedString.min(1).max(2000).required().messages({
        "string.empty": "Please share your thoughts before posting.",
        "string.max": "Message cannot exceed 2000 characters.",
        "any.required": "Message is required.",
    }),
});

export const replyFounderMessageSchema = Joi.object({
    reply: trimmedString.min(1).max(2000).required().messages({
        "string.empty": "Reply cannot be empty.",
        "string.max": "Reply cannot exceed 2000 characters.",
        "any.required": "Reply is required.",
    }),
});
