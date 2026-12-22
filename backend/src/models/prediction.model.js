import mongoose from 'mongoose';

export const PREDICTION_BUCKETS = Object.freeze(['0-5', '6-10', '11+']);
export const PREDICTION_STATUSES = Object.freeze(['pending', 'scored']);

const predictionSchema = new mongoose.Schema(
  {
    matchId: {
      type: String,
      required: true,
      index: true,
    },
    cycle: {
      type: Number,
      required: true,
      default: 1,
      min: 1,
    },
    inningsNumber: {
      type: Number,
      required: true,
      enum: [1, 2],
    },
    // 0-indexed over number (0 = first over 0.1..0.6, 1 = second over 1.1..1.6, ...).
    over: {
      type: Number,
      required: true,
      min: 0,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    userName: {
      type: String,
      required: true,
      trim: true,
    },
    bucket: {
      type: String,
      required: [true, 'bucket is required (0-5, 6-10, or 11+).'],
      enum: {
        values: PREDICTION_BUCKETS,
        message: 'bucket must be one of: 0-5, 6-10, 11+.',
      },
    },
    status: {
      type: String,
      enum: PREDICTION_STATUSES,
      default: 'pending',
    },
    actualRuns: {
      type: Number,
      default: null,
    },
    actualBucket: {
      type: String,
      enum: [...PREDICTION_BUCKETS, null],
      default: null,
    },
    actualWickets: {
      type: Number,
      default: null,
    },
    pointsAwarded: {
      type: Number,
      default: 0,
      min: 0,
    },
    scoredAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// Strictly one prediction per fan per over within a match cycle & innings.
predictionSchema.index(
  { matchId: 1, cycle: 1, inningsNumber: 1, over: 1, userId: 1 },
  { unique: true }
);

predictionSchema.index({ matchId: 1, cycle: 1, inningsNumber: 1, over: 1, status: 1 });

predictionSchema.set('toJSON', {
  transform: (doc, ret) => {
    ret.id = ret._id.toString();
    ret.innings = ret.inningsNumber;
    ret.userId = ret.userId?.toString();
    delete ret._id;
    delete ret.__v;
    return ret;
  },
});

export const Prediction = mongoose.model('Prediction', predictionSchema);
