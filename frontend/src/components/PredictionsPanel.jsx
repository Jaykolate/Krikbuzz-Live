import { useCallback, useEffect, useState } from 'react';
import { fetchMyPredictions, submitPrediction } from '../api/client.js';

export function PredictionsPanel({
  matchId,
  match,
  user,
  openPrediction,
  onRequireAuth,
  onSubmitted,
}) {
  const [predictedRuns, setPredictedRuns] = useState('8');
  const [predictedWicket, setPredictedWicket] = useState(false);
  const [myPredictions, setMyPredictions] = useState([]);
  const [loadingMine, setLoadingMine] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null);

  const loadMine = useCallback(async () => {
    if (!user) {
      setMyPredictions([]);
      return;
    }
    setLoadingMine(true);
    try {
      const res = await fetchMyPredictions(matchId);
      if (res.ok && Array.isArray(res.data?.predictions)) {
        setMyPredictions(res.data.predictions);
      }
    } finally {
      setLoadingMine(false);
    }
  }, [matchId, user]);

  useEffect(() => {
    loadMine();
  }, [loadMine, match?.cycle, openPrediction?.openOver]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFeedback(null);

    if (!user) {
      onRequireAuth();
      return;
    }

    if (openPrediction.openOver === null) {
      setFeedback({ type: 'error', text: 'No open over is currently accepting predictions.' });
      return;
    }

    setSubmitting(true);
    try {
      const res = await submitPrediction(matchId, {
        inningsNumber: openPrediction.openInningsNumber,
        over: openPrediction.openOver,
        predictedRuns: Number(predictedRuns),
        predictedWicket,
      });

      if (!res.ok) {
        setFeedback({
          type: 'error',
          text: res.data?.message || 'Could not submit prediction.',
        });
        return;
      }

      setFeedback({
        type: 'success',
        text: `Locked in: Over ${openPrediction.openOver + 1} — ${predictedRuns} runs${
          predictedWicket ? ' + wicket' : ''
        }.`,
      });
      await loadMine();
      if (onSubmitted) onSubmitted();
    } finally {
      setSubmitting(false);
    }
  };

  const openOver = openPrediction?.openOver;
  const alreadyPredictedOpen =
    user &&
    openOver !== null &&
    myPredictions.some(
      (p) =>
        p.inningsNumber === openPrediction.openInningsNumber && p.over === openOver
    );

  return (
    <div className="panel-section">
      <div className="panel-header">
        <h3>Predict Next Over</h3>
        {openOver !== null ? (
          <span className="meta-chip open-chip">
            Inn {openPrediction.openInningsNumber} · Over {openOver + 1} Open
          </span>
        ) : (
          <span className="meta-chip locked-chip">All Overs Locked</span>
        )}
      </div>

      <p className="muted-sm">
        One prediction per over. Locks the instant the first ball is bowled. Exact runs = 10 pts,
        wicket call bonus = +3 pts.
      </p>

      <form onSubmit={handleSubmit} className="pred-form">
        <div className="pred-row">
          <label className="field">
            <span>Runs in Over {openOver !== null ? openOver + 1 : '—'}</span>
            <input
              type="number"
              min="0"
              max="36"
              value={predictedRuns}
              onChange={(e) => setPredictedRuns(e.target.value)}
              disabled={openOver === null || alreadyPredictedOpen || submitting}
              required
            />
          </label>

          <label className="checkbox-field">
            <input
              type="checkbox"
              checked={predictedWicket}
              onChange={(e) => setPredictedWicket(e.target.checked)}
              disabled={openOver === null || alreadyPredictedOpen || submitting}
            />
            <span>Wicket falls (+3 pts)</span>
          </label>
        </div>

        <button
          type="submit"
          className="btn-primary"
          disabled={openOver === null || alreadyPredictedOpen || submitting}
        >
          {!user
            ? 'Sign In to Predict'
            : alreadyPredictedOpen
              ? `Predicted for Over ${openOver + 1}`
              : submitting
                ? 'Submitting...'
                : 'Lock Prediction'}
        </button>
      </form>

      {feedback && (
        <p className={`alert ${feedback.type === 'error' ? 'alert-error' : 'alert-success'}`}>
          {feedback.text}
        </p>
      )}

      <div className="sub-section">
        <h4>Your Predictions</h4>
        {!user ? (
          <p className="muted-sm">Sign in to track your predictions and points.</p>
        ) : loadingMine ? (
          <p className="muted-sm">Loading your predictions...</p>
        ) : myPredictions.length === 0 ? (
          <p className="muted-sm">No predictions placed in this cycle yet.</p>
        ) : (
          <ul className="mini-list">
            {myPredictions.map((p) => (
              <li key={p.id} className="mini-item">
                <div>
                  <strong>
                    Inn {p.inningsNumber} · Over {p.over + 1}
                  </strong>
                  <span className="muted-sm">
                    {' '}
                    Pick: {p.predictedRuns}r{p.predictedWicket ? ' + W' : ''}
                  </span>
                </div>
                {p.status === 'scored' ? (
                  <span className="score-pill">
                    +{p.pointsAwarded} pts (Actual: {p.actualRuns}r/{p.actualWickets}w)
                  </span>
                ) : (
                  <span className="meta-chip">Pending</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
