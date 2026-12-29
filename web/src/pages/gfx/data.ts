import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import type { ChannelDef, GfxTemplate, LangValues, LayerDef, OnAir, Playlist } from '../../gfx/types';

export interface GfxFile { name: string; size: number; kind: 'image' | 'video' | 'font' | 'other'; url: string; updatedAt: string }
export interface GfxConfig { layers: LayerDef[]; channels: ChannelDef[]; autoNext: boolean; vmixInput: string; keys?: Record<string, string> }
export interface GfxSummary { open?: Record<string, number>; config: GfxConfig; enabled: boolean; templates: GfxTemplate[]; playlists: Playlist[]; files: GfxFile[]; fonts: { family: string; url: string; weight?: string }[] }
export interface GfxStatus { program: OnAir[]; cue: { playlistId: string; itemId: string } | null; cueAirs: OnAir[]; log: { at: number; text: string }[]; now: number; enabled: boolean; to: string[] | null; hold: boolean; muted: string[] }
export interface SheetInfo { name: string; columns: string[]; count: number; sample: Record<string, string>[] }
export interface GfxDataCatalog { sheets: SheetInfo[]; teams: { code: string; name: string }[]; groups: string[] }

export const useGfx = () => useQuery({ queryKey: ['gfx'], queryFn: () => api.get<GfxSummary>('/api/gfx'), staleTime: 2000 });
export const useGfxData = () => useQuery({ queryKey: ['gfx-data'], queryFn: () => api.get<GfxDataCatalog>('/api/gfx/data'), staleTime: 15_000 });
export const useLive = (fast = true) => useQuery({ queryKey: ['gfx-live'], queryFn: () => api.get<GfxStatus>('/api/gfx/live'), refetchInterval: fast ? 600 : 3000, refetchIntervalInBackground: true });

export function useGfxActions() {
  const qc = useQueryClient();
  const live = async <T,>(p: Promise<T>) => { const r = await p; qc.setQueryData(['gfx-live'], r); void qc.invalidateQueries({ queryKey: ['gfx-names'] }); return r; };
  const refresh = () => qc.invalidateQueries({ queryKey: ['gfx'] });
  return {
    refresh,
    take: (ref?: unknown) => live(api.post<GfxStatus>('/api/gfx/live/take', ref ? { ref } : {})),
    out: (layer: number, output?: string) => live(api.post<GfxStatus>('/api/gfx/live/out', { layer, output })),
    send: (to: string[] | null, hold?: boolean) => live(api.post<GfxStatus>('/api/gfx/live/send', { to, hold })),
    mute: (muted: string[]) => live(api.post<GfxStatus>('/api/gfx/live/mute', { muted })),
    route: (token: string, outputs: string[] | null) => live(api.post<GfxStatus>('/api/gfx/live/route', { token, outputs })),
    clear: (all = false) => live(api.post<GfxStatus>('/api/gfx/live/clear', { all })),
    update: (token: string, values: Record<string, string>, lang: LangValues) => live(api.post<GfxStatus>('/api/gfx/live/update', { token, values, lang })),
    cue: (c: { playlistId: string; itemId: string } | null) => live(api.post<GfxStatus>('/api/gfx/live/cue', c)),
    next: (step: 1 | -1) => live(api.post<GfxStatus>('/api/gfx/live/next', { step })),
    toggle: (playlistId: string, itemId: string) => live(api.post<GfxStatus>('/api/gfx/live/toggle', { playlistId, itemId })),
    saveTemplate: async (t: GfxTemplate) => { const r = await api.put<GfxTemplate>(`/api/gfx/templates/${t.id}`, t); await refresh(); return r; },
    savePlaylist: async (p: Playlist) => { const r = await api.put<Playlist>(`/api/gfx/playlists/${p.id}`, p); qc.setQueryData<GfxSummary>(['gfx'], (o) => o && { ...o, playlists: o.playlists.some((x) => x.id === p.id) ? o.playlists.map((x) => (x.id === p.id ? r : x)) : [...o.playlists, r] }); void refresh(); return r; },
  };
}

/** The address an output can be opened at (for vMix, OBS, a second screen). */
export const outputUrl = (ch: string, extra = '') => `${location.origin}/gfx/output?ch=${encodeURIComponent(ch)}${extra}`;
