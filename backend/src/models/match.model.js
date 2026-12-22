import mongoose from 'mongoose';

export const MATCH_FORMATS = Object.freeze(['T20', 'ODI', 'TEST', 'CUSTOM']);
export const MATCH_STATUSES = Object.freeze(['scheduled', 'live', 'innings_break', 'completed']);
export const TOSS_DECISIONS = Object.freeze(['bat', 'bowl']);

const teamSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Team name is required.'],
      trim: true,
    },
    shortName: {
      type: String,
      required: [true, 'Team short name is required.'],
      trim: true,
      uppercase: true,
      maxlength: [6, 'Team short name must be at most 6 characters.'],
    },
    players: {
      type: [String],
      default: [],
    },
  },
  { _id: false }
);

const matchSchema = new mongoose.Schema(
  {
    matchId: {
      type: String,
      required: [true, 'matchId is required.'],
      unique: true,
      trim: true,
      match: [/^[a-zA-Z0-9_-]+$/, 'matchId may only contain letters, numbers, hyphens, and underscores.'],
    },
    title: {
      type: String,
      required: [true, 'Match title is required.'],
      trim: true,
    },
    format: {
      type: String,
      enum: {
        values: MATCH_FORMATS,
        message: `Format must be one of: ${MATCH_FORMATS.join(', ')}.`,
      },
      default: 'T20',
    },
    oversLimit: {
      type: Number,
      required: true,
      default: 20,
      min: [1, 'oversLimit must be at least 1.'],
      max: [90, 'oversLimit must be at most 90.'],
    },
    status: {
      type: String,
      enum: {
        values: MATCH_STATUSES,
        message: `Status must be one of: ${MATCH_STATUSES.join(', ')}.`,
      },
      default: 'scheduled',
    },
    venue: {
      type: String,
      trim: true,
      default: '',
    },
    teams: {
      home: {
        type: teamSchema,
        required: true,
      },
      away: {
        type: teamSchema,
        required: true,
      },
    },
    toss: {
      winner: {
        type: String,
        default: null,
      },
      decision: {
        type: String,
        enum: [...TOSS_DECISIONS, null],
        default: null,
      },
    },
    currentInningsNumber: {
      type: Number,
      enum: [1, 2],
      default: 1,
    },
    // Monotonic sequence number incremented atomically for every persisted delivery.
    lastSeq: {
      type: Number,
      default: 0,
      min: 0,
    },
    // Increments each time a looping demo match resets into a new cycle.
    cycle: {
      type: Number,
      default: 1,
      min: 1,
    },
    result: {
      type: String,
      default: null,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

matchSchema.set('toJSON', {
  transform: (doc, ret) => {
    ret.id = ret._id.toString();
    delete ret._id;
    delete ret.__v;
    return ret;
  },
});

export const Match = mongoose.model('Match', matchSchema);
