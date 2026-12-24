import express from "express";
import {
    createFounderMessage,
    getMyFounderMessages,
    getAllFounderMessages,
    markFounderMessageRead,
    replyFounderMessage,
} from "../controller/founderMessageController.js";
import { verifyToken, allowRoles } from "../middleware/authMiddleware.js";
import { validate } from "../middleware/validate.js";
import {
    createFounderMessageSchema,
    replyFounderMessageSchema,
} from "../validation/founderMessageValidation.js";

const router = express.Router();

// Customer routes
router.post(
    "/",
    verifyToken,
    allowRoles("customer", "user"),
    validate(createFounderMessageSchema),
    createFounderMessage
);
router.get(
    "/my",
    verifyToken,
    allowRoles("customer", "user"),
    getMyFounderMessages
);

// Admin routes
router.get(
    "/admin/all",
    verifyToken,
    allowRoles("admin"),
    getAllFounderMessages
);
router.patch(
    "/admin/:id/read",
    verifyToken,
    allowRoles("admin"),
    markFounderMessageRead
);
router.post(
    "/admin/:id/reply",
    verifyToken,
    allowRoles("admin"),
    validate(replyFounderMessageSchema),
    replyFounderMessage
);

export default router;
