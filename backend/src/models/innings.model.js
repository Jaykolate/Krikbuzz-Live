import mongoose from 'mongoose';

export const INNINGS_STATUSES = Object.freeze(['not_started', 'in_progress', 'completed']);

const extrasSchema = new mongoose.Schema(
  {
    total: { type: Number, default: 0, min: 0 },
    wides: { type: Number, default: 0, min: 0 },
    noBalls: { type: Number, default: 0, min: 0 },
    byes: { type: Number, default: 0, min: 0 },
    legByes: { type: Number, default: 0, min: 0 },
    penalties: { type: Number, default: 0, min: 0 },
  },
  { _id: false }
);

const inningsSchema = new mongoose.Schema(
  {
    matchId: {
      type: String,
      required: true,
      index: true,
    },
    inningsNumber: {
      type: Number,
      required: true,
      enum: [1, 2],
    },
    battingTeam: {
      type: String,
      required: true,
      trim: true,
    },
    bowlingTeam: {
      type: String,
      required: true,
      trim: true,
    },
    status: {
      type: String,
      enum: INNINGS_STATUSES,
      default: 'in_progress',
    },
    target: {
      type: Number,
      default: null,
      min: 1,
    },
    runs: {
      type: Number,
      default: 0,
      min: 0,
    },
    wickets: {
      type: Number,
      default: 0,
      min: 0,
      max: 10,
    },
    // Count of legal deliveries bowled in this innings (source of truth for overs).
    legalBalls: {
      type: Number,
      default: 0,
      min: 0,
    },
    extras: {
      type: extrasSchema,
      default: () => ({}),
    },
    fours: {
      type: Number,
      default: 0,
      min: 0,
    },
    sixes: {
      type: Number,
      default: 0,
      min: 0,
    },
    dots: {
      type: Number,
      default: 0,
      min: 0,
    },
    summary: {
      headline: { type: String, default: null },
      highlights: { type: [String], default: [] },
      provider: { type: String, default: null },
      generatedAt: { type: Date, default: null },
    },
  },
  {
    timestamps: true,
  }
);

inningsSchema.index({ matchId: 1, inningsNumber: 1 }, { unique: true });

inningsSchema.set('toJSON', {
  transform: (doc, ret) => {
    ret.id = ret._id.toString();
    delete ret._id;
    delete ret.__v;
    return ret;
  },
});

export const Innings = mongoose.model('Innings', inningsSchema);
