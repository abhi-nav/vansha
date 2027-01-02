import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { Check, X } from 'lucide-react';
import type { Gender, Role } from '../types';

export function Logo({ to = '/', light = false }: { to?: string; light?: boolean }) {
  return (
    <Link to={to} className="inline-flex items-center gap-2.5" aria-label="Vansha home">
      <svg viewBox="0 0 32 32" className="h-8 w-8" aria-hidden>
        <rect width="32" height="32" rx="8" fill={light ? '#FAF7F2' : '#236650'} />
        <g fill="none" stroke={light ? '#236650' : '#FAF7F2'} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M16 9v6M16 15H9v5M16 15h7v5" />
        </g>
        <circle cx="16" cy="8" r="2.6" fill={light ? '#236650' : '#FAF7F2'} />
        <circle cx="9" cy="22" r="2.6" fill={light ? '#BE5F37' : '#F5DCCD'} />
        <circle cx="23" cy="22" r="2.6" fill={light ? '#BE5F37' : '#F5DCCD'} />
      </svg>
      <span className={`font-display text-xl font-semibold ${light ? 'text-paper' : 'text-ink'}`}>Vansha</span>
    </Link>
  );
}

const tone: Record<Gender, string> = {
  male: 'bg-sky-100 text-sky-500',
  female: 'bg-clay-100 text-clay-600',
  other: 'bg-forest-100 text-forest-600',
  unknown: 'bg-sand-200 text-ink-soft',
};

export function Avatar({ name, photo, gender = 'unknown', size = 40, muted = false }: { name: string; photo?: string; gender?: Gender; size?: number; muted?: boolean }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('');
  const style = { width: size, height: size, fontSize: Math.max(11, size * 0.36) };
  if (photo) return <img src={photo} alt="" style={style} className={`shrink-0 rounded-full object-cover ${muted ? 'grayscale' : ''}`} draggable={false} />;
  return (
    <span style={style} className={`inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold ${tone[gender]} ${muted ? 'opacity-70' : ''}`} aria-hidden>
      {initials || '?'}
    </span>
  );
}

export function RoleBadge({ role }: { role: Role | 'member' }) {
  const cls = role === 'owner' ? 'bg-forest-100 text-forest-700' : role === 'editor' ? 'bg-clay-100 text-clay-600' : 'bg-sand-200 text-ink-soft';
  return <span className={`badge ${cls} capitalize`}>{role}</span>;
}

export function Modal({ title, onClose, children, wide = false }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('input, textarea, select, button:not([data-close])')?.focus();
    return () => {
      window.removeEventListener('keydown', onKey);
      prev?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // drawn at the top of the page, so a dialog opened from a side panel still covers everything
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink/40 p-2 sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} className={`animate-pop my-2 w-full sm:my-8 ${wide ? 'max-w-2xl' : 'max-w-md'} rounded-2xl bg-white shadow-pop`}>
        <div className="flex items-center justify-between gap-3 border-b border-sand-200 px-4 py-3 sm:px-6 sm:py-4">
          <h2 className="min-w-0 truncate text-lg font-semibold">{title}</h2>
          <button data-close onClick={onClose} className="shrink-0 rounded-lg p-2.5 sm:p-1.5 text-ink-mute hover:bg-sand-100 hover:text-ink" aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="px-4 py-4 sm:px-6 sm:py-5">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-3 py-16 text-sm text-ink-mute" role="status">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-sand-300 border-t-forest-500" />
      {label}…
    </div>
  );
}

export function ErrorNote({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="rounded-lg border border-clay-100 bg-clay-50 px-3 py-2 text-sm text-clay-600">
      {children}
    </p>
  );
}

// ---- toasts ----
interface Toast {
  id: number;
  text: string;
  kind: 'ok' | 'error';
}
const ToastCtx = createContext<(text: string, kind?: 'ok' | 'error') => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, kind: 'ok' | 'error' = 'ok') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 6000 : 3200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-5 left-1/2 z-[60] flex -translate-x-1/2 flex-col items-center gap-2" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`animate-pop pointer-events-auto flex items-center gap-2 rounded-full px-4 py-2 text-sm shadow-pop ${t.kind === 'ok' ? 'bg-ink text-paper' : 'bg-clay-600 text-white'}`}>
            {t.kind === 'ok' && <Check size={15} />}
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
