import { Link } from 'react-router-dom';
import { ArrowRight, Eye, FileUp, History, Lock, MousePointerClick, Pencil, Share2, Sparkles, Crown } from 'lucide-react';
import { useAuth } from '../auth';
import { Avatar, Logo } from '../components/ui';
import type { Gender } from '../types';

const demo: { name: string; years: string; gender: Gender; x: number; y: number }[] = [
  { name: 'Hari Sharma', years: '1931 – 2004', gender: 'male', x: 70, y: 0 },
  { name: 'Uma Sharma', years: '1936 – 2015', gender: 'female', x: 218, y: 0 },
  { name: 'Gopal Rai', years: 'b. 1958', gender: 'male', x: 0, y: 118 },
  { name: 'Sita Sharma', years: 'b. 1961', gender: 'female', x: 148, y: 118 },
  { name: 'Maya Thapa', years: 'b. 1964', gender: 'female', x: 308, y: 118 },
  { name: 'Anil Rai', years: 'b. 1985', gender: 'male', x: 8, y: 236 },
  { name: 'Asha Rai', years: 'b. 1989', gender: 'female', x: 156, y: 236 },
];
const W = 132;
const H = 56;

function DemoTree() {
  return (
    <div className="relative" style={{ width: 440, height: 292 }} aria-hidden>
      <svg width="440" height="292" className="absolute inset-0">
        <g fill="none" stroke="#B9AB93" strokeWidth="1.6" strokeLinejoin="round">
          <path d="M210 28V90H214V118" />
          <path d="M210 28V90H374V118" />
          <path d="M140 146V208H74V236" />
          <path d="M140 146V208H222V236" />
        </g>
        <g stroke="#D2784F" strokeWidth="2" strokeLinecap="round">
          <path d="M202 28H218" />
          <path d="M132 146H148" />
        </g>
      </svg>
      {demo.map((p, i) => (
        <div key={p.name} className={`absolute flex items-center gap-2 rounded-xl border bg-white px-2 shadow-card ${i === 6 ? 'border-forest-500 ring-2 ring-forest-400' : 'border-sand-200'}`} style={{ left: p.x, top: p.y, width: W, height: H }}>
          <Avatar name={p.name} gender={p.gender} size={32} muted={p.years.includes('–')} />
          <span className="min-w-0">
            <span className="block truncate text-[12px] font-semibold leading-tight">{p.name}</span>
            <span className="block whitespace-nowrap text-[10.5px] leading-tight text-ink-mute">{p.years}</span>
          </span>
        </div>
      ))}
      <div className="absolute flex flex-col items-start gap-1.5" style={{ left: 304, top: 208 }}>
        {['+ Parent', '+ Partner', '+ Child'].map((t) => (
          <span key={t} className="whitespace-nowrap rounded-full border border-forest-100 bg-white px-2.5 py-0.5 text-[11px] font-medium text-forest-700 shadow-card">{t}</span>
        ))}
      </div>
    </div>
  );
}

const features = [
  { icon: MousePointerClick, title: 'Add relatives from any card', text: 'Click a person and choose parent, partner, child or sibling. The link is drawn for you — no dragging lines around.' },
  { icon: Sparkles, title: 'An assistant that guides you', text: 'It points out gaps, such as children with one parent recorded or people not yet connected. With your own OpenAI, Anthropic or OpenRouter key, describe your family in a sentence and it adds them.' },
  { icon: Share2, title: 'Share with the whole family', text: 'Invite relatives by email into your family space. Send a view-only public link to everyone else.' },
  { icon: Lock, title: 'You decide who can change things', text: 'Owners, editors and viewers. Change someone’s access or remove them at any time.' },
  { icon: FileUp, title: 'Bring your existing tree', text: 'Import a .json export, photos included, and carry on where you left off. Export a copy whenever you like.' },
  { icon: History, title: 'See who changed what', text: 'Every addition, edit and invitation is recorded in the tree’s recent changes.' },
];

const steps = [
  { n: '1', title: 'Create your account', text: 'Name, email, password. You get a private family space straight away.' },
  { n: '2', title: 'Start with yourself', text: 'Add one card, then grow outwards: parents above, partner beside, children below.' },
  { n: '3', title: 'Invite your relatives', text: 'Send a link. Make the ones who know the history editors, and let everyone else look.' },
];

const roles = [
  { icon: Crown, name: 'Owner', text: 'Builds the tree, invites people, sets access, can delete the tree.' },
  { icon: Pencil, name: 'Editor', text: 'Adds and updates people, photos and links. Cannot invite or delete the tree.' },
  { icon: Eye, name: 'Viewer', text: 'Explores the tree and reads details. Cannot change anything.' },
];

export function Landing() {
  const { me } = useAuth();
  const signedIn = !!me?.user;
  const cta = signedIn ? { to: '/app', label: 'Open my trees' } : { to: '/signup', label: 'Start your tree' };

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-sand-200/70 bg-paper/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-3.5">
          <Logo />
          <nav className="flex items-center gap-1 text-sm">
            <a href="#features" className="btn-ghost hidden sm:inline-flex">Features</a>
            <a href="#how" className="btn-ghost hidden sm:inline-flex">How it works</a>
            {!signedIn && <Link to="/login" className="btn-ghost">Sign in</Link>}
            <Link to={cta.to} className="btn-primary ml-1">{signedIn ? cta.label : 'Get started'}</Link>
          </nav>
        </div>
      </header>

      <main>
        <section className="mx-auto grid max-w-6xl items-center gap-12 px-6 pb-20 pt-16 lg:grid-cols-[1fr_1.05fr] lg:pt-24">
          <div>
            <p className="badge bg-forest-50 text-forest-700">Family trees, built together</p>
            <h1 className="mt-5 text-5xl font-semibold leading-[1.05] sm:text-6xl">
              Your family’s story, on <span className="italic text-forest-500">one page</span>.
            </h1>
            <p className="mt-6 max-w-xl text-lg text-ink-soft">
              Vansha is the simple way to build a family tree and share it with the people in it. Start with yourself, add relatives in two clicks, and invite the family to fill in the rest.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link to={cta.to} className="btn-primary !px-6 !py-3 !text-base">{cta.label} <ArrowRight size={18} /></Link>
              <a href="#how" className="btn-ghost !px-4 !py-3 !text-base">See how it works</a>
            </div>
            <p className="mt-4 text-sm text-ink-mute">No card needed. Import an existing tree in one step.</p>
          </div>
          <div className="relative">
            <div className="absolute -inset-4 -z-10 rounded-[2rem] bg-gradient-to-br from-forest-100/70 via-transparent to-clay-100/70 blur-2xl" aria-hidden />
            <div className="overflow-hidden rounded-2xl border border-sand-200 bg-white shadow-pop">
              <div className="flex items-center gap-3 border-b border-sand-200 px-4 py-2.5">
                <span className="flex gap-1.5" aria-hidden>
                  <i className="h-2.5 w-2.5 rounded-full bg-sand-300" /><i className="h-2.5 w-2.5 rounded-full bg-sand-300" /><i className="h-2.5 w-2.5 rounded-full bg-sand-300" />
                </span>
                <span className="font-display text-sm font-semibold">Sharma family tree</span>
                <span className="badge bg-forest-100 text-forest-700">Owner</span>
                <span className="ml-auto hidden items-center gap-1.5 rounded-md bg-forest-500 px-2.5 py-1 text-[11px] font-medium text-white sm:flex"><Share2 size={11} /> Share</span>
              </div>
              <div className="canvas-grid flex justify-center px-4 py-8 sm:py-10">
                <div className="h-[176px] w-[264px] sm:h-[292px] sm:w-[440px]">
                  <div className="origin-top-left scale-[0.6] sm:scale-100">
                    <DemoTree />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id="features" className="border-y border-sand-200 bg-white">
          <div className="mx-auto max-w-6xl px-6 py-20">
            <h2 className="max-w-2xl text-4xl font-semibold">Everything a family needs, nothing it doesn’t.</h2>
            <div className="mt-12 grid gap-x-10 gap-y-12 sm:grid-cols-2 lg:grid-cols-3">
              {features.map((f) => (
                <div key={f.title}>
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-forest-50 text-forest-600"><f.icon size={20} /></span>
                  <h3 className="mt-4 text-xl font-semibold">{f.title}</h3>
                  <p className="mt-2 text-sm text-ink-soft">{f.text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="how" className="mx-auto max-w-6xl px-6 py-20">
          <h2 className="text-4xl font-semibold">From sign-up to a shared tree in three steps</h2>
          <ol className="mt-12 grid gap-6 md:grid-cols-3">
            {steps.map((s) => (
              <li key={s.n} className="card p-7">
                <span className="font-display text-5xl font-semibold text-clay-400">{s.n}</span>
                <h3 className="mt-4 text-xl font-semibold">{s.title}</h3>
                <p className="mt-2 text-sm text-ink-soft">{s.text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="border-t border-sand-200 bg-white">
          <div className="mx-auto grid max-w-6xl items-center gap-12 px-6 py-20 lg:grid-cols-2">
            <div>
              <p className="badge bg-clay-50 text-clay-600">Assistant</p>
              <h2 className="mt-4 text-4xl font-semibold">It notices what is missing, so you don’t have to.</h2>
              <p className="mt-4 text-ink-soft">
                Open the assistant in any tree. It lists people who are not connected yet, children with only one parent recorded and names that appear twice, and fixes the simple ones in a click. Add an OpenAI, Anthropic or OpenRouter key and you can type “my father is Hari, born 1955” and it adds him.
              </p>
            </div>
            <div className="mx-auto w-full max-w-md space-y-3 rounded-2xl border border-sand-200 bg-paper p-5 shadow-card" aria-hidden>
              <div className="rounded-xl border border-sand-200 bg-white p-3.5">
                <p className="flex items-start gap-2 text-sm font-medium"><Sparkles size={15} className="mt-0.5 shrink-0 text-clay-500" />Is Uma also a parent?</p>
                <p className="mt-1 pl-[23px] text-xs text-ink-soft">3 children of Hari have only one parent recorded. Uma is Hari’s partner.</p>
                <p className="mt-2 pl-[23px] text-xs font-medium text-forest-600">Show on tree · Yes, link them</p>
              </div>
              <div className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-forest-500 px-3.5 py-2 text-sm text-white">Add my grandmother Uma, born 1936</div>
              <div className="w-fit max-w-[85%] rounded-2xl rounded-bl-md bg-white px-3.5 py-2 text-sm shadow-card">Done. Uma Sharma (b. 1936) is now linked as Sita’s mother.</div>
            </div>
          </div>
        </section>

        <section className="bg-forest-700 text-paper">
          <div className="mx-auto grid max-w-6xl gap-12 px-6 py-20 lg:grid-cols-[1fr_1.2fr]">
            <div>
              <h2 className="text-4xl font-semibold">One family space. Clear roles.</h2>
              <p className="mt-4 text-forest-100">Everyone you invite joins your family space. For each tree you choose who may edit and who may only look.</p>
            </div>
            <ul className="space-y-3">
              {roles.map((r) => (
                <li key={r.name} className="flex items-start gap-4 rounded-2xl bg-forest-600/60 p-5">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-paper text-forest-600"><r.icon size={18} /></span>
                  <div>
                    <h3 className="font-sans text-base font-semibold tracking-normal">{r.name}</h3>
                    <p className="mt-0.5 text-sm text-forest-100">{r.text}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="mx-auto max-w-3xl px-6 py-24 text-center">
          <h2 className="text-4xl font-semibold sm:text-5xl">Start with one name.</h2>
          <p className="mx-auto mt-4 max-w-xl text-lg text-ink-soft">The rest of the family will help with the others.</p>
          <Link to={cta.to} className="btn-primary mt-8 !px-7 !py-3 !text-base">{cta.label} <ArrowRight size={18} /></Link>
        </section>
      </main>

      <footer className="border-t border-sand-200">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-8 text-sm text-ink-mute">
          <Logo />
          <p>© {new Date().getFullYear()} Vansha. Your family’s data stays yours — export it any time.</p>
        </div>
      </footer>
    </div>
  );
}
