import { Ball } from '../models/ball.model.js';
import { callExternalLlm, resolveAiProvider } from './aiProvider.service.js';
import { matchEvents } from './matchEvents.js';

const pickVariant = (options, seed) => options[Math.abs(seed) % options.length];

/**
 * Generates crisp, factual, deterministic commentary strictly from delivery fields.
 */
export const buildLocalCommentary = (ball, innings) => {
  const prefix = `${ball.displayOver} ${ball.bowler} to ${ball.batter}:`;
  const scoreTag = innings
    ? ` (${innings.battingTeam} ${innings.runs}/${innings.wickets})`
    : '';
  const seed = (ball.seq || 1) + (ball.totalRuns || 0);

  if (ball.isWicket) {
    const dismissal = ball.wicketType.replace('_', ' ');
    return (
      pickVariant(
        [
          `${prefix} OUT! ${ball.playerOut || ball.batter} departs (${dismissal}). Big moment for ${ball.bowler}!`,
          `${prefix} WICKET! That's the end of ${ball.playerOut || ball.batter}, dismissed ${dismissal}.`,
          `${prefix} GONE! ${ball.bowler} breaks through — ${ball.playerOut || ball.batter} out ${dismissal}.`,
        ],
        seed
      ) + scoreTag
    );
  }

  if (ball.extraType === 'wide') {
    return `${prefix} Wide ball, ${ball.extraRuns} extra run${ball.extraRuns === 1 ? '' : 's'} added. Re-bowled.${scoreTag}`;
  }

  if (ball.extraType === 'no_ball') {
    const batNote = ball.runsBat > 0 ? ` and ${ball.runsBat} off the bat` : '';
    return `${prefix} No-ball! ${ball.extraRuns} extra${batNote} (${ball.totalRuns} total). Free delivery to come.${scoreTag}`;
  }

  if (ball.extraType === 'bye') {
    return `${prefix} ${ball.extraRuns} bye${ball.extraRuns === 1 ? '' : 's'} taken as the ball slips past the keeper.${scoreTag}`;
  }

  if (ball.extraType === 'leg_bye') {
    return `${prefix} Off the pads for ${ball.extraRuns} leg bye${ball.extraRuns === 1 ? '' : 's'}.${scoreTag}`;
  }

  if (ball.extraType === 'penalty') {
    return `${prefix} ${ball.extraRuns} penalty runs awarded.${scoreTag}`;
  }

  if (ball.runsBat === 6) {
    return (
      pickVariant(
        [
          `${prefix} SIX! Cleanly struck over the rope by ${ball.batter}!`,
          `${prefix} MAXIMUM! Launched high and far for six runs off ${ball.bowler}.`,
          `${prefix} Out of the park! ${ball.batter} picks up six effortless runs.`,
        ],
        seed
      ) + scoreTag
    );
  }

  if (ball.runsBat === 4) {
    return (
      pickVariant(
        [
          `${prefix} FOUR! Cracked through the gap to the boundary rope.`,
          `${prefix} Crisp timing from ${ball.batter} — races away for four runs.`,
          `${prefix} Punched cleanly away, no stopping that boundary. Four runs!`,
        ],
        seed
      ) + scoreTag
    );
  }

  if (ball.runsBat === 0) {
    return (
      pickVariant(
        [
          `${prefix} Dot ball. Tight line and length from ${ball.bowler}.`,
          `${prefix} Defended solidly back down the pitch, no run.`,
          `${prefix} Good disciplined bowling, ${ball.batter} keeps it out.`,
        ],
        seed
      ) + scoreTag
    );
  }

  return (
    pickVariant(
      [
        `${prefix} ${ball.runsBat} run${ball.runsBat === 1 ? '' : 's'} taken cleanly.`,
        `${prefix} Worked away into the gap for ${ball.runsBat} run${ball.runsBat === 1 ? '' : 's'}.`,
      ],
      seed
    ) + scoreTag
  );
};

export const generateBallCommentary = async (ball, innings) => {
  const provider = resolveAiProvider();
  if (provider === 'local') {
    return {
      text: buildLocalCommentary(ball, innings),
      provider: 'local',
    };
  }

  const factPacket = {
    over: ball.displayOver,
    batter: ball.batter,
    bowler: ball.bowler,
    runsBat: ball.runsBat,
    extraType: ball.extraType,
    extraRuns: ball.extraRuns,
    totalRuns: ball.totalRuns,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    playerOut: ball.playerOut,
    score: innings ? `${innings.battingTeam} ${innings.runs}/${innings.wickets} (${innings.overs})` : null,
  };

  const aiText = await callExternalLlm({
    systemPrompt:
      'You are a concise, energetic cricket commentator. Write ONE sentence of commentary using ONLY the JSON facts provided. Never invent shot angles, speeds, crowd sizes, or numbers not present in the facts.',
    userPrompt: JSON.stringify(factPacket),
    maxTokens: 70,
    temperature: 0.4,
    timeoutMs: 4000,
  });

  if (aiText) {
    return { text: aiText, provider };
  }

  return {
    text: buildLocalCommentary(ball, innings),
    provider: 'local',
  };
};

// Optional test/override hook to prove non-blocking async behavior.
let commentaryGenerator = generateBallCommentary;

export const setCommentaryGenerator = (fn) => {
  commentaryGenerator = typeof fn === 'function' ? fn : generateBallCommentary;
};

let activeBallHandler = null;

export const registerCommentaryHandlers = () => {
  if (activeBallHandler) return unregisterCommentaryHandlers;

  activeBallHandler = (event) => {
    const { matchId, ball, innings } = event;
    if (!ball?.id) return;

    // Schedule completely asynchronously so live ball broadcast is never blocked.
    setImmediate(async () => {
      try {
        const result = await commentaryGenerator(ball, innings);
        if (!result?.text) return;

        await Ball.findOneAndUpdate(
          { matchId, seq: ball.seq },
          { $set: { commentary: result.text } }
        );

        matchEvents.emit('commentary_update', {
          matchId,
          seq: ball.seq,
          ballId: ball.id,
          commentary: result.text,
          provider: result.provider || 'local',
          updatedAt: new Date().toISOString(),
        });
      } catch (err) {
        console.error(`[commentary] Async generation failed for seq ${ball.seq}: ${err.message}`);
      }
    });
  };

  matchEvents.on('ball', activeBallHandler);
  return unregisterCommentaryHandlers;
};

export const unregisterCommentaryHandlers = () => {
  if (!activeBallHandler) return;
  matchEvents.off('ball', activeBallHandler);
  activeBallHandler = null;
};
