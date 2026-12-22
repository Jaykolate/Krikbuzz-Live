import { EXTRA_TYPES, WICKET_TYPES } from '../models/ball.model.js';

export const ILLEGAL_EXTRA_TYPES = Object.freeze(['wide', 'no_ball', 'penalty']);
export const WICKET_ALLOWED_ON_WIDE = Object.freeze(['stumped', 'run_out', 'hit_wicket']);
export const WICKET_ALLOWED_ON_NO_BALL = Object.freeze(['run_out']);

const createValidationError = (message) => {
  const err = new Error(message);
  err.statusCode = 400;
  err.name = 'ValidationError';
  return err;
};

/**
 * Returns true when a delivery counts toward the 6 legal balls of an over.
 * Wides, no-balls, and penalty awards do not consume a legal ball.
 */
export const isLegalDelivery = (extraType = 'none') => {
  return !ILLEGAL_EXTRA_TYPES.includes(extraType);
};

/**
 * Formats legal ball count into standard cricket overs notation (e.g. 14 -> "2.2").
 */
export const formatOvers = (legalBalls = 0) => {
  const safeBalls = Math.max(0, Math.floor(legalBalls));
  const completedOvers = Math.floor(safeBalls / 6);
  const ballsInCurrentOver = safeBalls % 6;
  return `${completedOvers}.${ballsInCurrentOver}`;
};

/**
 * Calculates run rate (runs per over) rounded to 2 decimal places.
 */
export const calculateRunRate = (runs = 0, legalBalls = 0) => {
  if (!legalBalls || legalBalls <= 0) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
};

/**
 * Computes the over number (0-indexed), slot within the over (1..6), and display string
 * from the number of legal balls already bowled in the innings.
 */
export const computeOverAndBall = (legalBallsBefore = 0) => {
  const safeBalls = Math.max(0, Math.floor(legalBallsBefore));
  const over = Math.floor(safeBalls / 6);
  const ballInOver = (safeBalls % 6) + 1;
  return {
    over,
    ballInOver,
    displayOver: `${over}.${ballInOver}`,
  };
};

/**
 * Classifies a delivery into a single UI/analytics event type.
 */
export const classifyEvent = ({ isWicket, extraType, runsBat, totalRuns }) => {
  if (isWicket) return 'wicket';
  if (extraType === 'wide') return 'wide';
  if (extraType === 'no_ball') return 'no_ball';
  if (extraType === 'penalty') return 'penalty';
  if (extraType === 'bye') return 'bye';
  if (extraType === 'leg_bye') return 'leg_bye';
  if (runsBat === 6) return 'six';
  if (runsBat === 4) return 'four';
  if (totalRuns === 0) return 'dot';
  return 'run';
};

/**
 * Validates and normalizes incoming delivery payload according to cricket scoring rules.
 */
export const normalizeDeliveryInput = (raw = {}) => {
  const batter = typeof raw.batter === 'string' ? raw.batter.trim() : '';
  const nonStriker = typeof raw.nonStriker === 'string' ? raw.nonStriker.trim() : '';
  const bowler = typeof raw.bowler === 'string' ? raw.bowler.trim() : '';

  if (!batter) {
    throw createValidationError('batter is required.');
  }
  if (!bowler) {
    throw createValidationError('bowler is required.');
  }

  const extraType = typeof raw.extraType === 'string' ? raw.extraType.trim().toLowerCase() : 'none';
  if (!EXTRA_TYPES.includes(extraType)) {
    throw createValidationError(`extraType must be one of: ${EXTRA_TYPES.join(', ')}.`);
  }

  const runsBat = raw.runsBat === undefined ? 0 : Number(raw.runsBat);
  if (!Number.isInteger(runsBat) || runsBat < 0 || runsBat > 6) {
    throw createValidationError('runsBat must be an integer between 0 and 6.');
  }

  let extraRuns;
  if (raw.extraRuns === undefined) {
    if (extraType === 'wide' || extraType === 'no_ball') {
      extraRuns = 1;
    } else if (extraType === 'penalty') {
      extraRuns = 5;
    } else {
      extraRuns = 0;
    }
  } else {
    extraRuns = Number(raw.extraRuns);
  }

  if (!Number.isInteger(extraRuns) || extraRuns < 0) {
    throw createValidationError('extraRuns must be a non-negative integer.');
  }

  const isWicket = Boolean(raw.isWicket);
  const wicketType = isWicket
    ? typeof raw.wicketType === 'string'
      ? raw.wicketType.trim().toLowerCase()
      : ''
    : 'none';

  if (isWicket) {
    if (!WICKET_TYPES.includes(wicketType) || wicketType === 'none') {
      throw createValidationError(
        `wicketType is required when isWicket is true and must be one of: ${WICKET_TYPES.filter((w) => w !== 'none').join(', ')}.`
      );
    }
  }

  if (extraType === 'none' && extraRuns !== 0) {
    throw createValidationError('extraRuns must be 0 when extraType is none.');
  }

  if (extraType === 'wide') {
    if (runsBat !== 0) {
      throw createValidationError('runsBat must be 0 on a wide delivery; add extra wides via extraRuns.');
    }
    if (extraRuns < 1) {
      throw createValidationError('extraRuns must be at least 1 on a wide delivery.');
    }
    if (isWicket && !WICKET_ALLOWED_ON_WIDE.includes(wicketType)) {
      throw createValidationError(
        `On a wide delivery, wicketType may only be: ${WICKET_ALLOWED_ON_WIDE.join(', ')}.`
      );
    }
  }

  if (extraType === 'no_ball') {
    if (extraRuns < 1) {
      throw createValidationError('extraRuns must be at least 1 on a no_ball delivery.');
    }
    if (isWicket && !WICKET_ALLOWED_ON_NO_BALL.includes(wicketType)) {
      throw createValidationError(
        `On a no_ball delivery, wicketType may only be: ${WICKET_ALLOWED_ON_NO_BALL.join(', ')}.`
      );
    }
  }

  if (extraType === 'bye' || extraType === 'leg_bye') {
    if (runsBat !== 0) {
      throw createValidationError(`runsBat must be 0 on a ${extraType} delivery.`);
    }
    if (extraRuns < 1) {
      throw createValidationError(`extraRuns must be at least 1 on a ${extraType} delivery.`);
    }
  }

  if (extraType === 'penalty') {
    if (runsBat !== 0) {
      throw createValidationError('runsBat must be 0 on a penalty award.');
    }
    if (extraRuns < 1) {
      throw createValidationError('extraRuns must be at least 1 on a penalty award.');
    }
    if (isWicket) {
      throw createValidationError('isWicket cannot be true on a penalty award.');
    }
  }

  const legal = isLegalDelivery(extraType);
  const totalRuns = runsBat + extraRuns;
  const playerOut = isWicket
    ? (typeof raw.playerOut === 'string' && raw.playerOut.trim()) || batter
    : null;
  const eventType = classifyEvent({ isWicket, extraType, runsBat, totalRuns });

  return {
    batter,
    nonStriker,
    bowler,
    runsBat,
    extraType,
    extraRuns,
    totalRuns,
    isLegal: legal,
    isWicket,
    wicketType,
    playerOut,
    eventType,
    commentary: typeof raw.commentary === 'string' ? raw.commentary.trim() : null,
  };
};

/**
 * Aggregates complete innings statistics purely from persisted Ball records.
 */
export const calculateInningsScore = (balls = []) => {
  const extras = {
    total: 0,
    wides: 0,
    noBalls: 0,
    byes: 0,
    legByes: 0,
    penalties: 0,
  };

  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let fours = 0;
  let sixes = 0;
  let dots = 0;

  for (const ball of balls) {
    runs += ball.totalRuns;
    if (ball.isWicket) wickets += 1;
    if (ball.isLegal) legalBalls += 1;

    if (ball.extraRuns > 0) {
      extras.total += ball.extraRuns;
      if (ball.extraType === 'wide') extras.wides += ball.extraRuns;
      else if (ball.extraType === 'no_ball') extras.noBalls += ball.extraRuns;
      else if (ball.extraType === 'bye') extras.byes += ball.extraRuns;
      else if (ball.extraType === 'leg_bye') extras.legByes += ball.extraRuns;
      else if (ball.extraType === 'penalty') extras.penalties += ball.extraRuns;
    }

    if (ball.runsBat === 4) fours += 1;
    if (ball.runsBat === 6) sixes += 1;
    if (ball.isLegal && ball.totalRuns === 0 && !ball.isWicket) dots += 1;
  }

  return {
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: calculateRunRate(runs, legalBalls),
    extras,
    fours,
    sixes,
    dots,
  };
};

/**
 * Builds enriched innings & match scoreboard summary including chase metrics when applicable.
 */
export const formatInningsSummary = (inningsDoc, oversLimit) => {
  const base = inningsDoc.toJSON ? inningsDoc.toJSON() : { ...inningsDoc };
  const overs = formatOvers(base.legalBalls);
  const runRate = calculateRunRate(base.runs, base.legalBalls);
  const maxLegalBalls = oversLimit * 6;
  const ballsRemaining = Math.max(0, maxLegalBalls - base.legalBalls);

  let runsNeeded = null;
  let requiredRunRate = null;

  if (base.target !== null && base.target !== undefined) {
    runsNeeded = Math.max(0, base.target - base.runs);
    requiredRunRate =
      runsNeeded === 0
        ? 0
        : ballsRemaining > 0
          ? Number(((runsNeeded * 6) / ballsRemaining).toFixed(2))
          : null;
  }

  return {
    ...base,
    overs,
    runRate,
    ballsRemaining,
    runsNeeded,
    requiredRunRate,
  };
};
