import mongoose from "mongoose";

const founderMessageSchema = new mongoose.Schema(
    {
        customerId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
            index: true,
        },
        message: {
            type: String,
            required: true,
            trim: true,
            maxlength: 2000,
        },
        status: {
            type: String,
            enum: ["unread", "read", "replied"],
            default: "unread",
            index: true,
        },
        adminReply: {
            type: String,
            trim: true,
            maxlength: 2000,
            default: "",
        },
        repliedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Admin",
            default: null,
        },
        repliedAt: {
            type: Date,
            default: null,
        },
        readAt: {
            type: Date,
            default: null,
        },
    },
    { timestamps: true }
);

founderMessageSchema.index({ customerId: 1, createdAt: -1 });
founderMessageSchema.index({ status: 1, createdAt: -1 });

export default mongoose.model("FounderMessage", founderMessageSchema);
