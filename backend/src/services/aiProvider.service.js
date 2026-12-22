import { env } from '../config/env.js';

export const resolveAiProvider = () => {
  if (env.aiProvider === 'local') return 'local';
  if (env.aiProvider === 'gemini' && env.geminiApiKey) return 'gemini';
  if (env.aiProvider === 'openai' && env.openaiApiKey) return 'openai';
  if (env.geminiApiKey) return 'gemini';
  if (env.openaiApiKey) return 'openai';
  return 'local';
};

/**
 * Generates plain text from the configured LLM provider (Gemini or OpenAI).
 * Returns null if no external provider is configured or if the call fails/times out.
 */
export const callExternalLlm = async ({
  systemPrompt,
  userPrompt,
  maxTokens = 160,
  temperature = 0.2,
  timeoutMs = 6000,
}) => {
  const provider = resolveAiProvider();
  if (provider === 'local') return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    if (provider === 'gemini') {
      const model = env.aiModel || 'gemini-2.0-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(env.geminiApiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: systemPrompt ? { parts: [{ text: systemPrompt }] } : undefined,
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: {
            maxOutputTokens: maxTokens,
            temperature,
          },
        }),
      });
      if (!res.ok) return null;
      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      return typeof text === 'string' && text.trim() ? text.trim() : null;
    }

    if (provider === 'openai') {
      const model = env.aiModel || 'gpt-4o-mini';
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.openaiApiKey}`,
        },
        signal: controller.signal,
        body: JSON.stringify({
          model,
          temperature,
          max_tokens: maxTokens,
          messages: [
            ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
            { role: 'user', content: userPrompt },
          ],
        }),
      });
      if (!res.ok) return null;
      const data = await res.json();
      const text = data?.choices?.[0]?.message?.content;
      return typeof text === 'string' && text.trim() ? text.trim() : null;
    }

    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
};
