export const COMMON_TIMEZONES = ['Europe/Warsaw', 'America/Sao_Paulo', 'Europe/London', 'Europe/Lisbon', 'Europe/Madrid', 'Europe/Paris', 'Europe/Berlin', 'Europe/Rome', 'Europe/Athens', 'Atlantic/Canary', 'UTC'];
export const ALL_TIMEZONES: string[] = (() => { try { return (Intl as any).supportedValuesOf('timeZone'); } catch { return COMMON_TIMEZONES; } })();
const CITY_HINT: Record<string, string> = { 'America/Sao_Paulo': 'Rio de Janeiro, São Paulo', 'Europe/Warsaw': 'Poland', 'Atlantic/Canary': 'Canary Islands' };
export const tzLabel = (t: string) => `${t.replace(/_/g, ' ')}${CITY_HINT[t] ? ` (${CITY_HINT[t]})` : ''}`;
