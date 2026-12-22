import { callExternalLlm, resolveAiProvider } from './aiProvider.service.js';

// Deterministic rule patterns always run first so severe abuse/spam is blocked instantly and reliably.
const MODERATION_RULES = [
  {
    category: 'hate_speech',
    reason: 'Message contains hate speech or discriminatory abuse.',
    pattern: /\b(kill yourself|go die|kys|subhuman|racial slur|hate crime)\b/i,
  },
  {
    category: 'harassment',
    reason: 'Message contains abusive or threatening language.',
    pattern: /\b(idiot|moron|stupid bastard|loser|trash human|shut up bitch|fuck you|motherfucker|asshole|bastard|dickhead|slut|whore)\b/i,
  },
  {
    category: 'threat',
    reason: 'Message contains violent threats.',
    pattern: /\b(i will kill|i'll kill|bomb the stadium|shoot you|break your legs|attack you)\b/i,
  },
  {
    category: 'profanity',
    reason: 'Message contains inappropriate profanity.',
    pattern: /\b(fuck|fucking|shit|bullshit|bitch|cunt|prick|wanker)\b/i,
  },
  {
    category: 'spam',
    reason: 'Message looks like promotional spam or a scam.',
    pattern: /\b(free crypto|guaranteed win|click here now|telegram\.me\/|whatsapp me for tips|fixed match|buy followers|casino bonus)\b/i,
  },
  {
    category: 'spam_url',
    reason: 'Suspicious links are not allowed in fan chat.',
    pattern: /https?:\/\/(?:bit\.ly|tinyurl\.com|t\.me)\/\S+/i,
  },
];

const hasExcessiveRepetition = (text) => {
  // Block flood strings like "aaaaaaaaaaaaaaa" or "!!!!!!!!!!!!"
  return /(.)\1{9,}/.test(text);
};

export const runLocalModeration = (rawText) => {
  const text = String(rawText || '').trim();
  const categories = [];
  const reasons = [];

  for (const rule of MODERATION_RULES) {
    if (rule.pattern.test(text)) {
      categories.push(rule.category);
      reasons.push(rule.reason);
    }
  }

  if (hasExcessiveRepetition(text)) {
    categories.push('spam');
    reasons.push('Message contains excessive repeated characters.');
  }

  if (categories.length > 0) {
    return {
      allowed: false,
      provider: 'local',
      categories: [...new Set(categories)],
      reason: reasons[0],
    };
  }

  return {
    allowed: true,
    provider: 'local',
    categories: [],
    reason: null,
  };
};

/**
 * Moderates a fan chat message using deterministic safety rules plus optional AI review.
 */
export const moderateChatMessage = async (text) => {
  const localResult = runLocalModeration(text);
  if (!localResult.allowed) {
    return localResult;
  }

  const provider = resolveAiProvider();
  if (provider === 'local') {
    return localResult;
  }

  const aiResponse = await callExternalLlm({
    systemPrompt:
      'You are a strict live-sports chat moderator. Respond ONLY with valid JSON: {"allowed": boolean, "category": "none"|"profanity"|"harassment"|"hate_speech"|"threat"|"spam", "reason": string}. Normal cricket banter, cheering, and criticism of play are allowed.',
    userPrompt: `Moderate this fan chat message:\n"${String(text).replace(/"/g, '\\"')}"`,
    maxTokens: 100,
    temperature: 0,
  });

  if (!aiResponse) {
    return localResult;
  }

  try {
    const cleaned = aiResponse.replace(/```json|```/g, '').trim();
    const parsed = JSON.parse(cleaned);
    if (parsed && parsed.allowed === false) {
      return {
        allowed: false,
        provider,
        categories: [parsed.category || 'policy_violation'],
        reason: parsed.reason || 'Message blocked by AI moderation.',
      };
    }
    return {
      allowed: true,
      provider,
      categories: [],
      reason: null,
    };
  } catch {
    return localResult;
  }
};
