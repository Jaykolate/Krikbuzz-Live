import { Ball } from '../models/ball.model.js';
import { Innings } from '../models/innings.model.js';
import { MATCH_FORMATS, Match, TOSS_DECISIONS } from '../models/match.model.js';
import { matchEvents } from './matchEvents.js';
import {
  calculateInningsScore,
  computeOverAndBall,
  formatInningsSummary,
  normalizeDeliveryInput,
} from './scoring.service.js';

const createHttpError = (statusCode, name, message) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.name = name;
  return err;
};

const normalizeTeamInput = (team, label) => {
  const name = typeof team?.name === 'string' ? team.name.trim() : '';
  const shortName = typeof team?.shortName === 'string' ? team.shortName.trim().toUpperCase() : '';
  const players = Array.isArray(team?.players)
    ? team.players.map((p) => String(p).trim()).filter(Boolean)
    : [];

  if (!name || !shortName) {
    throw createHttpError(400, 'ValidationError', `${label} team requires name and shortName.`);
  }

  return { name, shortName, players };
};

const resolveFirstInningsOrder = (home, away, tossWinner, tossDecision) => {
  if (!tossWinner || !tossDecision) {
    return { battingTeam: home.name, bowlingTeam: away.name };
  }

  const normalizedWinner = tossWinner.trim().toLowerCase();
  const homeMatches =
    normalizedWinner === home.name.toLowerCase() || normalizedWinner === home.shortName.toLowerCase();
  const awayMatches =
    normalizedWinner === away.name.toLowerCase() || normalizedWinner === away.shortName.toLowerCase();

  if (!homeMatches && !awayMatches) {
    throw createHttpError(400, 'ValidationError', 'toss.winner must match home or away team.');
  }

  const winnerIsHome = homeMatches;
  const homeBatsFirst =
    (winnerIsHome && tossDecision === 'bat') || (!winnerIsHome && tossDecision === 'bowl');

  return homeBatsFirst
    ? { battingTeam: home.name, bowlingTeam: away.name }
    : { battingTeam: away.name, bowlingTeam: home.name };
};

export const createMatch = async (payload = {}, createdById = null) => {
  const matchId = typeof payload.matchId === 'string' ? payload.matchId.trim() : '';
  const title = typeof payload.title === 'string' ? payload.title.trim() : '';
  const format = typeof payload.format === 'string' ? payload.format.trim().toUpperCase() : 'T20';
  const oversLimit = payload.oversLimit === undefined ? 20 : Number(payload.oversLimit);
  const venue = typeof payload.venue === 'string' ? payload.venue.trim() : '';

  if (!matchId) {
    throw createHttpError(400, 'ValidationError', 'matchId is required.');
  }
  if (!title) {
    throw createHttpError(400, 'ValidationError', 'title is required.');
  }
  if (!MATCH_FORMATS.includes(format)) {
    throw createHttpError(400, 'ValidationError', `format must be one of: ${MATCH_FORMATS.join(', ')}.`);
  }
  if (!Number.isInteger(oversLimit) || oversLimit < 1 || oversLimit > 90) {
    throw createHttpError(400, 'ValidationError', 'oversLimit must be an integer between 1 and 90.');
  }

  const home = normalizeTeamInput(payload.teams?.home, 'home');
  const away = normalizeTeamInput(payload.teams?.away, 'away');

  const tossWinner =
    typeof payload.toss?.winner === 'string' && payload.toss.winner.trim()
      ? payload.toss.winner.trim()
      : null;
  const tossDecision =
    typeof payload.toss?.decision === 'string' && payload.toss.decision.trim()
      ? payload.toss.decision.trim().toLowerCase()
      : null;

  if (tossDecision && !TOSS_DECISIONS.includes(tossDecision)) {
    throw createHttpError(400, 'ValidationError', 'toss.decision must be bat or bowl.');
  }

  const existing = await Match.findOne({ matchId });
  if (existing) {
    throw createHttpError(409, 'ConflictError', `Match with matchId '${matchId}' already exists.`);
  }

  const { battingTeam, bowlingTeam } = resolveFirstInningsOrder(home, away, tossWinner, tossDecision);

  const match = await Match.create({
    matchId,
    title,
    format,
    oversLimit,
    venue,
    status: payload.status || 'scheduled',
    teams: { home, away },
    toss: { winner: tossWinner, decision: tossDecision },
    currentInningsNumber: 1,
    lastSeq: 0,
    createdBy: createdById,
  });

  const firstInnings = await Innings.create({
    matchId: match.matchId,
    inningsNumber: 1,
    battingTeam,
    bowlingTeam,
    status: 'in_progress',
    target: null,
  });

  return {
    match: match.toJSON(),
    innings: [formatInningsSummary(firstInnings, match.oversLimit)],
  };
};

const evaluateInningsAndMatchState = (match, innings) => {
  const maxLegalBalls = match.oversLimit * 6;
  const allOut = innings.wickets >= 10;
  const oversCompleted = innings.legalBalls >= maxLegalBalls;
  const targetChased =
    innings.inningsNumber === 2 &&
    innings.target !== null &&
    innings.runs >= innings.target;

  if (!allOut && !oversCompleted && !targetChased) {
    return { inningsEnded: false, matchCompleted: false, result: null };
  }

  if (innings.inningsNumber === 1) {
    return { inningsEnded: true, matchCompleted: false, result: null };
  }

  // Second innings ended: compute match result.
  let result;
  if (targetChased) {
    const wicketsRemaining = 10 - innings.wickets;
    result = `${innings.battingTeam} won by ${wicketsRemaining} wicket${wicketsRemaining === 1 ? '' : 's'}`;
  } else if (innings.target !== null && innings.runs === innings.target - 1) {
    result = 'Match tied';
  } else if (innings.target !== null) {
    const runsMargin = innings.target - 1 - innings.runs;
    result = `${innings.bowlingTeam} won by ${runsMargin} run${runsMargin === 1 ? '' : 's'}`;
  } else {
    result = 'Match completed';
  }

  return { inningsEnded: true, matchCompleted: true, result };
};

const ensureActiveInnings = async (match) => {
  if (match.status === 'completed') {
    throw createHttpError(409, 'ConflictError', 'Cannot record deliveries for a completed match.');
  }

  let innings = await Innings.findOne({
    matchId: match.matchId,
    inningsNumber: match.currentInningsNumber,
  });

  if (match.status === 'innings_break' && match.currentInningsNumber === 1) {
    const firstInnings = innings;
    if (!firstInnings) {
      throw createHttpError(500, 'InternalServerError', 'First innings record is missing.');
    }

    innings = await Innings.findOneAndUpdate(
      { matchId: match.matchId, inningsNumber: 2 },
      {
        $setOnInsert: {
          matchId: match.matchId,
          inningsNumber: 2,
          battingTeam: firstInnings.bowlingTeam,
          bowlingTeam: firstInnings.battingTeam,
          status: 'in_progress',
          target: firstInnings.runs + 1,
        },
      },
      { upsert: true, new: true }
    );

    match.currentInningsNumber = 2;
    match.status = 'live';
    await match.save();
  }

  if (!innings) {
    throw createHttpError(404, 'NotFoundError', 'Active innings not found.');
  }

  if (innings.status === 'completed') {
    throw createHttpError(409, 'ConflictError', 'Current innings is already completed.');
  }

  return innings;
};

/**
 * Records a delivery for a match with an atomically incremented monotonic sequence number.
 */
export const recordDelivery = async (matchId, rawDelivery) => {
  const match = await Match.findOne({ matchId });
  if (!match) {
    throw createHttpError(404, 'NotFoundError', `Match '${matchId}' not found.`);
  }

  const normalized = normalizeDeliveryInput(rawDelivery);
  const innings = await ensureActiveInnings(match);

  const { over, ballInOver, displayOver } = computeOverAndBall(innings.legalBalls);

  // Atomic increment guarantees strictly monotonic, gap-free sequence numbers per match.
  const updatedMatch = await Match.findOneAndUpdate(
    { matchId },
    { $inc: { lastSeq: 1 }, $set: { status: 'live' } },
    { new: true }
  );
  const seq = updatedMatch.lastSeq;

  const ball = await Ball.create({
    matchId,
    inningsNumber: innings.inningsNumber,
    seq,
    over,
    ballInOver,
    displayOver,
    ...normalized,
    timestamp: new Date(),
  });

  // Recompute innings aggregate directly from persisted balls for guaranteed accuracy.
  const inningsBalls = await Ball.find({
    matchId,
    inningsNumber: innings.inningsNumber,
  })
    .sort({ seq: 1 })
    .lean();

  const score = calculateInningsScore(inningsBalls);
  innings.runs = score.runs;
  innings.wickets = score.wickets;
  innings.legalBalls = score.legalBalls;
  innings.extras = score.extras;
  innings.fours = score.fours;
  innings.sixes = score.sixes;
  innings.dots = score.dots;

  const outcome = evaluateInningsAndMatchState(updatedMatch, innings);

  if (outcome.inningsEnded) {
    innings.status = 'completed';
  }
  await innings.save();

  if (outcome.matchCompleted) {
    updatedMatch.status = 'completed';
    updatedMatch.result = outcome.result;
    await updatedMatch.save();
  } else if (outcome.inningsEnded && innings.inningsNumber === 1) {
    updatedMatch.status = 'innings_break';
    await updatedMatch.save();
  }

  const result = {
    ball: ball.toJSON(),
    innings: formatInningsSummary(innings, updatedMatch.oversLimit),
    match: updatedMatch.toJSON(),
  };

  matchEvents.emit('ball', {
    matchId,
    cycle: result.match.cycle || 1,
    ...result,
  });

  return result;
};

export const listMatches = async () => {
  const matches = await Match.find().sort({ createdAt: -1 }).lean();
  const matchIds = matches.map((m) => m.matchId);
  const inningsDocs = await Innings.find({ matchId: { $in: matchIds } })
    .sort({ inningsNumber: 1 })
    .lean();

  const inningsByMatch = new Map();
  for (const inn of inningsDocs) {
    if (!inningsByMatch.has(inn.matchId)) {
      inningsByMatch.set(inn.matchId, []);
    }
    inningsByMatch.get(inn.matchId).push(inn);
  }

  return matches.map((m) => ({
    ...m,
    id: m._id.toString(),
    _id: undefined,
    __v: undefined,
    innings: (inningsByMatch.get(m.matchId) || []).map((inn) =>
      formatInningsSummary(inn, m.oversLimit)
    ),
  }));
};

export const getMatchScoreboard = async (matchId) => {
  const match = await Match.findOne({ matchId });
  if (!match) {
    throw createHttpError(404, 'NotFoundError', `Match '${matchId}' not found.`);
  }

  const inningsDocs = await Innings.find({ matchId }).sort({ inningsNumber: 1 });
  const recentBalls = await Ball.find({ matchId }).sort({ seq: -1 }).limit(12).lean();

  return {
    match: match.toJSON(),
    innings: inningsDocs.map((inn) => formatInningsSummary(inn, match.oversLimit)),
    recentBalls: recentBalls
      .reverse()
      .map(({ _id, __v, ...rest }) => ({ id: _id.toString(), ...rest })),
  };
};

export const getMatchBalls = async (matchId, { afterSeq = 0, inningsNumber = null, limit = 100 } = {}) => {
  const match = await Match.findOne({ matchId }).select('matchId lastSeq').lean();
  if (!match) {
    throw createHttpError(404, 'NotFoundError', `Match '${matchId}' not found.`);
  }

  const safeAfterSeq = Number.isInteger(afterSeq) && afterSeq >= 0 ? afterSeq : 0;
  const safeLimit = Math.min(Math.max(Number.isInteger(limit) ? limit : 100, 1), 500);

  const filter = { matchId, seq: { $gt: safeAfterSeq } };
  if (inningsNumber === 1 || inningsNumber === 2) {
    filter.inningsNumber = inningsNumber;
  }

  const balls = await Ball.find(filter).sort({ seq: 1 }).limit(safeLimit).lean();

  return {
    matchId,
    lastSeq: match.lastSeq,
    afterSeq: safeAfterSeq,
    count: balls.length,
    balls: balls.map(({ _id, __v, ...rest }) => ({ id: _id.toString(), ...rest })),
  };
};
