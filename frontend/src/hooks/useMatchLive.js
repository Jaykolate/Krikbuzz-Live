import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchChatMessages,
  fetchLeaderboard,
  fetchMatchPredictions,
  fetchMatchScoreboard,
  getWsUrl,
} from '../api/client.js';

const MAX_BALLS_KEPT = 60;
const MAX_CHAT_KEPT = 100;

const upsertBall = (prevBalls, incomingBall) => {
  const idx = prevBalls.findIndex((b) => b.seq === incomingBall.seq);
  if (idx >= 0) {
    const next = [...prevBalls];
    next[idx] = { ...next[idx], ...incomingBall };
    return next;
  }
  const merged = [...prevBalls, incomingBall].sort((a, b) => a.seq - b.seq);
  return merged.slice(-MAX_BALLS_KEPT);
};

export function useMatchLive(matchId = 'demo') {
  const [match, setMatch] = useState(null);
  const [innings, setInnings] = useState([]);
  const [balls, setBalls] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [chatMessages, setChatMessages] = useState([]);
  const [openPrediction, setOpenPrediction] = useState({ openInningsNumber: 1, openOver: null });
  const [inningsSummaries, setInningsSummaries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [connectionState, setConnectionState] = useState('connecting');

  const lastSeqRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const attemptRef = useRef(0);

  const loadInitialData = useCallback(async () => {
    setError(null);
    try {
      const [scoreRes, lbRes, chatRes, predRes] = await Promise.all([
        fetchMatchScoreboard(matchId),
        fetchLeaderboard(matchId),
        fetchChatMessages(matchId),
        fetchMatchPredictions(matchId),
      ]);

      if (!scoreRes.ok) {
        throw new Error(scoreRes.data?.message || `Failed to load match '${matchId}'.`);
      }

      setMatch(scoreRes.data.match);
      const loadedInnings = scoreRes.data.innings || [];
      setInnings(loadedInnings);
      setInningsSummaries(
        loadedInnings
          .filter((i) => i.summary?.highlights?.length > 0)
          .map((i) => ({
            inningsNumber: i.inningsNumber,
            battingTeam: i.battingTeam,
            runs: i.runs,
            wickets: i.wickets,
            overs: i.overs,
            summary: i.summary,
          }))
      );
      setBalls(scoreRes.data.recentBalls || []);
      if (typeof scoreRes.data.match?.lastSeq === 'number') {
        lastSeqRef.current = scoreRes.data.match.lastSeq;
      }

      if (lbRes.ok && lbRes.data?.leaderboard) {
        setLeaderboard(lbRes.data.leaderboard);
      }
      if (chatRes.ok && chatRes.data?.messages) {
        setChatMessages(chatRes.data.messages);
      }
      if (predRes.ok && predRes.data) {
        setOpenPrediction({
          openInningsNumber: predRes.data.openInningsNumber ?? 1,
          openOver: predRes.data.openOver ?? null,
        });
      }
      setLoading(false);
    } catch (err) {
      setError(err.message || 'Unable to connect to match server.');
      setLoading(false);
    }
  }, [matchId]);

  const refreshPredictionsMeta = useCallback(async () => {
    const predRes = await fetchMatchPredictions(matchId);
    if (predRes.ok && predRes.data) {
      setOpenPrediction({
        openInningsNumber: predRes.data.openInningsNumber ?? 1,
        openOver: predRes.data.openOver ?? null,
      });
    }
  }, [matchId]);

  useEffect(() => {
    let active = true;
    let ws = null;

    const connect = () => {
      if (!active) return;
      const afterSeq = lastSeqRef.current;
      setConnectionState(afterSeq !== null ? 'reconnecting' : 'connecting');

      ws = new WebSocket(getWsUrl(matchId, afterSeq));

      ws.onopen = () => {
        if (!active) return;
        attemptRef.current = 0;
        setConnectionState('live');
      };

      ws.onmessage = (event) => {
        if (!active) return;
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }

        switch (msg.type) {
          case 'snapshot': {
            if (msg.match) {
              setMatch(msg.match);
              lastSeqRef.current = msg.match.lastSeq ?? lastSeqRef.current;
            }
            if (Array.isArray(msg.innings)) setInnings(msg.innings);
            if (Array.isArray(msg.recentBalls)) setBalls(msg.recentBalls);
            setLoading(false);
            setError(null);
            break;
          }
          case 'replay_end': {
            if (msg.match) {
              setMatch(msg.match);
              lastSeqRef.current = Math.max(lastSeqRef.current ?? 0, msg.lastSeq ?? 0);
            }
            if (Array.isArray(msg.innings)) setInnings(msg.innings);
            setLoading(false);
            setError(null);
            break;
          }
          case 'ball': {
            if (msg.ball) {
              setBalls((prev) => upsertBall(prev, msg.ball));
              if (typeof msg.seq === 'number') {
                lastSeqRef.current = Math.max(lastSeqRef.current ?? 0, msg.seq);
              }
            }
            if (msg.match) setMatch(msg.match);
            if (msg.innings) {
              setInnings((prev) => {
                const idx = prev.findIndex((i) => i.inningsNumber === msg.innings.inningsNumber);
                if (idx >= 0) {
                  const next = [...prev];
                  next[idx] = msg.innings;
                  return next;
                }
                return [...prev, msg.innings].sort((a, b) => a.inningsNumber - b.inningsNumber);
              });
            }
            refreshPredictionsMeta();
            break;
          }
          case 'commentary_update': {
            setBalls((prev) =>
              prev.map((b) =>
                b.seq === msg.seq ? { ...b, commentary: msg.commentary } : b
              )
            );
            break;
          }
          case 'leaderboard_update': {
            if (Array.isArray(msg.leaderboard)) {
              setLeaderboard(msg.leaderboard);
            }
            break;
          }
          case 'chat_message': {
            if (msg.message) {
              setChatMessages((prev) => {
                if (prev.some((m) => m.id === msg.message.id)) return prev;
                return [...prev, msg.message].slice(-MAX_CHAT_KEPT);
              });
            }
            break;
          }
          case 'innings_summary': {
            if (msg.summary?.highlights?.length > 0) {
              setInningsSummaries((prev) => {
                const filtered = prev.filter((s) => s.inningsNumber !== msg.inningsNumber);
                return [
                  ...filtered,
                  {
                    inningsNumber: msg.inningsNumber,
                    battingTeam: msg.battingTeam,
                    runs: msg.runs,
                    wickets: msg.wickets,
                    overs: msg.overs,
                    summary: msg.summary,
                  },
                ].sort((a, b) => a.inningsNumber - b.inningsNumber);
              });
            }
            break;
          }
          case 'cycle_reset': {
            if (msg.match) setMatch(msg.match);
            setInnings(msg.innings ? [msg.innings] : []);
            setInningsSummaries([]);
            setBalls([]);
            refreshPredictionsMeta();
            break;
          }
          case 'error': {
            if (msg.code === 'MATCH_NOT_FOUND') {
              setError(msg.message);
            }
            break;
          }
          default:
            break;
        }
      };

      ws.onclose = () => {
        if (!active) return;
        setConnectionState('reconnecting');
        const delay = Math.min(1000 * 2 ** attemptRef.current, 10000);
        attemptRef.current += 1;
        reconnectTimerRef.current = setTimeout(connect, delay);
      };

      ws.onerror = () => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.close();
        }
      };
    };

    loadInitialData().then(() => {
      if (active) connect();
    });

    return () => {
      active = false;
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      if (ws) ws.close();
    };
  }, [matchId, loadInitialData, refreshPredictionsMeta]);

  return {
    match,
    innings,
    balls,
    leaderboard,
    chatMessages,
    openPrediction,
    inningsSummaries,
    loading,
    error,
    connectionState,
    reload: loadInitialData,
    refreshPredictionsMeta,
  };
}
