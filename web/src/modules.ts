import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, Meta } from './api';

/** Whether the tracking module is on (server: services/modules.ts); on until the dashboard says otherwise. Another computer may switch it. */
export function useTrackingOn() {
  const q = useQuery({ queryKey: ['meta'], queryFn: () => api.get<Meta>('/api/meta'), staleTime: 60_000, refetchInterval: 15_000 });
  return q.data?.modules?.tracking ?? true;
}
export function useSetTracking() {
  const qc = useQueryClient();
  return async (on: boolean) => { await api.put('/api/modules', { tracking: on }); await qc.invalidateQueries(); };
}

/** Whether the HTML graphics module is on (server: services/modules.ts); on until switched off. */
export function useGraphicsOn() {
  const q = useQuery({ queryKey: ['meta'], queryFn: () => api.get<Meta>('/api/meta'), staleTime: 60_000, refetchInterval: 15_000 });
  return q.data?.modules?.graphics ?? true;
}
export function useSetGraphics() {
  const qc = useQueryClient();
  return async (on: boolean) => { await api.put('/api/modules', { graphics: on }); await qc.invalidateQueries(); };
}
