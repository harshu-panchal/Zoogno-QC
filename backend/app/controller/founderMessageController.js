import mongoose from "mongoose";
import FounderMessage from "../models/founderMessage.js";
import User from "../models/customer.js";
import handleResponse from "../utils/helper.js";
import getPagination from "../utils/pagination.js";
import { parseSearchTerm, searchRegex } from "../utils/searchTerm.js";
import { emitNotificationEvent } from "../modules/notifications/notification.emitter.js";
import { NOTIFICATION_EVENTS } from "../modules/notifications/notification.constants.js";

/**
 * Customer submits a new letter/thought to the founder.
 */
export const createFounderMessage = async (req, res) => {
    try {
        const customerId = req.user?.id;
        const message = String(req.body?.message || "").trim();

        if (!customerId) {
            return handleResponse(res, 401, "Unauthorized");
        }

        const created = await FounderMessage.create({
            customerId,
            message,
            status: "unread",
        });

        return handleResponse(res, 201, "Your letter has been sent to the founder", created);
    } catch (error) {
        return handleResponse(res, 500, error.message || "Failed to send message");
    }
};

/**
 * Customer fetches their submitted letters and any founder replies.
 */
export const getMyFounderMessages = async (req, res) => {
    try {
        const customerId = req.user?.id;
        if (!customerId) {
            return handleResponse(res, 401, "Unauthorized");
        }

        const messages = await FounderMessage.find({ customerId })
            .sort({ createdAt: -1 })
            .select("-__v")
            .lean();

        return handleResponse(res, 200, "Letters fetched successfully", {
            items: messages,
        });
    } catch (error) {
        return handleResponse(res, 500, error.message || "Failed to fetch letters");
    }
};

/**
 * Admin fetches paginated founder letters with optional status & search filters.
 */
export const getAllFounderMessages = async (req, res) => {
    try {
        const { page, limit, skip } = getPagination(req);
        const statusFilter = String(req.query?.status || "all").trim().toLowerCase();
        const search = parseSearchTerm(req.query?.search);

        const query = {};
        if (["unread", "read", "replied"].includes(statusFilter)) {
            query.status = statusFilter;
        }

        if (search) {
            const regex = searchRegex(search);
            const matchingUsers = await User.find({
                $or: [{ name: regex }, { phone: regex }, { email: regex }],
            })
                .select("_id")
                .lean();
            const userIds = matchingUsers.map((u) => u._id);

            query.$or = [{ message: regex }, { adminReply: regex }];
            if (userIds.length > 0) {
                query.$or.push({ customerId: { $in: userIds } });
            }
        }

        const [items, total, unreadCount, repliedCount] = await Promise.all([
            FounderMessage.find(query)
                .populate("customerId", "name phone email")
                .populate("repliedBy", "name email")
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limit)
                .lean(),
            FounderMessage.countDocuments(query),
            FounderMessage.countDocuments({ status: "unread" }),
            FounderMessage.countDocuments({ status: "replied" }),
        ]);

        return handleResponse(res, 200, "Founder letters fetched successfully", {
            items,
            total,
            page,
            limit,
            totalPages: Math.max(1, Math.ceil(total / limit)),
            counts: {
                unread: unreadCount,
                replied: repliedCount,
            },
        });
    } catch (error) {
        return handleResponse(res, 500, error.message || "Failed to fetch founder letters");
    }
};

/**
 * Admin marks an unread letter as read.
 */
export const markFounderMessageRead = async (req, res) => {
    try {
        const { id } = req.params;
        if (!mongoose.Types.ObjectId.isValid(id)) {
            return handleResponse(res, 400, "Invalid message ID");
        }

        const doc = await FounderMessage.findById(id);
        if (!doc) {
            return handleResponse(res, 404, "Letter not found");
        }

        if (doc.status === "unread") {
            doc.status = "read";
            doc.readAt = new Date();
            await doc.save();
        }

        const populated = await FounderMessage.findById(doc._id)
            .populate("customerId", "name phone email")
            .populate("repliedBy", "name email")
            .lean();

        return handleResponse(res, 200, "Letter marked as read", populated);
    } catch (error) {
        return handleResponse(res, 500, error.message || "Failed to update letter");
    }
};

/**
 * Admin sends a single reply to a customer's letter and notifies the customer.
 */
export const replyFounderMessage = async (req, res) => {
    try {
        const { id } = req.params;
        const adminId = req.user?.id;
        const reply = String(req.body?.reply || "").trim();

        if (!mongoose.Types.ObjectId.isValid(id)) {
            return handleResponse(res, 400, "Invalid message ID");
        }

        const doc = await FounderMessage.findById(id);
        if (!doc) {
            return handleResponse(res, 404, "Letter not found");
        }

        if (doc.status === "replied" && doc.adminReply) {
            return handleResponse(res, 400, "This letter has already been replied to");
        }

        doc.adminReply = reply;
        doc.status = "replied";
        doc.repliedBy = adminId || null;
        doc.repliedAt = new Date();
        if (!doc.readAt) {
            doc.readAt = doc.repliedAt;
        }
        await doc.save();

        emitNotificationEvent(NOTIFICATION_EVENTS.FOUNDER_MESSAGE_REPLY, {
            userId: doc.customerId,
            customerId: doc.customerId,
            messageId: String(doc._id),
            replyPreview: reply,
        });

        const populated = await FounderMessage.findById(doc._id)
            .populate("customerId", "name phone email")
            .populate("repliedBy", "name email")
            .lean();

        return handleResponse(res, 200, "Reply sent to customer", populated);
    } catch (error) {
        return handleResponse(res, 500, error.message || "Failed to send reply");
    }
};
