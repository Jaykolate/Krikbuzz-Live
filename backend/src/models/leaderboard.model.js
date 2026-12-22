import mongoose from 'mongoose';

const leaderboardEntrySchema = new mongoose.Schema(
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
    totalPoints: {
      type: Number,
      default: 0,
      min: 0,
    },
    predictionsCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    exactHits: {
      type: Number,
      default: 0,
      min: 0,
    },
    adjacentHits: {
      type: Number,
      default: 0,
      min: 0,
    },
    lastUpdatedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: false,
  }
);

leaderboardEntrySchema.index({ matchId: 1, userId: 1 }, { unique: true });
leaderboardEntrySchema.index({ matchId: 1, totalPoints: -1, exactHits: -1, lastUpdatedAt: 1 });

leaderboardEntrySchema.set('toJSON', {
  transform: (doc, ret) => {
    ret.id = ret._id.toString();
    ret.userId = ret.userId?.toString();
    delete ret._id;
    delete ret.__v;
    return ret;
  },
});

export const LeaderboardEntry = mongoose.model('LeaderboardEntry', leaderboardEntrySchema);
