import { EventEmitter } from 'node:events';
import { env } from '../config/env.js';
import { Ball } from '../models/ball.model.js';
import { Innings } from '../models/innings.model.js';
import { Match } from '../models/match.model.js';
import { createMatch, recordDelivery } from './match.service.js';
import { matchEvents } from './matchEvents.js';
import { formatInningsSummary } from './scoring.service.js';

export const DEMO_MATCH_ID = 'demo';

export const DEMO_TEAMS = Object.freeze({
  home: {
    name: 'India',
    shortName: 'IND',
    players: [
      'Rohit Sharma',
      'Yashasvi Jaiswal',
      'Virat Kohli',
      'Suryakumar Yadav',
      'Hardik Pandya',
      'Rishabh Pant',
      'Ravindra Jadeja',
      'Axar Patel',
      'Kuldeep Yadav',
      'Jasprit Bumrah',
      'Arshdeep Singh',
    ],
  },
  away: {
    name: 'Australia',
    shortName: 'AUS',
    players: [
      'Travis Head',
      'Mitchell Marsh',
      'David Warner',
      'Glenn Maxwell',
      'Marcus Stoinis',
      'Tim David',
      'Matthew Wade',
      'Pat Cummins',
      'Mitchell Starc',
      'Adam Zampa',
      'Josh Hazlewood',
    ],
  },
});

// Weighted realistic T20 outcome table.
const OUTCOME_WEIGHTS = [
  { key: 'dot', weight: 27 },
  { key: 'one', weight: 30 },
  { key: 'two', weight: 10 },
  { key: 'three', weight: 2 },
  { key: 'four', weight: 13 },
  { key: 'six', weight: 6 },
  { key: 'wicket', weight: 5 },
  { key: 'wide', weight: 4 },
  { key: 'no_ball', weight: 2 },
  { key: 'leg_bye', weight: 1 },
];

const DISMISSAL_TYPES = ['caught', 'bowled', 'lbw', 'caught', 'run_out', 'stumped'];

export const simulatorEvents = new EventEmitter();

const pickWeightedOutcome = (rng = Math.random) => {
  const totalWeight = OUTCOME_WEIGHTS.reduce((sum, item) => sum + item.weight, 0);
  let target = rng() * totalWeight;
  for (const item of OUTCOME_WEIGHTS) {
    target -= item.weight;
    if (target <= 0) return item.key;
  }
  return 'dot';
};

const getTeamPlayers = (match, teamName) => {
  if (match.teams.home.name === teamName) return match.teams.home.players;
  if (match.teams.away.name === teamName) return match.teams.away.players;
  return ['Batter 1', 'Batter 2'];
};

const resolveCreasePlayers = (match, innings) => {
  const battingSquad = getTeamPlayers(match, innings.battingTeam);
  const bowlingSquad = getTeamPlayers(match, innings.bowlingTeam);
  const wickets = Math.min(innings.wickets || 0, Math.max(0, battingSquad.length - 2));
  const overIndex = Math.floor((innings.legalBalls || 0) / 6);

  // Rotate bowlers from the tail end of the bowling lineup each over.
  const bowlerPool = bowlingSquad.slice(-5).reverse();
  const bowler = bowlerPool[overIndex % bowlerPool.length] || bowlingSquad[bowlingSquad.length - 1];

  const batterA = battingSquad[wickets] || 'Batter 1';
  const batterB = battingSquad[wickets + 1] || 'Batter 2';
  const swapOnBall = (innings.legalBalls || 0) % 2 === 1;

  return {
    batter: swapOnBall ? batterB : batterA,
    nonStriker: swapOnBall ? batterA : batterB,
    bowler,
  };
};

export const generateSimulatedDelivery = (match, innings, rng = Math.random) => {
  const { batter, nonStriker, bowler } = resolveCreasePlayers(match, innings);
  const outcome = pickWeightedOutcome(rng);

  const base = { batter, nonStriker, bowler };

  switch (outcome) {
    case 'dot':
      return { ...base, runsBat: 0, extraType: 'none', extraRuns: 0, isWicket: false };
    case 'one':
      return { ...base, runsBat: 1, extraType: 'none', extraRuns: 0, isWicket: false };
    case 'two':
      return { ...base, runsBat: 2, extraType: 'none', extraRuns: 0, isWicket: false };
    case 'three':
      return { ...base, runsBat: 3, extraType: 'none', extraRuns: 0, isWicket: false };
    case 'four':
      return { ...base, runsBat: 4, extraType: 'none', extraRuns: 0, isWicket: false };
    case 'six':
      return { ...base, runsBat: 6, extraType: 'none', extraRuns: 0, isWicket: false };
    case 'wide':
      return { ...base, runsBat: 0, extraType: 'wide', extraRuns: 1, isWicket: false };
    case 'no_ball':
      return {
        ...base,
        runsBat: rng() < 0.35 ? 4 : rng() < 0.6 ? 1 : 0,
        extraType: 'no_ball',
        extraRuns: 1,
        isWicket: false,
      };
    case 'leg_bye':
      return { ...base, runsBat: 0, extraType: 'leg_bye', extraRuns: 1, isWicket: false };
    case 'wicket': {
      const wicketType = DISMISSAL_TYPES[Math.floor(rng() * DISMISSAL_TYPES.length)];
      return {
        ...base,
        runsBat: 0,
        extraType: 'none',
        extraRuns: 0,
        isWicket: true,
        wicketType,
        playerOut: batter,
      };
    }
    default:
      return { ...base, runsBat: 0, extraType: 'none', extraRuns: 0, isWicket: false };
  }
};

export const ensureDemoMatch = async (oversLimit = env.demoOversLimit) => {
  const existing = await Match.findOne({ matchId: DEMO_MATCH_ID });
  if (existing) return existing;

  const { match } = await createMatch({
    matchId: DEMO_MATCH_ID,
    title: 'India vs Australia – Always Live Demo',
    format: 'T20',
    oversLimit,
    venue: 'Wankhede Stadium, Mumbai',
    status: 'live',
    teams: DEMO_TEAMS,
    toss: { winner: 'IND', decision: 'bat' },
  });

  return Match.findOne({ matchId: match.matchId });
};

/**
 * Resets the demo match into a fresh cycle while preserving Match.lastSeq
 * so WebSocket sequence-based replay stays strictly monotonic across loops.
 */
export const resetDemoMatchCycle = async (match) => {
  await Promise.all([
    Ball.deleteMany({ matchId: DEMO_MATCH_ID }),
    Innings.deleteMany({ matchId: DEMO_MATCH_ID }),
  ]);

  const homeBatsFirst = (match.cycle || 1) % 2 === 0;
  const battingTeam = homeBatsFirst ? match.teams.home.name : match.teams.away.name;
  const bowlingTeam = homeBatsFirst ? match.teams.away.name : match.teams.home.name;

  const updatedMatch = await Match.findOneAndUpdate(
    { matchId: DEMO_MATCH_ID },
    {
      $inc: { cycle: 1 },
      $set: {
        status: 'live',
        currentInningsNumber: 1,
        result: null,
        toss: {
          winner: homeBatsFirst ? match.teams.home.shortName : match.teams.away.shortName,
          decision: 'bat',
        },
      },
    },
    { new: true }
  );

  const firstInnings = await Innings.create({
    matchId: DEMO_MATCH_ID,
    inningsNumber: 1,
    battingTeam,
    bowlingTeam,
    status: 'in_progress',
    target: null,
  });

  const payload = {
    matchId: DEMO_MATCH_ID,
    cycle: updatedMatch.cycle,
    match: updatedMatch.toJSON(),
    innings: formatInningsSummary(firstInnings, updatedMatch.oversLimit),
  };

  simulatorEvents.emit('cycle_reset', payload);
  matchEvents.emit('cycle_reset', payload);
  return payload;
};

class DemoMatchSimulator {
  constructor() {
    this.timer = null;
    this.running = false;
    this.isTicking = false;
    this.intervalMs = env.simulatorIntervalMs;
    this.oversLimit = env.demoOversLimit;
    this.lastBallAt = null;
    this.totalGeneratedBalls = 0;
    this.lastError = null;
    this.currentCycle = 1;
    this.lastSeq = 0;
  }

  getStatus() {
    return {
      matchId: DEMO_MATCH_ID,
      running: this.running,
      intervalMs: this.intervalMs,
      oversLimit: this.oversLimit,
      cycle: this.currentCycle,
      lastSeq: this.lastSeq,
      totalGeneratedBalls: this.totalGeneratedBalls,
      lastBallAt: this.lastBallAt,
      lastError: this.lastError,
    };
  }

  async tick(rng = Math.random) {
    if (this.isTicking) return null;
    this.isTicking = true;

    try {
      let match = await ensureDemoMatch(this.oversLimit);
      let cycleReset = null;

      if (match.status === 'completed') {
        cycleReset = await resetDemoMatchCycle(match);
        match = await Match.findOne({ matchId: DEMO_MATCH_ID });
      }

      let innings = await Innings.findOne({
        matchId: DEMO_MATCH_ID,
        inningsNumber: match.currentInningsNumber,
      });

      // If 1st innings just ended, preview the 2nd innings batting/bowling teams for payload generation.
      if (match.status === 'innings_break' && match.currentInningsNumber === 1 && innings) {
        innings = {
          battingTeam: innings.bowlingTeam,
          bowlingTeam: innings.battingTeam,
          wickets: 0,
          legalBalls: 0,
        };
      }

      if (!innings) {
        cycleReset = await resetDemoMatchCycle(match);
        match = await Match.findOne({ matchId: DEMO_MATCH_ID });
        innings = await Innings.findOne({
          matchId: DEMO_MATCH_ID,
          inningsNumber: 1,
        });
      }

      const deliveryInput = generateSimulatedDelivery(match, innings, rng);
      const result = await recordDelivery(DEMO_MATCH_ID, deliveryInput);

      this.currentCycle = result.match.cycle || 1;
      this.lastSeq = result.match.lastSeq;
      this.totalGeneratedBalls += 1;
      this.lastBallAt = new Date().toISOString();
      this.lastError = null;

      simulatorEvents.emit('ball', {
        matchId: DEMO_MATCH_ID,
        cycle: this.currentCycle,
        ball: result.ball,
        innings: result.innings,
        match: result.match,
      });

      return { ...result, cycleReset };
    } catch (err) {
      this.lastError = err.message;
      console.error(`[simulator] Tick failed: ${err.message}`);
      throw err;
    } finally {
      this.isTicking = false;
    }
  }

  scheduleNextTick() {
    if (!this.running) return;
    this.timer = setTimeout(async () => {
      try {
        await this.tick();
      } catch {
        // Error already logged and stored in this.lastError; keep looping forever.
      } finally {
        this.scheduleNextTick();
      }
    }, this.intervalMs);

    if (typeof this.timer.unref === 'function') {
      this.timer.unref();
    }
  }

  async start({ intervalMs, oversLimit } = {}) {
    if (intervalMs !== undefined) {
      this.intervalMs = Math.min(Math.max(Number(intervalMs) || 2500, 100), 3000);
    }
    if (oversLimit !== undefined) {
      this.oversLimit = Math.min(Math.max(Number(oversLimit) || env.demoOversLimit, 1), 20);
    }

    const match = await ensureDemoMatch(this.oversLimit);
    this.currentCycle = match.cycle || 1;
    this.lastSeq = match.lastSeq || 0;

    if (this.running) return this.getStatus();

    this.running = true;
    console.log(
      `[simulator] Started always-live '${DEMO_MATCH_ID}' match simulator (every ${this.intervalMs}ms, ${this.oversLimit} overs/innings)`
    );

    this.scheduleNextTick();
    return this.getStatus();
  }

  stop() {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    return this.getStatus();
  }
}

export const demoSimulator = new DemoMatchSimulator();

/**
 * Generates and persists one simulated delivery for any match (admin endpoint).
 * For 'demo', delegates to demoSimulator.tick() so cycle resets stay synchronized.
 */
export const simulateMatchDelivery = async (matchId, rng = Math.random) => {
  if (matchId === DEMO_MATCH_ID) {
    return demoSimulator.tick(rng);
  }

  const match = await Match.findOne({ matchId });
  if (!match) {
    const err = new Error(`Match '${matchId}' not found.`);
    err.statusCode = 404;
    err.name = 'NotFoundError';
    throw err;
  }

  if (match.status === 'completed') {
    const err = new Error(`Match '${matchId}' is already completed.`);
    err.statusCode = 409;
    err.name = 'ConflictError';
    throw err;
  }

  let innings = await Innings.findOne({
    matchId,
    inningsNumber: match.currentInningsNumber,
  });

  if (match.status === 'innings_break' && match.currentInningsNumber === 1 && innings) {
    innings = {
      battingTeam: innings.bowlingTeam,
      bowlingTeam: innings.battingTeam,
      wickets: 0,
      legalBalls: 0,
    };
  }

  if (!innings) {
    const err = new Error(`Active innings not found for match '${matchId}'.`);
    err.statusCode = 404;
    err.name = 'NotFoundError';
    throw err;
  }

  const deliveryInput = generateSimulatedDelivery(match, innings, rng);
  return recordDelivery(matchId, deliveryInput);
};
