import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../services/api';
import type { PublicAppSettings, SettingsInput } from '../types';

export function useSettings() {
  const [settings, setSettings] = useState<PublicAppSettings | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setSettings(await api.getSettings());
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.describe() : 'Cannot reach the UATP API. Is the server running?');
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const save = useCallback(async (input: SettingsInput) => {
    const saved = await api.saveSettings(input);
    setSettings(saved);
    return saved;
  }, []);

  return { settings, error, reload, save };
}
