# Vansha — collaborative family tree

A web app for building a family tree and sharing it with relatives.

- **Landing page, sign up, sign in**
- **Tree editor**: click a card, add a parent / partner / child / sibling; pan, zoom, search
- **Five views**: tree, sideways, circle, foldable outline, sortable list (the view is kept in the address, `?view=circle`)
- **Sharing**: invite relatives by email into your family space (organization) as **viewer** or **editor**; optional public view-only link
- **Email**: address confirmation, emailed invitations, password reset
- **Assistant**: suggestions and how-to answers for everyone; with a personal OpenAI, Anthropic or OpenRouter key it answers freely and adds people from a sentence
- **Import / export**: `.json`, including FamTreeMaker-style exports with photos
- **Recent changes** log per tree

## Run it locally

Needs Node.js 20 or newer and a running Postgres.

```bash
npm run setup     # installs server and web dependencies
npm run dev       # API on :4000, web app on http://localhost:5173
```

By default the server connects to `postgres://abhinav@127.0.0.1:5433/familytree` and creates the `familytree` database and its tables on first start. To change that, or to add a password, copy `server/.env.example` to `server/.env` and edit `DATABASE_URL`.

Open http://localhost:5173, create an account, then either create a tree or use **Import a tree** on the dashboard.

Production-style run (one process serves API and web app):

```bash
npm run build
JWT_SECRET=$(openssl rand -hex 32) NODE_ENV=production COOKIE_SECURE=false APP_URL=http://localhost:4000 npm start
```

`COOKIE_SECURE=false` is only for trying the production build over plain http on your own machine. Behind HTTPS, leave it out.

Tests: `npm test`. The API tests need Postgres; they use `TEST_DATABASE_URL` (default `postgres://abhinav@127.0.0.1:5433/appdb`), work inside a throwaway schema and drop it afterwards.

## Email

To send through Gmail:

1. Turn on 2-Step Verification for the Google account (app passwords need it).
2. Create an app password at https://myaccount.google.com/apppasswords and copy the 16 letters.
3. Put this in `server/.env`:

   ```
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=465
   SMTP_USER=you@gmail.com
   SMTP_PASS=abcd efgh ijkl mnop
   MAIL_FROM="Vansha <you@gmail.com>"
   ```

4. Run `npm run mail:test -- you@gmail.com`, then restart the server. The log says whether Gmail accepted the sign-in.

Links in emails use `APP_URL`. Until that is a public address, only people on your own computer can open them.

With SMTP configured:

- new accounts get a **confirmation email**; until they confirm they can build trees but cannot invite others
- **invitations are emailed** and only work for the invited address (opening one also confirms that address)
- **Forgot password** sends a one-hour, single-use link and signs out older sessions

Without SMTP the app still runs: emails are printed in the server log, invitation links are shown to the owner for copying, and confirmation is not required.

## AI keys

There is no server-wide AI key. Each person can save one key (OpenAI, Anthropic or OpenRouter) under **AI settings**, and it is used for them in every tree. The owner of a tree can also switch on **Let members use my AI key** for that tree. Who answers, in order:

1. the person's own key
2. the tree owner's key, if the owner shares it for this tree
3. nobody: the assistant stays in guide mode (tips and how-to answers)

Keys are checked with the provider when saved, stored encrypted (AES-256-GCM, `KEY_ENCRYPTION_SECRET`) and never sent back to a browser. Removing a key also ends its sharing. Viewers can ask questions but the assistant cannot change anything for them. The OpenAI side uses the Responses API with `store: false`. OpenRouter passes the tree's names, dates and links on to the maker of the chosen model; which makers may keep data is set in the OpenRouter account.

## Deploy to a server

```bash
bash deploy.sh setup tree.example.com --with-data   # first time, bringing this computer's accounts and trees
bash deploy.sh                                      # every update after that
bash deploy.sh status                               # is it up?
bash deploy.sh logs                                 # follow the app logs
```

The app is built here and sent over SSH to `ubuntu@130.210.118.186` (set `DEPLOY_SERVER` to use another). `setup` saves the domain in `deploy/server.env`, so it is only needed once. The server needs Docker with Compose, nginx, certbot and about 1.5 GB of free disk; the domain must already point to it. On the server it creates:

- `~/vansha` with the app, its settings and generated passwords
- two containers, `vansha-app-1` (reachable only from the server itself, port 4010 or the next free one) and `vansha-db-1` (its own Postgres, reachable only by the app)
- one nginx site named `vansha`, with a certificate from certbot

Mail settings are copied from `server/.env` each time. Saved AI keys are not copied; add them again on the live site. `--with-data` only works while the live database is empty, so it can never overwrite it.

Useful on the server, in `~/vansha`:

```bash
docker compose logs -f app                                                   # what the app is doing
docker compose exec -T db pg_dump -U vansha vansha | gzip > backup.sql.gz    # back up the live data
docker compose down                                                          # stop it (the data stays)
```

## How it is put together

```
server/   Node + Express + TypeScript, Postgres (pg)
  src/app.ts        routes, auth, permissions
  src/trees.ts      people / relationship rules, suggestions
  src/importer.ts   JSON import
  src/assistant.ts  guide mode + AI tool loop
  src/providers.ts  OpenAI, Anthropic and OpenRouter requests
  src/secrets.ts    encryption of saved AI keys
  src/mailer.ts     SMTP sending and email templates
  src/db.ts         connection, schema
web/      React + Vite + TypeScript + Tailwind
  src/lib/layout.ts tree layout algorithm
  src/lib/views.ts  sideways and circle layouts
  src/components/   canvas, person panel, share dialog, assistant
  src/pages/        landing, auth, email pages, dashboard, tree, invite
```

### Roles

| | Viewer | Editor | Owner |
|---|---|---|---|
| See the tree, export | yes | yes | yes |
| Add / edit / delete people and links, rename | | yes | yes |
| Invite, change access, share AI key, public link, delete tree | | | yes |

Signing up creates a family space you own. Accepting an invitation makes you a member of the inviter's family space with the role chosen for that tree.

### How the tree is drawn

A person and their partner sit side by side; their children hang from the point between them. A child recorded under only one parent is still drawn from the couple when that parent has exactly one partner (the stored data is not changed; the assistant offers to record the second parent). Selecting a person highlights their ancestors, descendants and partners.

### Security notes

- Passwords hashed with bcrypt; session is a signed, http-only, same-site cookie; a password reset invalidates older sessions.
- Emailed tokens are single-use and stored only as hashes.
- Every tree route checks the caller's role on the server; non-members get 404.
- Edits to one tree run in a transaction holding that tree's row lock.
- State-changing requests need a custom header (CSRF protection); CORS is not enabled.
- Rate limits on sign-in/sign-up/email endpoints and on the assistant; Helmet security headers with a strict CSP.
- Photos are resized in the browser and stored as data URLs in the database.

### Known limits (things to decide before going live)

- The schema is created with `CREATE TABLE IF NOT EXISTS` at start-up. There is no migration tool yet; add one before changing tables on a live database.
- A child can have at most two recorded parents.
- The AI assistant path is covered by tests against stubbed OpenAI, Anthropic and OpenRouter APIs, not the live ones.
- Use of a shared AI key is rate-limited but has no monthly budget. Set a spending limit in the provider's console.
- Backups of the live database are not automatic yet.

To rename the product, search for "Vansha" in `web/` and set `APP_NAME` for the server.
