import { useRef, useState, type FormEvent } from 'react';
import { Camera, ChevronDown } from 'lucide-react';
import { fileToAvatar } from '../lib/photo';
import { errorText } from '../api';
import { fullName, type Gender, type Person, type PersonDraft } from '../types';
import { Avatar, ErrorNote } from './ui';

interface Props {
  initial: PersonDraft;
  submitLabel: string;
  /** when adding a child: partners who could be the other parent */
  otherParentChoices?: Person[];
  onSubmit: (draft: PersonDraft, otherParentId?: string) => Promise<void>;
  onCancel: () => void;
}

const genders: { value: Gender; label: string }[] = [
  { value: 'female', label: 'Female' },
  { value: 'male', label: 'Male' },
  { value: 'other', label: 'Other' },
  { value: 'unknown', label: 'Not set' },
];

export function PersonForm({ initial, submitLabel, otherParentChoices, onSubmit, onCancel }: Props) {
  const [d, setD] = useState<PersonDraft>(initial);
  const [otherParent, setOtherParent] = useState(otherParentChoices?.[0]?.id ?? '');
  const hasExtra = !!(initial.birthPlace || initial.occupation || initial.notes || initial.deathDate || !initial.isLiving);
  const [more, setMore] = useState(hasExtra);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const set = <K extends keyof PersonDraft>(k: K, v: PersonDraft[K]) => setD((x) => ({ ...x, [k]: v }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!d.firstName.trim()) return setError('Enter a first name');
    setBusy(true);
    setError('');
    try {
      await onSubmit({ ...d, deathDate: d.isLiving ? '' : d.deathDate }, otherParent || undefined);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  const pickPhoto = async (file?: File) => {
    if (!file) return;
    try {
      set('photo', await fileToAvatar(file));
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <div className="flex items-center gap-4">
        <button type="button" onClick={() => fileRef.current?.click()} className="group relative shrink-0 rounded-full" aria-label={d.photo ? 'Change photo' : 'Add a photo'}>
          <Avatar name={fullName(d)} photo={d.photo} gender={d.gender} size={64} />
          <span className="absolute -bottom-1 -right-1 rounded-full border border-sand-200 bg-white p-1.5 text-ink-soft shadow-card group-hover:text-forest-500">
            <Camera size={13} />
          </span>
        </button>
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => void pickPhoto(e.target.files?.[0])} />
        <div className="grid min-w-0 flex-1 grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3">
          <div>
            <label className="label" htmlFor="pf-first">First name</label>
            <input id="pf-first" className="input" value={d.firstName} onChange={(e) => set('firstName', e.target.value)} maxLength={80} autoComplete="off" />
          </div>
          <div>
            <label className="label" htmlFor="pf-last">Family name</label>
            <input id="pf-last" className="input" value={d.lastName} onChange={(e) => set('lastName', e.target.value)} maxLength={80} autoComplete="off" />
          </div>
        </div>
      </div>
      {d.photo && (
        <button type="button" className="-mt-2 py-1 text-xs text-ink-mute underline hover:text-clay-600" onClick={() => set('photo', '')}>
          Remove photo
        </button>
      )}

      <div>
        <span className="label">Gender</span>
        <div className="grid grid-cols-4 gap-1 rounded-lg bg-sand-100 p-1" role="radiogroup" aria-label="Gender">
          {genders.map((g) => (
            <button
              key={g.value}
              type="button"
              role="radio"
              aria-checked={d.gender === g.value}
              onClick={() => set('gender', g.value)}
              className={`rounded-md px-1 py-2.5 text-xs font-medium transition-colors sm:px-2 sm:py-1.5 ${d.gender === g.value ? 'bg-white text-ink shadow-card' : 'text-ink-soft hover:text-ink'}`}
            >
              {g.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label" htmlFor="pf-birth">Born</label>
          <input id="pf-birth" className="input" value={d.birthDate} onChange={(e) => set('birthDate', e.target.value)} placeholder="1962 or 1962-04-18" maxLength={40} />
        </div>
        <div className="flex items-end pb-2">
          <label className="flex cursor-pointer items-center gap-2 text-sm text-ink-soft">
            <input type="checkbox" className="h-5 w-5 shrink-0 sm:h-4 sm:w-4 rounded border-sand-300 accent-forest-500" checked={!d.isLiving} onChange={(e) => { set('isLiving', !e.target.checked); if (e.target.checked) setMore(true); }} />
            Has passed away
          </label>
        </div>
      </div>

      {otherParentChoices && otherParentChoices.length > 0 && (
        <div>
          <label className="label" htmlFor="pf-other">Other parent</label>
          <select id="pf-other" className="input" value={otherParent} onChange={(e) => setOtherParent(e.target.value)}>
            {otherParentChoices.map((p) => (
              <option key={p.id} value={p.id}>{fullName(p)}</option>
            ))}
            <option value="">Not recorded</option>
          </select>
        </div>
      )}

      <button type="button" onClick={() => setMore((m) => !m)} className="flex items-center gap-1 py-1 text-xs font-medium text-forest-600 hover:text-forest-700" aria-expanded={more}>
        <ChevronDown size={14} className={`transition-transform ${more ? 'rotate-180' : ''}`} /> {more ? 'Fewer details' : 'More details'}
      </button>
      {more && (
        <div className="space-y-3">
          {!d.isLiving && (
            <div>
              <label className="label" htmlFor="pf-death">Died</label>
              <input id="pf-death" className="input" value={d.deathDate} onChange={(e) => set('deathDate', e.target.value)} placeholder="Year or date" maxLength={40} />
            </div>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="pf-place">Birthplace</label>
              <input id="pf-place" className="input" value={d.birthPlace} onChange={(e) => set('birthPlace', e.target.value)} maxLength={120} />
            </div>
            <div>
              <label className="label" htmlFor="pf-occ">Occupation</label>
              <input id="pf-occ" className="input" value={d.occupation} onChange={(e) => set('occupation', e.target.value)} maxLength={120} />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="pf-notes">Notes and stories</label>
            <textarea id="pf-notes" className="input min-h-[84px]" value={d.notes} onChange={(e) => set('notes', e.target.value)} maxLength={4000} />
          </div>
        </div>
      )}

      <ErrorNote>{error}</ErrorNote>
      <div className="flex gap-2 pt-1 sm:justify-end">
        <button type="button" className="btn-ghost max-sm:flex-1 max-sm:!py-2.5" onClick={onCancel}>Cancel</button>
        <button type="submit" className="btn-primary max-sm:flex-[2] max-sm:!py-2.5" disabled={busy}>{busy ? 'Saving…' : submitLabel}</button>
      </div>
    </form>
  );
}
