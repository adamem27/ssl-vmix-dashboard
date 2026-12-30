// Starter graphics of the HTML graphics module: a name strap, a group's results, a ticker, a clock and a countdown.
// They show what the editor can do and are a start for the event's own look (duplicate one and change it).
const NAVY = '#1A2160', NAVY2 = '#2B3590', LIME = '#E3EE4C', CORAL = '#FF6B3D', WHITE = '#FFFFFF';
const anim = (preset, o = {}) => ({ preset, delay: 0, dur: 400, ease: 'out', ...o });
const none = { preset: 'none', delay: 0, dur: 0, ease: 'out' };
let n = 0;
function el(type, o) {
    return {
        id: `s${(++n).toString(36)}`, name: type, type, x: 0, y: 0, w: 100, h: 100, rotation: 0, opacity: 1,
        fill: { kind: 'none', color: NAVY, color2: NAVY2, angle: 90 }, radius: 0, border: { width: 0, color: WHITE },
        shadow: { on: false, x: 0, y: 8, blur: 24, color: 'rgba(0,0,0,.35)' },
        in: anim('fade'), out: anim('fade', { dur: 300, ease: 'in' }), loop: { preset: 'none', dur: 2000, delay: 0 }, change: { preset: 'crossfade', dur: 350 },
        ...(type === 'text' || type === 'ticker' || type === 'clock' ? { font: 'Inter Variable', size: 40, weight: 700, color: WHITE, align: 'left', valign: 'middle', spacing: 0, lineHeight: 1.1, fit: 'shrink', padX: 0 } : {}),
        ...o,
    };
}
const solid = (color) => ({ kind: 'solid', color, color2: color, angle: 90 });
const grad = (a, b, angle = 90) => ({ kind: 'linear', color: a, color2: b, angle });
export function starterTemplates() {
    n = 0;
    const lt = {
        id: 'starter-lower-third', name: 'Name strap', category: 'Lower thirds', width: 1920, height: 1080, layer: 6, duration: 0, replace: 'sequential',
        notes: 'Name and role, with the flag of the team picked (from Teams & crews). Without a team, the texts take the place of the flag.',
        fields: [
            { key: 'name', label: 'Name', type: 'text', default: 'Name SURNAME' },
            { key: 'role', label: 'Role', type: 'text', default: 'Helm' },
            { key: 'team', label: 'Team', type: 'team', default: '' },
        ],
        sources: [{ key: 'team', kind: 'sheet', sheet: 'Teams', column: 'Code', value: '{{team}}' }],
        elements: [
            el('rect', { name: 'Bar', x: 140, y: 826, w: 900, h: 112, fill: grad(NAVY, NAVY2), radius: 6, shadow: { on: true, x: 0, y: 10, blur: 30, color: 'rgba(0,0,0,.35)' }, in: anim('wipe', { dir: 'right', dur: 650, ease: 'expo' }), out: anim('wipe', { dir: 'left', dur: 380, ease: 'in', delay: 120 }) }),
            el('rect', { name: 'Stripe', x: 140, y: 826, w: 10, h: 112, fill: solid(LIME), in: anim('grow', { dir: 'down', dur: 300, ease: 'out' }), out: anim('fade', { dur: 200, ease: 'in', delay: 300 }) }),
            el('image', { name: 'Flag', x: 176, y: 850, w: 96, h: 64, src: '{{team.Flag big}}', objectFit: 'cover', radius: 4, showIf: '{{team.Code}}', in: anim('pop', { delay: 300, dur: 420, ease: 'back' }), out: anim('fade', { dur: 200, ease: 'in' }) }),
            el('text', { name: 'Name', x: 296, showIf: '{{team.Code}}', y: 838, w: 720, h: 58, text: '{{name}}', size: 46, weight: 800, upper: true, spacing: 0.5, in: anim('slideFade', { dir: 'up', dist: 28, delay: 260, dur: 480 }), out: anim('slideFade', { dir: 'up', dist: 20, dur: 250, ease: 'in' }), change: { preset: 'slideUp', dur: 420 } }),
            el('text', { name: 'Role', x: 296, showIf: '{{team.Code}}', y: 894, w: 720, h: 36, text: '{{role}}{{team.Name|prefix:" · "}}', size: 26, weight: 600, color: LIME, in: anim('slideFade', { dir: 'up', dist: 20, delay: 380, dur: 450 }), out: anim('fade', { dur: 200, ease: 'in' }), change: { preset: 'slideUp', dur: 420 } }),
            el('text', { name: 'Name (no flag)', x: 180, y: 838, w: 836, showIf: '!{{team.Code}}', h: 58, text: '{{name}}', size: 46, weight: 800, upper: true, spacing: 0.5, in: anim('slideFade', { dir: 'up', dist: 28, delay: 260, dur: 480 }), out: anim('slideFade', { dir: 'up', dist: 20, dur: 250, ease: 'in' }), change: { preset: 'slideUp', dur: 420 } }),
            el('text', { name: 'Role (no flag)', x: 180, y: 894, w: 836, showIf: '!{{team.Code}}', h: 36, text: '{{role}}{{team.Name|prefix:" · "}}', size: 26, weight: 600, color: LIME, in: anim('slideFade', { dir: 'up', dist: 20, delay: 380, dur: 450 }), out: anim('fade', { dur: 200, ease: 'in' }), change: { preset: 'slideUp', dur: 420 } }),
        ],
        timing: { in: 830, out: 500 },
    };
    const two = (x, i) => {
        const on = `{{name${i}}}`, d = (i - 1) * 140;
        return [
            el('rect', { name: `Bar ${i}`, x, y: 846, w: 760, h: 104, showIf: on, fill: grad(NAVY, NAVY2), radius: 6, shadow: { on: true, x: 0, y: 10, blur: 30, color: 'rgba(0,0,0,.35)' }, in: anim('wipe', { dir: 'right', dur: 600, ease: 'expo', delay: d }), out: anim('wipe', { dir: 'left', dur: 360, ease: 'in', delay: 100 }) }),
            el('rect', { name: `Stripe ${i}`, x, y: 846, w: 10, h: 104, showIf: on, fill: solid(LIME), in: anim('grow', { dir: 'down', dur: 300, delay: d }), out: anim('fade', { dur: 200, ease: 'in', delay: 250 }) }),
            el('text', { name: `Name ${i}`, x: x + 40, y: 856, w: 690, h: 52, showIf: on, text: on, size: 42, weight: 800, upper: true, in: anim('slideFade', { dir: 'up', dist: 28, delay: 240 + d, dur: 460 }), out: anim('fade', { dur: 220, ease: 'in' }), change: { preset: 'slideUp', dur: 420 } }),
            el('text', { name: `Role ${i}`, x: x + 40, y: 906, w: 690, h: 32, showIf: on, text: `{{role${i}}}`, size: 24, weight: 600, color: LIME, in: anim('slideFade', { dir: 'up', dist: 20, delay: 340 + d, dur: 440 }), out: anim('fade', { dur: 200, ease: 'in' }) }),
        ];
    };
    const role = { type: 'text', default: 'Commentator', i18n: { esp: 'Comentarista', por: 'Comentador', pol: 'Komentator', fra: 'Commentateur', ger: 'Kommentator', ita: 'Telecronista' } };
    const comms = {
        id: 'starter-commentators', name: 'Commentators', category: 'Lower thirds', width: 1920, height: 1080, layer: 7, duration: 0, replace: 'sequential',
        notes: 'One or two commentators side by side. Fill in the names of each language: every language output shows its own.',
        fields: [
            { key: 'name1', label: 'First name', type: 'text', default: 'Name SURNAME' }, { key: 'role1', label: 'First role', ...role },
            { key: 'name2', label: 'Second name (empty: only one)', type: 'text', default: 'Name SURNAME' }, { key: 'role2', label: 'Second role', ...role },
        ],
        sources: [],
        elements: [...two(140, 1), ...two(1020, 2)],
        timing: { in: 920, out: 460 },
    };
    const results = {
        id: 'starter-results', name: 'Group results', category: 'Boards', width: 1920, height: 1080, layer: 3, duration: 0, replace: 'sequential',
        notes: 'The rows of a group from Results: a new result moves the rows on air by itself.',
        fields: [
            { key: 'group', label: 'Group', type: 'group', default: 'Group A' },
            { key: 'title', label: 'Title', type: 'text', default: 'Results', i18n: { esp: 'Resultados', por: 'Resultados', pol: 'Wyniki', fra: 'Résultats', ger: 'Ergebnisse', ita: 'Risultati' } },
        ],
        sources: [{ key: 'rows', kind: 'sheet', sheet: 'Results', column: 'Group', value: '{{group}}', many: true, sortBy: 'Rank', limit: 12 }],
        elements: [
            el('rect', { name: 'Panel', x: 460, y: 150, w: 1000, h: 780, fill: grad('rgba(26,33,96,.96)', 'rgba(16,20,64,.96)', 180), radius: 14, shadow: { on: true, x: 0, y: 20, blur: 60, color: 'rgba(0,0,0,.45)' }, in: anim('scale', { dist: 92, dur: 500, ease: 'expo' }), out: anim('fade', { dur: 350, ease: 'in', delay: 250 }) }),
            el('rect', { name: 'Header line', x: 500, y: 296, w: 920, h: 4, fill: solid(LIME), in: anim('grow', { dir: 'right', delay: 200, dur: 500, ease: 'expo' }), out: anim('fade', { dur: 200 }) }),
            el('text', { name: 'Title', x: 500, y: 186, w: 920, h: 66, text: '{{title|upper}}', size: 56, weight: 900, in: anim('slideFade', { dir: 'up', delay: 150, dur: 450 }), out: anim('fade', { dur: 200 }) }),
            el('text', { name: 'Group', x: 500, y: 248, w: 920, h: 40, text: '{{group|upper}}', size: 28, weight: 700, color: LIME, spacing: 2, in: anim('slideFade', { dir: 'up', delay: 230, dur: 450 }), out: anim('fade', { dur: 200 }), change: { preset: 'flip', dur: 500 } }),
            el('list', {
                name: 'Rows', x: 500, y: 330, w: 920, h: 570, source: 'rows', max: 8, gap: 8, vertical: true, rowSize: 62,
                in: anim('slideFade', { dir: 'right', dist: 40, delay: 300, dur: 420, stagger: 70 }), out: anim('fade', { dur: 220, ease: 'in', stagger: 30 }),
                children: [
                    el('rect', { name: 'Row', x: 0, y: 0, w: 920, h: 62, fill: solid('rgba(255,255,255,.08)'), radius: 6, in: none, out: none }),
                    el('text', { name: 'Rank', x: 0, y: 0, w: 70, h: 62, text: '{{row.Rank}}', size: 32, weight: 800, color: LIME, align: 'center', in: none, out: none, change: { preset: 'flip', dur: 450 } }),
                    el('image', { name: 'Flag', x: 84, y: 12, w: 57, h: 38, src: '{{row.Flag}}', objectFit: 'cover', radius: 3, in: none, out: none }),
                    el('text', { name: 'Team', x: 160, y: 0, w: 580, h: 62, text: '{{row.Team|upper}}', size: 30, weight: 700, in: none, out: none }),
                    el('text', { name: 'Points', x: 740, y: 0, w: 160, h: 62, text: '{{row.Points}}', size: 34, weight: 900, align: 'right', in: none, out: none, change: { preset: 'count', dur: 700 } }),
                ],
            }),
        ],
        timing: { in: 1210, out: 600 },
    };
    const ticker = {
        id: 'starter-ticker', name: 'Ticker', category: 'Tickers', width: 1920, height: 1080, layer: 9, duration: 0, replace: 'overlap',
        notes: 'One news item per line. A change on air goes on without a jump at the next turn.',
        fields: [
            { key: 'label', label: 'Label', type: 'text', default: 'LIVE' },
            { key: 'items', label: 'News (one per line)', type: 'longtext', default: 'Welcome to the SSL Gold Cup\nNext race starts in 10 minutes\nFollow the live tracking on sslgoldcup.com' },
        ],
        sources: [],
        elements: [
            el('rect', { name: 'Bar', x: 0, y: 1000, w: 1920, h: 56, fill: solid('rgba(26,33,96,.95)'), in: anim('slide', { dir: 'up', dist: 70, dur: 450, ease: 'expo' }), out: anim('slide', { dir: 'down', dist: 70, dur: 350, ease: 'in', delay: 100 }) }),
            el('ticker', { name: 'News', x: 230, y: 1000, w: 1690, h: 56, text: '{{items}}', size: 28, weight: 600, speed: 130, separator: '      ◆      ', tickerMode: 'crawl', clip: true, in: anim('fade', { delay: 300, dur: 400 }), out: anim('fade', { dur: 200 }) }),
            el('rect', { name: 'Label box', x: 0, y: 1000, w: 210, h: 56, fill: solid(CORAL), in: anim('slide', { dir: 'right', dist: 210, dur: 450, ease: 'expo', delay: 100 }), out: anim('slide', { dir: 'left', dist: 210, dur: 300, ease: 'in' }) }),
            el('text', { name: 'Label', x: 0, y: 1000, w: 210, h: 56, text: '{{label|upper}}', size: 28, weight: 900, align: 'center', spacing: 2, in: anim('fade', { delay: 350, dur: 300 }), out: anim('fade', { dur: 150 }), loop: { preset: 'blink', dur: 2400, delay: 0 } }),
        ],
        timing: { in: 700, out: 450 },
    };
    const clock = {
        id: 'starter-clock', name: 'Clock bug', category: 'Bugs', width: 1920, height: 1080, layer: 10, duration: 0, replace: 'sequential',
        notes: 'Local time of the venue (pick the time zone in the Clock element).',
        fields: [{ key: 'label', label: 'Label', type: 'text', default: 'SSL GOLD CUP' }],
        sources: [],
        elements: [
            el('rect', { name: 'Box', x: 1580, y: 56, w: 280, h: 86, fill: solid('rgba(26,33,96,.92)'), radius: 8, in: anim('slideFade', { dir: 'left', dist: 40, dur: 450, ease: 'expo' }), out: anim('slideFade', { dir: 'right', dist: 40, dur: 300, ease: 'in' }), loop: { preset: 'shine', dur: 1800, delay: 4000 } }),
            el('clock', { name: 'Clock', x: 1580, y: 60, w: 280, h: 52, size: 42, weight: 800, align: 'center', clock: 'time', clockFormat: 'HH:mm:ss', timezone: '', in: anim('fade', { delay: 200, dur: 300 }), out: anim('fade', { dur: 150 }) }),
            el('text', { name: 'Label', x: 1580, y: 108, w: 280, h: 26, text: '{{label}}', size: 18, weight: 700, color: LIME, align: 'center', spacing: 2, in: anim('fade', { delay: 300, dur: 300 }), out: anim('fade', { dur: 150 }) }),
        ],
        timing: { in: 600, out: 300 },
    };
    const countdown = {
        id: 'starter-countdown', name: 'Countdown to start', category: 'Bugs', width: 1920, height: 1080, layer: 10, duration: 0, replace: 'sequential',
        notes: 'Start time as HH:MM (venue time), or +300 for five minutes from the take.',
        fields: [
            { key: 'label', label: 'Label', type: 'text', default: 'Start in', i18n: { esp: 'Salida en', por: 'Largada em', pol: 'Start za', fra: 'Départ dans', ger: 'Start in', ita: 'Partenza tra' } },
            { key: 'start', label: 'Start (HH:MM or +seconds)', type: 'text', default: '+300' },
        ],
        sources: [],
        elements: [
            el('rect', { name: 'Box', x: 60, y: 56, w: 320, h: 96, fill: grad(CORAL, '#FF8A3D', 90), radius: 8, in: anim('wipe', { dir: 'right', dur: 500, ease: 'expo' }), out: anim('wipe', { dir: 'left', dur: 300, ease: 'in', delay: 100 }) }),
            el('text', { name: 'Label', x: 84, y: 64, w: 280, h: 30, text: '{{label|upper}}', size: 20, weight: 800, spacing: 2, in: anim('fade', { delay: 250, dur: 300 }), out: anim('fade', { dur: 150 }) }),
            el('clock', { name: 'Countdown', x: 84, y: 92, w: 280, h: 54, size: 46, weight: 900, align: 'left', clock: 'countdown', clockFormat: 'mm:ss', target: '{{start}}', in: anim('slideFade', { dir: 'up', dist: 20, delay: 300, dur: 400 }), out: anim('fade', { dur: 150 }) }),
        ],
        timing: { in: 700, out: 400 },
    };
    const small = { in: none, out: none };
    const race = {
        id: 'starter-race-board', name: 'Live race board', category: 'Tracking', width: 1920, height: 1080, layer: 4, duration: 0, replace: 'sequential',
        notes: 'The race shown in Tracking GFX, live: places, flags and the gap to the leader. Nothing to fill in.',
        fields: [],
        sources: [{ key: 'race', kind: 'sheet', sheet: 'Tracking race' }, { key: 'rows', kind: 'sheet', sheet: 'Tracking board', many: true }],
        elements: [
            el('rect', { name: 'Header', x: 60, y: 60, w: 420, h: 60, fill: grad(NAVY, NAVY2), radius: 6, in: anim('wipe', { dir: 'right', dur: 500, ease: 'expo' }), out: anim('fade', { dur: 250, delay: 150 }) }),
            el('text', { name: 'Group and race', x: 80, y: 60, w: 270, h: 60, text: '{{race.Group|upper}}{{race.Race no|prefix:" · RACE "}}', size: 24, weight: 800, in: anim('fade', { delay: 250, dur: 300 }), out: anim('fade', { dur: 150 }) }),
            el('text', { name: 'Leg', x: 350, y: 60, w: 112, h: 60, text: '{{race.Leg|prefix:"LEG "}}', size: 22, weight: 800, color: LIME, align: 'right', in: anim('fade', { delay: 300, dur: 300 }), out: anim('fade', { dur: 150 }) }),
            el('list', {
                name: 'Boats', x: 60, y: 126, w: 420, h: 500, source: 'rows', max: 8, gap: 4, vertical: true, rowSize: 56,
                in: anim('slideFade', { dir: 'right', dist: 40, delay: 200, dur: 400, stagger: 60 }), out: anim('fade', { dur: 220, ease: 'in', stagger: 25 }),
                children: [
                    el('rect', { name: 'Row', x: 0, y: 0, w: 420, h: 56, fill: solid('rgba(26,33,96,.92)'), radius: 6, ...small }),
                    el('text', { name: 'Place', x: 0, y: 0, w: 56, h: 56, text: '{{row.Place}}', size: 28, weight: 900, color: LIME, align: 'center', ...small, change: { preset: 'flip', dur: 400 } }),
                    el('image', { name: 'Flag', x: 60, y: 12, w: 48, h: 32, src: '{{row.Flag}}', objectFit: 'cover', radius: 3, ...small }),
                    el('text', { name: 'Team', x: 122, y: 0, w: 130, h: 56, text: '{{row.Code}}', size: 28, weight: 800, ...small }),
                    el('text', { name: 'Gap', x: 250, y: 0, w: 156, h: 56, text: '{{row.Gap}}', size: 26, weight: 700, align: 'right', ...small, change: { preset: 'none', dur: 0 } }),
                ],
            }),
        ],
        timing: { in: 1020, out: 450 },
    };
    const raceClock = {
        id: 'starter-race-clock', name: 'Race clock', category: 'Tracking', width: 1920, height: 1080, layer: 10, duration: 0, replace: 'sequential',
        notes: 'Counts to the start of the race shown in Tracking GFX, then the race time. It stops at the end by itself.',
        fields: [],
        sources: [{ key: 'race', kind: 'sheet', sheet: 'Tracking race' }],
        elements: [
            el('rect', { name: 'Box', x: 1600, y: 920, w: 260, h: 96, fill: solid('rgba(26,33,96,.92)'), radius: 8, in: anim('slideFade', { dir: 'left', dist: 40, dur: 450, ease: 'expo' }), out: anim('slideFade', { dir: 'right', dist: 40, dur: 300, ease: 'in' }) }),
            el('text', { name: 'Label', x: 1600, y: 928, w: 260, h: 28, text: '{{race.Clock label}}', size: 18, weight: 700, color: LIME, align: 'center', spacing: 2, in: anim('fade', { delay: 250, dur: 300 }), out: anim('fade', { dur: 150 }) }),
            el('clock', { name: 'Clock', x: 1600, y: 954, w: 260, h: 54, size: 44, weight: 800, align: 'center', clock: 'race', clockFormat: '', target: '{{race.Start}}', showIf: '!{{race.Final time}}', in: anim('fade', { delay: 200, dur: 300 }), out: anim('fade', { dur: 150 }) }),
            el('text', { name: 'Final time', x: 1600, y: 954, w: 260, h: 54, text: '{{race.Final time}}', size: 44, weight: 800, align: 'center', showIf: '{{race.Final time}}', in: anim('fade', { delay: 200, dur: 300 }), out: anim('fade', { dur: 150 }) }),
        ],
        timing: { in: 600, out: 300 },
    };
    return [lt, comms, results, ticker, clock, countdown, race, raceClock];
}
export function starterPlaylist() {
    return {
        id: 'starter-show', name: 'Show', mode: 'manual', loop: false,
        items: [
            { id: 'i1', templateId: 'starter-lower-third', name: 'Commentator', values: { name: 'Name SURNAME', role: 'Commentator', team: '' }, layer: null, duration: null, hotkey: 'F1' },
            { id: 'i2', templateId: 'starter-results', name: 'Results Group A', values: { group: 'Group A', title: 'Results' }, layer: null, duration: null, hotkey: 'F2' },
            { id: 'i3', templateId: 'starter-ticker', name: 'Ticker', values: {}, layer: null, duration: null, hotkey: 'F3' },
            { id: 'i4', templateId: 'starter-clock', name: 'Clock', values: { label: 'SSL GOLD CUP' }, layer: null, duration: null, hotkey: 'F4' },
            { id: 'i5', templateId: 'starter-countdown', name: 'Start in 5 minutes', values: { label: 'Start in', start: '+300' }, layer: null, duration: null, hotkey: 'F5' },
            { id: 'i6', templateId: 'starter-race-board', name: 'Live race board', values: {}, layer: null, duration: null, hotkey: 'F6' },
            { id: 'i7', templateId: 'starter-race-clock', name: 'Race clock', values: {}, layer: null, duration: null, hotkey: 'F7' },
        ],
    };
}
