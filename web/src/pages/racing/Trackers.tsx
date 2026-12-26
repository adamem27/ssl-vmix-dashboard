// The trackers themselves: number, SIM card, state and what else is good to know about each.
import { useState } from 'react';
import { api } from '../../api';
import { Button, cx, Empty, ErrorBox, Field, Loading, Modal, useConfirm, useToast } from '../../components/ui';
import { Icon, Menu, Pill, PillTone, Search } from '../../components/kit';
import { InlineText, TrackerDot } from './EventPages';
import { Overview, trackerFresh, useAct } from './data';
import { ProfileDialog, ProfileText, useTrackerDetails } from './TrackerProfile';
import { imeiProblem, readTrackers, sameSim, TrackerDetail, TrackerFields, TrackerState, writeTrackers } from './trackerList';

const STATE: Record<TrackerState, [string, PillTone]> = { ok: ['Working', 'green'], repair: ['In repair', 'amber'], lost: ['Lost', 'grey'] };
const DAY = 86400_000, SOON = 14;
/** Days left of the SIM card, today counted; below zero = over. */
const left = (d: string | null) => (d ? Math.round((Date.parse(d) - Date.parse(new Date().toLocaleDateString('en-CA'))) / DAY) : null);
const day = (d: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(Date.parse(d));
const swapped = (t: TrackerDetail) => !!t.iccid && !!t.iccidSeen && !sameSim(t.iccid, t.iccidSeen);

export function TrackerList({ ov }: { ov: Overview }) {
  const act = useAct(), toast = useToast();
  const q = useTrackerDetails(), [profile, setProfile] = useState<number | 'many' | null>(null);
  const [find, setFind] = useState(''), [open, setOpen] = useState<number | 'new' | null>(null), [paste, setPaste] = useState(false);
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} onRetry={() => q.refetch()} />;
  const all = q.data ?? [], byId = new Map(ov.trackers.map((t) => [t.id, t])), words = find.toLowerCase().split(/\s+/).filter(Boolean);
  const list = all.filter((t) => words.every((w) => `${t.label} ${t.key} ${t.phone} ${t.iccid} ${t.iccidSeen ?? ''} ${t.operator} ${t.serial} ${t.notes} ${byId.get(t.id)?.team?.code ?? ''} ${byId.get(t.id)?.mark ?? ''}`.toLowerCase().includes(w)));
  const shown = all.find((t) => t.id === open);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" className="!h-8 !py-0" onClick={() => setOpen('new')}><Icon name="plus" size={15} />Add tracker</Button>
        <Button className="!h-8 !py-0" onClick={() => setPaste(true)}>Paste a list</Button>
        <Button className="!h-8 !py-0" disabled={!all.length} onClick={() => setProfile('many')}>Set profile</Button>
        <span className="text-sm text-ink-500">A tracker that sends data appears here by itself.</span>
        <span className="ml-auto flex items-center gap-2"><Search value={find} onChange={setFind} placeholder="Number, IMEI, phone" />
          <Menu items={[{ label: 'Copy the list for Excel', hint: `${all.length}`, disabled: !all.length, onClick: () => void navigator.clipboard?.writeText(writeTrackers(all)).then(() => toast.ok('Copied, with SIM data and PINs.'), () => toast.error('The browser did not allow copying.')) }]} width={260} /></span>
      </div>
      {!all.length ? <Empty title="No trackers yet">Add one by its IMEI, or paste the whole list from Excel.</Empty> : (
        <div className="card overflow-x-auto"><table className="tbl min-w-[1020px] table-fixed">
          <colgroup><col className="w-28" /><col className="w-28" /><col className="w-28" /><col className="w-32" /><col className="w-36" /><col className="w-40" /><col className="w-36" /><col className="w-44" /><col /></colgroup>
          <thead><tr><th>Our number</th><th>State</th><th>On</th><th>Signal</th><th title="How often it takes and sends positions">Profile</th><th>Phone</th><th>SIM valid until</th><th>IMEI</th><th>Note</th></tr></thead>
          <tbody>{list.map((t) => {
            const now = byId.get(t.id), on = now?.team?.code ?? now?.mark, n = left(t.validUntil), [word, tone] = STATE[t.state];
            return (
              <tr key={t.id} className="cursor-pointer" onClick={() => setOpen(t.id)}>
                <td onClick={(e) => e.stopPropagation()}><InlineText value={t.label} placeholder="Add" onSave={(v) => act(() => api.patch(`/api/racing/trackers/${t.id}`, { label: v }))} className="font-medium text-ink-50" /></td>
                <td><Pill tone={tone}>{word}</Pill></td>
                <td className={cx('truncate', on && t.state !== 'ok' && 'text-amber-300')} title={on && t.state !== 'ok' ? 'This tracker is not working: give the boat or buoy another one' : undefined}>{on ?? <span className="text-ink-500">Free</span>}</td>
                <td><TrackerDot t={now} /></td>
                <td className="truncate"><button className="max-w-full truncate hover:underline" onClick={(e) => { e.stopPropagation(); setProfile(t.id); }}><ProfileText t={t} /></button></td>
                <td className="truncate tabular-nums">{t.phone}</td>
                <td className={cx('truncate', swapped(t) || (n != null && n < SOON) ? 'text-amber-300' : 'text-ink-300')}>{swapped(t) ? 'Another card inside' : t.validUntil && (n! < 0 ? `Expired ${day(t.validUntil)}` : day(t.validUntil))}</td>
                <td className="tabular-nums text-ink-400"><button className="hover:text-ink-50 hover:underline" onClick={(e) => { e.stopPropagation(); setOpen(t.id); }}>{t.key}</button></td>
                <td className="truncate text-ink-400" title={t.notes}>{t.notes}</td>
              </tr>
            );
          })}</tbody>
        </table></div>
      )}
      {all.length > 0 && !list.length && <p className="text-sm text-ink-500">No tracker matches.</p>}
      {(open === 'new' || shown) && <TrackerForm key={String(open)} t={shown ?? null} on={shown && (byId.get(shown.id)?.team?.code ?? byId.get(shown.id)?.mark ?? null)} live={!!shown && trackerFresh(byId.get(shown.id))} onClose={() => setOpen(null)} />}
      {profile && <ProfileDialog key={String(profile)} ov={ov} one={profile === 'many' ? undefined : profile} onClose={() => setProfile(null)} />}
      {paste && <PasteList all={all} onClose={() => setPaste(false)} />}
    </div>
  );
}

function TrackerForm({ t, on, live, onClose }: { t: TrackerDetail | null; on?: string | null; live: boolean; onClose: () => void }) {
  const act = useAct(), { ask, dialog } = useConfirm();
  const [f, setF] = useState<TrackerFields & { cmdPassword: string }>({ cmdPassword: t?.cmdPassword ?? '', key: t?.key ?? '', label: t?.label ?? '', phone: t?.phone ?? '', iccid: t?.iccid ?? '', operator: t?.operator ?? '', pin: t?.pin ?? '', validUntil: t?.validUntil ?? '', serial: t?.serial ?? '', state: t?.state ?? 'ok', notes: t?.notes ?? '' });
  const [pin, setPin] = useState(false), odd = f.key.trim() && !t?.heard ? imeiProblem(f.key.trim()) : null, put = (k: keyof TrackerFields | 'cmdPassword') => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = async () => { if (await act(async () => { await (t ? api.patch(`/api/racing/trackers/${t.id}`, f) : api.post('/api/racing/trackers', f)); return true; }, t ? 'Saved.' : 'Tracker added.')) onClose(); };
  return (
    <Modal wide open onClose={onClose} title={t ? `Tracker ${t.label || t.key}` : 'Add tracker'} footer={<>
      {t && !t.heard && <Button variant="ghost" className="mr-auto" onClick={async () => { if (await ask('Delete this tracker?', 'It has never sent any data.', 'Delete') && await act(async () => { await api.del(`/api/racing/trackers/${t.id}`); return true; }, 'Deleted.')) onClose(); }}>Delete…</Button>}
      <Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!f.key.trim()} onClick={() => void save()}>{t ? 'Save' : 'Add tracker'}</Button></>}>
      {dialog}
      <form className="grid gap-6 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (f.key.trim()) void save(); }}>
        <div className="space-y-4">
          <h3 className="font-semibold text-ink-50">Tracker</h3>
          <div className="grid grid-cols-[120px_1fr] gap-3">
            <Field label="Our number" hint="As on its sticker"><input className="input" placeholder="T07" maxLength={40} value={f.label} onChange={put('label')} /></Field>
            <Field label="IMEI" hint={odd ? <span className="text-amber-300">{odd}</span> : t?.heard ? `Has sent data${live ? ', online now' : ''}` : 'On the back of the tracker. The only field it needs to work.'}><input className="input tabular-nums" inputMode="numeric" readOnly={!!t?.heard} maxLength={64} value={f.key} onChange={put('key')} /></Field>
          </div>
          <Field label="State" hint={f.state !== 'ok' ? (on ? `It is still on ${on}. Give ${on} another tracker.` : 'Not offered for boats and buoys.') : undefined}>
            <span role="radiogroup" aria-label="State" className="inline-flex rounded-md border border-ink-700 p-0.5">{(Object.keys(STATE) as TrackerState[]).map((s) => <button key={s} type="button" role="radio" aria-checked={f.state === s} onClick={() => setF({ ...f, state: s })} className={cx('h-7 rounded px-3 text-sm font-medium', f.state === s ? 'bg-accent-500 text-white' : 'text-ink-300 hover:bg-ink-800')}>{STATE[s][0]}</button>)}</span>
          </Field>
          <Field label={`Serial number${t?.model ? ` (${t.model})` : ''}`} hint="Only for warranty and service"><input className="input" maxLength={60} value={f.serial} onChange={put('serial')} /></Field>
          <Field label="Tracker password" hint="For setting its profile. Empty: the factory one."><input className="input" autoComplete="off" maxLength={20} value={f.cmdPassword} onChange={put('cmdPassword')} /></Field>
          <Field label="Note"><textarea className="input min-h-[64px]" maxLength={1000} placeholder="e.g. weak battery" value={f.notes} onChange={put('notes')} /></Field>
        </div>
        <div className="space-y-4">
          <h3 className="font-semibold text-ink-50">SIM card</h3>
          <Field label="Phone number" hint="For setting the tracker up by SMS"><input className="input tabular-nums" type="tel" placeholder="+48 600 100 200" value={f.phone} onChange={put('phone')} /></Field>
          <Field label="Card number (ICCID)" hint={t?.iccidSeen ? (!f.iccid ? <>The tracker reports {t.iccidSeen}</> : !sameSim(f.iccid.replace(/\D/g, ''), t.iccidSeen) ? <span className="text-amber-300">The tracker reports another card: {t.iccidSeen}. <button type="button" className="underline" onClick={() => setF({ ...f, iccid: t.iccidSeen! })}>Use this number</button></span> : 'The same as the tracker reports') : 'Printed on the card. Some trackers report it themselves.'}>
            <input className="input tabular-nums" placeholder={t?.iccidSeen ?? ''} value={f.iccid} onChange={put('iccid')} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Operator"><input className="input" maxLength={60} value={f.operator} onChange={put('operator')} /></Field>
            <Field label="Valid until" hint="Card or data plan"><input className="input tabular-nums" type="date" value={f.validUntil} onChange={put('validUntil')} /></Field>
          </div>
          <Field label="PIN"><span className="flex gap-2"><input className="input !w-32 tabular-nums" type={pin ? 'text' : 'password'} autoComplete="new-password" inputMode="numeric" maxLength={8} value={f.pin} onChange={put('pin')} /><Button type="button" variant="ghost" onClick={() => setPin(!pin)}>{pin ? 'Hide' : 'Show'}</Button></span></Field>
        </div>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

function PasteList({ all, onClose }: { all: TrackerDetail[]; onClose: () => void }) {
  const act = useAct(), [text, setText] = useState(''), rows = readTrackers(text), known = new Set(all.map((t) => t.key)), bad = rows.filter((r) => !r.key).length;
  const save = async () => { const r: any = await act(() => api.post('/api/racing/trackers/import', { rows }), `${rows.length} ${rows.length === 1 ? 'tracker' : 'trackers'} saved.`); if (r) onClose(); };
  return (
    <Modal wide open onClose={onClose} title="Paste a list of trackers" footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!rows.length || bad > 0} onClick={() => void save()}>{rows.length ? `Save ${rows.length} ${rows.length === 1 ? 'tracker' : 'trackers'}` : 'Save'}</Button></>}>
      <div className="space-y-4">
        <Field label="Copy the rows from Excel, with the headings" hint="Columns in any order: Our number, IMEI, Phone, SIM card, Operator, PIN, Valid until, Serial number, State, Note. Only the IMEI is needed. Set long numbers to Text in Excel, or it rounds them.">
          <textarea className="input min-h-[140px] whitespace-pre font-mono text-xs" placeholder={'Our number\tIMEI\tPhone\nT01\t490154203237518\t+48600100200'} value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        {rows.length > 0 && (
          <div className="max-h-64 overflow-auto rounded-lg border border-ink-800"><table className="tbl">
            <thead><tr><th>Result</th><th>Our number</th><th>IMEI</th><th>Phone</th><th>SIM card</th><th>Also</th></tr></thead>
            <tbody>{rows.map((r, i) => {
              const odd = r.key ? !known.has(r.key) && imeiProblem(r.key) : 'No IMEI in this row';
              const also = [r.operator, r.pin && 'PIN', r.validUntil, r.serial && 'serial number', r.state && STATE[r.state][0], r.notes && 'note'].filter(Boolean).join(', ');
              return <tr key={i}><td>{odd ? <span className="text-amber-300">{odd}</span> : r.key && known.has(r.key) ? 'Update' : 'New'}</td><td className="font-medium text-ink-50">{r.label}</td><td className="tabular-nums">{r.key}</td><td className="tabular-nums">{r.phone}</td><td className="tabular-nums">{r.iccid}</td><td className="text-ink-400">{also}</td></tr>;
            })}</tbody>
          </table></div>
        )}
      </div>
    </Modal>
  );
}
