import mongoose from 'mongoose';

export const EXTRA_TYPES = Object.freeze([
  'none',
  'wide',
  'no_ball',
  'bye',
  'leg_bye',
  'penalty',
]);

export const WICKET_TYPES = Object.freeze([
  'none',
  'bowled',
  'caught',
  'lbw',
  'run_out',
  'stumped',
  'hit_wicket',
]);

export const BALL_EVENT_TYPES = Object.freeze([
  'dot',
  'run',
  'four',
  'six',
  'wicket',
  'wide',
  'no_ball',
  'bye',
  'leg_bye',
  'penalty',
]);

const ballSchema = new mongoose.Schema(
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
    // Strictly monotonic sequence number unique within a match.
    seq: {
      type: Number,
      required: true,
      min: 1,
    },
    // 0-indexed over number (0 = first over, 1 = second over, ...).
    over: {
      type: Number,
      required: true,
      min: 0,
    },
    // Delivery slot within the over (1..6). Illegal balls stay on the upcoming legal slot.
    ballInOver: {
      type: Number,
      required: true,
      min: 1,
      max: 6,
    },
    displayOver: {
      type: String,
      required: true,
    },
    batter: {
      type: String,
      required: [true, 'Batter name is required.'],
      trim: true,
    },
    nonStriker: {
      type: String,
      trim: true,
      default: '',
    },
    bowler: {
      type: String,
      required: [true, 'Bowler name is required.'],
      trim: true,
    },
    runsBat: {
      type: Number,
      default: 0,
      min: 0,
      max: 6,
    },
    extraType: {
      type: String,
      enum: EXTRA_TYPES,
      default: 'none',
    },
    extraRuns: {
      type: Number,
      default: 0,
      min: 0,
    },
    totalRuns: {
      type: Number,
      required: true,
      min: 0,
    },
    // False for wides, no-balls, and penalty awards; true for normal deliveries, byes, and leg-byes.
    isLegal: {
      type: Boolean,
      required: true,
    },
    isWicket: {
      type: Boolean,
      default: false,
    },
    wicketType: {
      type: String,
      enum: WICKET_TYPES,
      default: 'none',
    },
    playerOut: {
      type: String,
      trim: true,
      default: null,
    },
    eventType: {
      type: String,
      enum: BALL_EVENT_TYPES,
      required: true,
    },
    commentary: {
      type: String,
      default: null,
    },
    timestamp: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: false,
  }
);

ballSchema.index({ matchId: 1, seq: 1 }, { unique: true });
ballSchema.index({ matchId: 1, inningsNumber: 1, over: 1, seq: 1 });

ballSchema.set('toJSON', {
  transform: (doc, ret) => {
    ret.id = ret._id.toString();
    delete ret._id;
    delete ret.__v;
    return ret;
  },
});

export const Ball = mongoose.model('Ball', ballSchema);
