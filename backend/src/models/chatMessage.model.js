import mongoose from 'mongoose';

const chatMessageSchema = new mongoose.Schema(
  {
    matchId: {
      type: String,
      required: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    userName: {
      type: String,
      required: true,
      trim: true,
    },
    userRole: {
      type: String,
      enum: ['fan', 'admin'],
      default: 'fan',
    },
    text: {
      type: String,
      required: [true, 'Message text is required.'],
      trim: true,
      minlength: [1, 'Message cannot be empty.'],
      maxlength: [400, 'Message cannot exceed 400 characters.'],
    },
    moderation: {
      status: {
        type: String,
        enum: ['approved'],
        default: 'approved',
      },
      provider: {
        type: String,
        default: 'local',
      },
    },
  },
  {
    timestamps: true,
  }
);

chatMessageSchema.index({ matchId: 1, createdAt: -1 });

chatMessageSchema.set('toJSON', {
  transform: (doc, ret) => {
    ret.id = ret._id.toString();
    ret.userId = ret.userId?.toString();
    delete ret._id;
    delete ret.__v;
    return ret;
  },
});

export const ChatMessage = mongoose.model('ChatMessage', chatMessageSchema);
