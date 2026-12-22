import { useCallback, useEffect, useState } from 'react';
import {
  fetchCurrentUser,
  getStoredToken,
  loginUser,
  setStoredToken,
  signupUser,
} from '../api/client.js';

export function useAuth() {
  const [token, setToken] = useState(() => getStoredToken());
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(() => Boolean(getStoredToken()));

  useEffect(() => {
    let active = true;
    const saved = getStoredToken();

    if (!saved) {
      setLoading(false);
      return undefined;
    }

    fetchCurrentUser(saved)
      .then((res) => {
        if (!active) return;
        if (res.ok && res.data?.user) {
          setUser(res.data.user);
          setToken(saved);
        } else {
          setStoredToken('');
          setToken('');
          setUser(null);
        }
      })
      .catch(() => {
        if (!active) return;
        setLoading(false);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const login = useCallback(async ({ email, password }) => {
    const res = await loginUser({ email, password });
    if (!res.ok) {
      return { ok: false, error: res.data?.message || 'Login failed.' };
    }
    setStoredToken(res.data.token);
    setToken(res.data.token);
    setUser(res.data.user);
    return { ok: true, user: res.data.user };
  }, []);

  const signup = useCallback(async ({ name, email, password }) => {
    const res = await signupUser({ name, email, password });
    if (!res.ok) {
      return { ok: false, error: res.data?.message || 'Signup failed.' };
    }
    setStoredToken(res.data.token);
    setToken(res.data.token);
    setUser(res.data.user);
    return { ok: true, user: res.data.user };
  }, []);

  const logout = useCallback(() => {
    setStoredToken('');
    setToken('');
    setUser(null);
  }, []);

  return { user, token, loading, login, signup, logout };
}
