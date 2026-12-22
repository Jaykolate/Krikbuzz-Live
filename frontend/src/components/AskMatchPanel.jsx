import { useState } from 'react';
import { askMatch } from '../api/client.js';

const QUICK_PROMPTS = [
  'What is the current score?',
  'Who is the top scorer?',
  'Who is the top bowler?',
  'How many extras?',
  'What happened on the last ball?',
  'Who will win this match?',
];

export function AskMatchPanel({ matchId }) {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [history, setHistory] = useState([]);

  const submitQuestion = async (qText) => {
    const trimmed = qText.trim();
    if (trimmed.length < 3) return;

    setError('');
    setLoading(true);
    try {
      const res = await askMatch(matchId, trimmed);
      if (!res.ok) {
        setError(res.data?.message || 'Unable to answer right now.');
        return;
      }
      setHistory((prev) => [res.data, ...prev].slice(0, 12));
      setQuestion('');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    submitQuestion(question);
  };

  return (
    <div className="panel-section">
      <div className="panel-header">
        <h3>Ask the Match</h3>
        <span className="meta-chip open-chip">Grounded AI</span>
      </div>

      <p className="muted-sm">
        Answers strictly from stored match data. Speculative, off-topic, and career questions are
        refused.
      </p>

      <div className="prompt-chips">
        {QUICK_PROMPTS.map((prompt) => (
          <button
            key={prompt}
            type="button"
            className="prompt-chip"
            disabled={loading}
            onClick={() => submitQuestion(prompt)}
          >
            {prompt}
          </button>
        ))}
      </div>

      <form onSubmit={handleSubmit} className="chat-form">
        <div className="chat-input-wrap">
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            maxLength={300}
            placeholder="Ask about score, stats, players, overs..."
            disabled={loading}
          />
          <button type="submit" className="btn-primary btn-sm" disabled={loading || question.trim().length < 3}>
            {loading ? '...' : 'Ask'}
          </button>
        </div>
      </form>

      {error && <p className="alert alert-error">{error}</p>}

      {history.length === 0 ? (
        <div className="empty-state">
          <p>Ask a question above to query live stored match statistics.</p>
        </div>
      ) : (
        <ul className="qa-list">
          {history.map((item, idx) => (
            <li key={`${item.question}-${idx}`} className={`qa-item ${item.refused ? 'qa-refused' : ''}`}>
              <div className="qa-head">
                <strong>Q: {item.question}</strong>
                <span className={`meta-chip ${item.refused ? 'locked-chip' : 'open-chip'}`}>
                  {item.refused ? 'Refused' : 'Grounded'}
                </span>
              </div>
              <p className="qa-answer">{item.answer}</p>
              {Array.isArray(item.citations) && item.citations.length > 0 && (
                <div className="qa-citations">
                  {item.citations.map((c) => (
                    <span key={c} className="cite-chip">{c}</span>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
