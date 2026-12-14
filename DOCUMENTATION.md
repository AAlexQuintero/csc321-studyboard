# How Studyboard works

The frontend uses HTML and CSS for the layout and JavaScript for the forms and dashboard. The Node server handles sign-in and assignment changes. SQLite saves the accounts, sessions, and assignments so they’re still there if the server restarts.

## Where everything is

| File | What it does |
|---|---|
| `server.mjs` | Starts the server, checks requests, and reads or updates SQLite. |
| `public/index.html` | Holds the sign-in screen, dashboard, and assignment dialogs. |
| `public/app.js` | Sends API requests, updates the dashboard, and handles filters and CSV export. |
| `public/style.css` | Handles the layout, colors, focus styles, and smaller screens. |

## API

| Method | Route | What it does |
|---|---|---|
| GET | `/api/session` | Checks whether the browser is signed in. |
| POST | `/api/register` | Creates an account and signs in. |
| POST | `/api/login` | Checks the password and starts a session. |
| POST | `/api/logout` | Ends the current session. |
| GET | `/api/tasks` | Loads assignments for the signed-in account. |
| POST | `/api/tasks` | Saves a new assignment. |
| PUT | `/api/tasks/:id` | Updates the title, course, date, priority, and notes. |
| PATCH | `/api/tasks/:id` | Sets the completion status. |
| DELETE | `/api/tasks/:id` | Deletes an assignment. |

## How accounts and assignments stay private

- Passwords are salted and hashed with scrypt. Login and registration attempts are limited.
- The session cookie is HTTP-only and SameSite Strict. The database stores a hash of the token and the expiration date. Signing out deletes the current session.
- Every assignment query uses the signed-in user's ID. The server uses parameters for user values in SQLite queries.
- The server checks text lengths, dates, priorities, and completion status. The browser displays assignment text with `textContent`.
- Changes require a custom request header. The app serves its scripts and styles from the same origin and uses a Content Security Policy.

## Quick demo

1. Create an account and add two assignments with different courses and priorities.
2. Edit one, complete it, and switch the status filter to **Completed**. Reopen it and clear the filters.
3. Search by a word in the notes, then try the course filter and priority sort.
4. Export the CSV and confirm both assignments are in it. Delete one and refresh to check that the other is still saved.
5. Sign out and try a second account to see that each account starts with its own board.

## Running behind HTTPS

Set `SECURE_COOKIE=1` behind an HTTPS reverse proxy and put `DATA_DIR` on a persistent volume. `HOST` and `PORT` let you choose where Node listens. The default is `127.0.0.1:3000`. If all requests come through one proxy, use that proxy to enforce per-client rate limits because the app's built-in limit uses the direct connection's IP.
