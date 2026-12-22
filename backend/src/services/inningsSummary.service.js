import { Ball } from '../models/ball.model.js';
import { Innings } from '../models/innings.model.js';
import { callExternalLlm, resolveAiProvider } from './aiProvider.service.js';
import { matchEvents } from './matchEvents.js';
import { formatOvers } from './scoring.service.js';

const buildLocalHighlights = (innings, balls) => {
  const batters = new Map();
  const bowlers = new Map();
  const overRuns = new Map();

  for (const ball of balls) {
    if (!batters.has(ball.batter)) {
      batters.set(ball.batter, { name: ball.batter, runs: 0, balls: 0, fours: 0, sixes: 0 });
    }
    const bat = batters.get(ball.batter);
    bat.runs += ball.runsBat;
    if (ball.extraType !== 'wide' && ball.extraType !== 'penalty') bat.balls += 1;
    if (ball.runsBat === 4) bat.fours += 1;
    if (ball.runsBat === 6) bat.sixes += 1;

    if (!bowlers.has(ball.bowler)) {
      bowlers.set(ball.bowler, { name: ball.bowler, wickets: 0, runs: 0, legalBalls: 0 });
    }
    const bowl = bowlers.get(ball.bowler);
    if (ball.extraType !== 'bye' && ball.extraType !== 'leg_bye' && ball.extraType !== 'penalty') {
      bowl.runs += ball.totalRuns;
    }
    if (ball.isLegal) bowl.legalBalls += 1;
    if (ball.isWicket && ball.wicketType !== 'run_out') bowl.wickets += 1;

    overRuns.set(ball.over, (overRuns.get(ball.over) || 0) + ball.totalRuns);
  }

  const topBatter = [...batters.values()].sort((a, b) => b.runs - a.runs)[0];
  const topBowler = [...bowlers.values()].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
  const biggestOver = [...overRuns.entries()].sort((a, b) => b[1] - a[1])[0];

  const highlights = [];

  if (topBatter) {
    highlights.push(
      `Top scorer: ${topBatter.name} made ${topBatter.runs} off ${topBatter.balls} balls (${topBatter.fours} fours, ${topBatter.sixes} sixes).`
    );
  } else {
    highlights.push(`${innings.battingTeam} posted ${innings.runs}/${innings.wickets} in ${formatOvers(innings.legalBalls)} overs.`);
  }

  if (topBowler && topBowler.wickets > 0) {
    highlights.push(
      `Standout bowler: ${topBowler.name} finished with ${topBowler.wickets}/${topBowler.runs} in ${formatOvers(topBowler.legalBalls)} overs.`
    );
  } else if (topBowler) {
    highlights.push(
      `Most economical spell: ${topBowler.name} conceded ${topBowler.runs} runs in ${formatOvers(topBowler.legalBalls)} overs.`
    );
  } else {
    highlights.push(`Total boundaries: ${innings.fours} fours and ${innings.sixes} sixes.`);
  }

  if (biggestOver) {
    highlights.push(
      `Biggest over: Over ${biggestOver[0] + 1} produced ${biggestOver[1]} runs (${innings.fours} fours, ${innings.sixes} sixes, ${innings.extras?.total || 0} extras in innings).`
    );
  } else {
    highlights.push(`Extras conceded: ${innings.extras?.total || 0} runs.`);
  }

  const headline = `${innings.battingTeam} finished on ${innings.runs}/${innings.wickets} (${formatOvers(innings.legalBalls)} ov, RR ${innings.runRate ?? 0}).`;

  return {
    headline,
    highlights: highlights.slice(0, 3),
    provider: 'local',
  };
};

export const generateInningsSummary = async ({ matchId, inningsNumber }) => {
  const innings = await Innings.findOne({ matchId, inningsNumber }).lean();
  if (!innings) return null;

  const balls = await Ball.find({ matchId, inningsNumber }).sort({ seq: 1 }).lean();
  const local = buildLocalHighlights(innings, balls);
  const provider = resolveAiProvider();

  let summaryData = local;

  if (provider !== 'local') {
    const aiRaw = await callExternalLlm({
      systemPrompt:
        'Summarize a completed cricket innings strictly from the provided JSON highlights. Respond ONLY with valid JSON: {"headline": string, "highlights": [string, string, string]}. Never invent numbers or players.',
      userPrompt: JSON.stringify({
        battingTeam: innings.battingTeam,
        runs: innings.runs,
        wickets: innings.wickets,
        overs: formatOvers(innings.legalBalls),
        draft: local,
      }),
      maxTokens: 160,
      temperature: 0.2,
    });

    if (aiRaw) {
      try {
        const parsed = JSON.parse(aiRaw.replace(/```json|```/g, '').trim());
        if (
          typeof parsed.headline === 'string' &&
          Array.isArray(parsed.highlights) &&
          parsed.highlights.length === 3
        ) {
          summaryData = {
            headline: parsed.headline.trim(),
            highlights: parsed.highlights.map((h) => String(h).trim()),
            provider,
          };
        }
      } catch {
        // Fallback to deterministic grounded highlights.
      }
    }
  }

  const now = new Date();
  await Innings.findOneAndUpdate(
    { matchId, inningsNumber },
    {
      $set: {
        summary: {
          headline: summaryData.headline,
          highlights: summaryData.highlights,
          provider: summaryData.provider,
          generatedAt: now,
        },
      },
    }
  );

  const eventPayload = {
    matchId,
    inningsNumber,
    battingTeam: innings.battingTeam,
    runs: innings.runs,
    wickets: innings.wickets,
    overs: formatOvers(innings.legalBalls),
    summary: {
      ...summaryData,
      generatedAt: now.toISOString(),
    },
  };

  matchEvents.emit('innings_summary', eventPayload);
  return eventPayload;
};

let activeSummaryHandler = null;

export const registerInningsSummaryHandlers = () => {
  if (activeSummaryHandler) return unregisterInningsSummaryHandlers;

  activeSummaryHandler = (event) => {
    const { matchId, innings } = event;
    if (!innings || innings.status !== 'completed') return;

    setImmediate(async () => {
      try {
        await generateInningsSummary({
          matchId,
          inningsNumber: innings.inningsNumber,
        });
      } catch (err) {
        console.error(`[summary] Failed to generate innings summary: ${err.message}`);
      }
    });
  };

  matchEvents.on('ball', activeSummaryHandler);
  return unregisterInningsSummaryHandlers;
};

export const unregisterInningsSummaryHandlers = () => {
  if (!activeSummaryHandler) return;
  matchEvents.off('ball', activeSummaryHandler);
  activeSummaryHandler = null;
};
