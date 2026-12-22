import { Ball } from '../models/ball.model.js';
import { Innings } from '../models/innings.model.js';
import { Match } from '../models/match.model.js';
import { callExternalLlm, resolveAiProvider } from './aiProvider.service.js';
import { formatInningsSummary, formatOvers } from './scoring.service.js';

const createHttpError = (statusCode, name, message) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.name = name;
  return err;
};

// Questions explicitly outside stored match data must be refused without inventing stats.
const UNSUPPORTED_PATTERNS = [
  /\b(who will win|will .* win|predict|prediction|chance of winning|probability|odds|betting|next ball|next over)\b/i,
  /\b(weather|rain|temperature|humidity|forecast|pitch report)\b/i,
  /\b(career|all[- ]time|world cup|ipl history|test record|odi average|t20i average|ranking|last match|head to head|last year|previous season)\b/i,
  /\b(wife|girlfriend|married|salary|net worth|age|birthday|height|born|personal life|instagram|twitter)\b/i,
  /\b(capital of|president|prime minister|recipe|code|python|javascript|bitcoin|crypto|movie|song)\b/i,
];

const aggregatePlayerStats = (balls = []) => {
  const batters = new Map();
  const bowlers = new Map();

  for (const ball of balls) {
    // Batting stats
    if (!batters.has(ball.batter)) {
      batters.set(ball.batter, {
        name: ball.batter,
        runs: 0,
        ballsFaced: 0,
        fours: 0,
        sixes: 0,
        out: false,
      });
    }
    const bat = batters.get(ball.batter);
    bat.runs += ball.runsBat;
    if (ball.extraType !== 'wide' && ball.extraType !== 'penalty') {
      bat.ballsFaced += 1;
    }
    if (ball.runsBat === 4) bat.fours += 1;
    if (ball.runsBat === 6) bat.sixes += 1;

    if (ball.isWicket && ball.playerOut) {
      if (!batters.has(ball.playerOut)) {
        batters.set(ball.playerOut, {
          name: ball.playerOut,
          runs: 0,
          ballsFaced: 0,
          fours: 0,
          sixes: 0,
          out: true,
        });
      } else {
        batters.get(ball.playerOut).out = true;
      }
    }

    // Bowling stats
    if (!bowlers.has(ball.bowler)) {
      bowlers.set(ball.bowler, {
        name: ball.bowler,
        runsConceded: 0,
        wickets: 0,
        legalBalls: 0,
      });
    }
    const bowl = bowlers.get(ball.bowler);
    if (ball.extraType !== 'bye' && ball.extraType !== 'leg_bye' && ball.extraType !== 'penalty') {
      bowl.runsConceded += ball.totalRuns;
    }
    if (ball.isLegal) {
      bowl.legalBalls += 1;
    }
    if (ball.isWicket && ball.wicketType !== 'run_out') {
      bowl.wickets += 1;
    }
  }

  const batterList = [...batters.values()]
    .map((b) => ({
      ...b,
      strikeRate: b.ballsFaced > 0 ? Number(((b.runs * 100) / b.ballsFaced).toFixed(2)) : 0,
    }))
    .sort((a, b) => b.runs - a.runs || a.ballsFaced - b.ballsFaced);

  const bowlerList = [...bowlers.values()]
    .map((bw) => ({
      ...bw,
      overs: formatOvers(bw.legalBalls),
      economy:
        bw.legalBalls > 0 ? Number(((bw.runsConceded * 6) / bw.legalBalls).toFixed(2)) : 0,
    }))
    .sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded);

  return { batters: batterList, bowlers: bowlerList };
};

export const buildMatchContext = async (matchId) => {
  const match = await Match.findOne({ matchId }).lean();
  if (!match) {
    throw createHttpError(404, 'NotFoundError', `Match '${matchId}' not found.`);
  }

  const [inningsDocs, balls] = await Promise.all([
    Innings.find({ matchId }).sort({ inningsNumber: 1 }).lean(),
    Ball.find({ matchId }).sort({ seq: 1 }).lean(),
  ]);

  const innings = inningsDocs.map((inn) => formatInningsSummary(inn, match.oversLimit));
  const currentInnings =
    innings.find((inn) => inn.inningsNumber === match.currentInningsNumber) ||
    innings[innings.length - 1] ||
    null;

  const { batters, bowlers } = aggregatePlayerStats(balls);
  const lastBall = balls.length > 0 ? balls[balls.length - 1] : null;

  const totalFours = innings.reduce((sum, i) => sum + (i.fours || 0), 0);
  const totalSixes = innings.reduce((sum, i) => sum + (i.sixes || 0), 0);
  const totalExtras = innings.reduce((sum, i) => sum + (i.extras?.total || 0), 0);

  const knownPlayers = new Set([
    ...(match.teams?.home?.players || []),
    ...(match.teams?.away?.players || []),
    ...batters.map((b) => b.name),
    ...bowlers.map((b) => b.name),
  ]);

  return {
    match: {
      matchId: match.matchId,
      title: match.title,
      status: match.status,
      format: match.format,
      oversLimit: match.oversLimit,
      venue: match.venue,
      toss: match.toss,
      result: match.result,
      homeTeam: match.teams?.home?.name,
      awayTeam: match.teams?.away?.name,
      lastSeq: match.lastSeq,
    },
    innings,
    currentInnings,
    totals: {
      deliveriesRecorded: balls.length,
      fours: totalFours,
      sixes: totalSixes,
      extras: totalExtras,
    },
    batters,
    bowlers,
    lastBall: lastBall
      ? {
          seq: lastBall.seq,
          displayOver: lastBall.displayOver,
          batter: lastBall.batter,
          bowler: lastBall.bowler,
          totalRuns: lastBall.totalRuns,
          runsBat: lastBall.runsBat,
          extraType: lastBall.extraType,
          isWicket: lastBall.isWicket,
          wicketType: lastBall.wicketType,
          eventType: lastBall.eventType,
        }
      : null,
    knownPlayers: [...knownPlayers],
  };
};

const findMentionedKnownPlayer = (question, context) => {
  const q = question.toLowerCase();
  for (const name of context.knownPlayers) {
    const lower = name.toLowerCase();
    const parts = lower.split(/\s+/);
    if (q.includes(lower) || parts.some((p) => p.length >= 4 && new RegExp(`\\b${p}\\b`, 'i').test(q))) {
      return name;
    }
  }
  return null;
};

const isUnsupportedQuestion = (question, context) => {
  for (const pattern of UNSUPPORTED_PATTERNS) {
    if (pattern.test(question)) {
      return {
        refused: true,
        reason:
          'I can only answer questions grounded in the stored data for this match and cannot predict outcomes, provide career/external stats, or answer off-topic questions.',
      };
    }
  }

  // Catch explicit queries about well-known external players not in this match.
  const externalPlayerCheck = question.match(
    /(?:how many (?:runs|wickets)|stats for|score of|did) ([A-Z][a-z]+(?: [A-Z][a-z]+)?)/
  );
  if (externalPlayerCheck) {
    const candidate = externalPlayerCheck[1];
    const isTeam =
      candidate.toLowerCase() === (context.match.homeTeam || '').toLowerCase() ||
      candidate.toLowerCase() === (context.match.awayTeam || '').toLowerCase();
    const mentionedKnown = findMentionedKnownPlayer(candidate, context);
    if (!isTeam && !mentionedKnown) {
      return {
        refused: true,
        reason: `No stored data exists for '${candidate}' in this match.`,
      };
    }
  }

  return { refused: false, reason: null };
};

const answerFromStoredData = (question, context) => {
  const q = question.toLowerCase();
  const ci = context.currentInnings;
  const citations = ci ? [`innings:${ci.inningsNumber}`, `lastSeq:${context.match.lastSeq}`] : [];

  // Specific player lookup
  const player = findMentionedKnownPlayer(question, context);
  if (player) {
    const bat = context.batters.find((b) => b.name === player);
    const bowl = context.bowlers.find((b) => b.name === player);

    if (!bat && !bowl) {
      return {
        refused: true,
        answer: `${player} is listed in the squad, but has no recorded batting or bowling deliveries in this match yet.`,
        citations,
      };
    }

    const parts = [];
    if (bat) {
      parts.push(
        `batting: ${bat.runs} run${bat.runs === 1 ? '' : 's'} off ${bat.ballsFaced} ball${bat.ballsFaced === 1 ? '' : 's'} (${bat.fours} fours, ${bat.sixes} sixes, SR ${bat.strikeRate}${bat.out ? ', out' : ', not out'})`
      );
    }
    if (bowl) {
      parts.push(
        `bowling: ${bowl.wickets}/${bowl.runsConceded} in ${bowl.overs} overs (economy ${bowl.economy})`
      );
    }
    return {
      refused: false,
      answer: `${player} in this match — ${parts.join('; ')}.`,
      citations,
    };
  }

  if (/\b(result|who won|winner)\b/.test(q)) {
    if (context.match.result) {
      return { refused: false, answer: `Match result: ${context.match.result}.`, citations };
    }
    return {
      refused: true,
      answer: `The match has not finished yet (status: ${context.match.status}). I cannot predict the winner.`,
      citations,
    };
  }

  if (/\b(venue|stadium|where)\b/.test(q)) {
    if (!context.match.venue) {
      return { refused: true, answer: 'No venue is recorded for this match.', citations };
    }
    return {
      refused: false,
      answer: `This match is being played at ${context.match.venue}.`,
      citations: ['match:venue'],
    };
  }

  if (/\b(toss)\b/.test(q)) {
    if (!context.match.toss?.winner) {
      return { refused: true, answer: 'No toss result is recorded for this match.', citations };
    }
    return {
      refused: false,
      answer: `${context.match.toss.winner} won the toss and elected to ${context.match.toss.decision}.`,
      citations: ['match:toss'],
    };
  }

  if (/\b(extra|extras|wide|wides|no[- ]ball|byes|leg[- ]bye)\b/.test(q) && ci) {
    const ex = ci.extras;
    return {
      refused: false,
      answer: `${ci.battingTeam} have ${ex.total} extras in innings ${ci.inningsNumber} (${ex.wides} wides, ${ex.noBalls} no-balls, ${ex.byes} byes, ${ex.legByes} leg-byes, ${ex.penalties} penalties).`,
      citations,
    };
  }

  if (/\b(four|fours|six|sixes|boundar)/i.test(q) && ci) {
    return {
      refused: false,
      answer: `In innings ${ci.inningsNumber}, ${ci.battingTeam} have hit ${ci.fours} four${ci.fours === 1 ? '' : 's'} and ${ci.sixes} six${ci.sixes === 1 ? '' : 'es'}. Across the match so far: ${context.totals.fours} fours and ${context.totals.sixes} sixes.`,
      citations,
    };
  }

  if (/\b(top batter|top scorer|highest scorer|most runs|leading run)\b/.test(q)) {
    const top = context.batters[0];
    if (!top) {
      return { refused: true, answer: 'No deliveries have been bowled yet, so there is no top scorer.', citations };
    }
    return {
      refused: false,
      answer: `Top scorer so far is ${top.name} with ${top.runs} runs off ${top.ballsFaced} balls (${top.fours} fours, ${top.sixes} sixes, SR ${top.strikeRate}).`,
      citations,
    };
  }

  if (/\b(top bowler|most wickets|leading wicket|best bowler)\b/.test(q)) {
    const top = context.bowlers[0];
    if (!top) {
      return { refused: true, answer: 'No deliveries have been bowled yet, so there is no top bowler.', citations };
    }
    return {
      refused: false,
      answer: `Leading bowler so far is ${top.name} with ${top.wickets}/${top.runsConceded} in ${top.overs} overs (economy ${top.economy}).`,
      citations,
    };
  }

  if (/\b(last ball|latest ball|previous ball|what just happened)\b/.test(q)) {
    const lb = context.lastBall;
    if (!lb) {
      return { refused: true, answer: 'No deliveries have been recorded in this match yet.', citations };
    }
    const detail = lb.isWicket
      ? `wicket (${lb.wicketType.replace('_', ' ')})`
      : lb.extraType !== 'none'
        ? `${lb.extraType.replace('_', ' ')} (${lb.totalRuns} total runs)`
        : `${lb.runsBat} run${lb.runsBat === 1 ? '' : 's'}`;
    return {
      refused: false,
      answer: `Last ball (seq ${lb.seq}, ${lb.displayOver}): ${lb.bowler} to ${lb.batter} — ${detail}.`,
      citations: [`ball:seq:${lb.seq}`],
    };
  }

  if (/\b(target|need|required|chase|rrr)\b/.test(q) && ci) {
    if (ci.target === null || ci.target === undefined) {
      return {
        refused: true,
        answer: 'No chase target is set yet because the match is still in the first innings.',
        citations,
      };
    }
    return {
      refused: false,
      answer: `${ci.battingTeam} need ${ci.runsNeeded} more run${ci.runsNeeded === 1 ? '' : 's'} from ${ci.ballsRemaining} ball${ci.ballsRemaining === 1 ? '' : 's'} to chase ${ci.target}${ci.requiredRunRate !== null ? ` (required run rate ${ci.requiredRunRate})` : ''}.`,
      citations,
    };
  }

  if (/\b(score|scorecard|status|summary|overs|wicket|wickets|run rate|runs)\b/.test(q) && ci) {
    const summaryParts = context.innings.map(
      (i) => `${i.battingTeam} ${i.runs}/${i.wickets} in ${i.overs} overs (RR ${i.runRate})`
    );
    const tail = context.match.result
      ? ` Result: ${context.match.result}.`
      : ci.target
        ? ` Target: ${ci.target} (${ci.runsNeeded} needed from ${ci.ballsRemaining} balls).`
        : '';
    return {
      refused: false,
      answer: `${context.match.title} (${context.match.status}): ${summaryParts.join(' | ')}.${tail}`,
      citations,
    };
  }

  return {
    refused: true,
    answer:
      'I could not answer that from the stored match data. Try asking about the score, overs, run rate, wickets, extras, boundaries, target, top batter, top bowler, last ball, venue, or toss.',
    citations,
  };
};

export const answerMatchQuestion = async (matchId, rawQuestion) => {
  const question = typeof rawQuestion === 'string' ? rawQuestion.trim() : '';
  if (!question || question.length < 3) {
    throw createHttpError(400, 'ValidationError', 'Question must be at least 3 characters long.');
  }
  if (question.length > 300) {
    throw createHttpError(400, 'ValidationError', 'Question cannot exceed 300 characters.');
  }

  const context = await buildMatchContext(matchId);
  const refusalCheck = isUnsupportedQuestion(question, context);

  if (refusalCheck.refused) {
    return {
      matchId,
      question,
      grounded: true,
      refused: true,
      answer: refusalCheck.reason,
      provider: 'local-guardrail',
      citations: [],
    };
  }

  const localResult = answerFromStoredData(question, context);
  if (localResult.refused) {
    return {
      matchId,
      question,
      grounded: true,
      refused: true,
      answer: localResult.answer,
      provider: 'local',
      citations: localResult.citations,
    };
  }

  const provider = resolveAiProvider();
  if (provider === 'local') {
    return {
      matchId,
      question,
      grounded: true,
      refused: false,
      answer: localResult.answer,
      provider: 'local',
      citations: localResult.citations,
    };
  }

  const llmAnswer = await callExternalLlm({
    systemPrompt:
      'You are Krikbuzz Live Match Assistant. Answer ONLY using the provided MATCH_DATA JSON. NEVER invent statistics, players, or facts. If the question cannot be answered strictly from MATCH_DATA, reply starting with "REFUSED:". Keep the answer to 1-2 sentences.',
    userPrompt: `MATCH_DATA:\n${JSON.stringify({
      match: context.match,
      innings: context.innings,
      totals: context.totals,
      batters: context.batters.slice(0, 8),
      bowlers: context.bowlers.slice(0, 8),
      lastBall: context.lastBall,
    })}\n\nQUESTION: ${question}`,
    maxTokens: 120,
    temperature: 0,
  });

  if (llmAnswer && !llmAnswer.toUpperCase().startsWith('REFUSED:')) {
    return {
      matchId,
      question,
      grounded: true,
      refused: false,
      answer: llmAnswer,
      provider,
      citations: localResult.citations,
    };
  }

  return {
    matchId,
    question,
    grounded: true,
    refused: false,
    answer: localResult.answer,
    provider: 'local',
    citations: localResult.citations,
  };
};
