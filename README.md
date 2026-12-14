# Trace

**Trace** is a progressive web app that works like an alarm clock with a sense of place. Instead of ringing at a set time, you create anchors on a map, each with a radius, and Trace alerts you when you arrive at or leave that area. Each anchor can carry its own checklist, so the reminder shows up at the moment it matters.

## Features
- Anchors with an adjustable radius, shown live on the map
- "On leave" and "on arrive" trigger modes
- Per-anchor checklists, with optional photos or icons
- Scheduling by date, recurring weekdays, validity period and time window
- Alert preview before saving, plus notification sounds
- Event history (departures, arrivals, returns)
- User accounts with session tokens and per-user settings
- Resizable map (drag to resize)
- Works on a local network (192.168.x.x) for GPS testing
- Installable on mobile (PWA) with service worker notifications

**Stack:** vanilla JS front end, PHP + MySQL back end, built for free shared hosting (InfinityFree). HTTPS is required for GPS on phones.

## Project structure
```
api.php                 # REST API (PHP + MySQL)
db.php                  # PDO connection helper
db.config.example.php   # credentials template (copy to db.config.php)
index.php / index.html  # entry points
manifest.json, sw.js    # PWA manifest and service worker
sw-notify.js            # notification service worker
public/                 # front end (app.js, pwa.js, icons, logo)
schema.sql              # initial database install
migracao.sql            # incremental migrations
banco/estrutura_atual.sql  # current full structure (no data)
```

## Deploy checklist (InfinityFree)

### 1. Create the database
- InfinityFree panel → "MySQL Databases" → "Create Database"
- Write down: **Host**, **Database Name**, **Username**, **Password**

### 2. Create the tables
- Panel → "phpMyAdmin" → select your database
- Open the **SQL** tab and paste the contents of `schema.sql`
- Click **Go**

### 3. Set the credentials
Copy `db.config.example.php` to `db.config.php` and fill it in:
```php
define('DB_HOST', 'sqlXXX.infinityfree.com');
define('DB_NAME', 'if0_XXX_database');
define('DB_USER', 'if0_XXX');
define('DB_PASS', 'yourpassword');
```
`db.config.php` is listed in `.gitignore`: it lives only on the server or your machine, never on GitHub.

### 4. Upload via FTP
Use FileZilla or the panel's File Manager:
- Upload **all files** (including `db.php`, `db.config.php`, `index.php`, `.htaccess`) to `htdocs/`
- The `public/` folder goes along with them

### 5. Enable SSL (required for GPS on phones)
- Panel → "SSL" → "Create SSL Certificate"
- Without HTTPS the browser blocks GPS

### 6. Test
Open: `https://yoursite.epizy.com`

## Database tables

| Table | Description |
|-------|-------------|
| `anchors` | Geofences / anchors created by the user |
| `checklist_items` | Checklist items (1:N with anchors) |
| `history` | Log of departures, arrivals and returns |
| `settings` | App settings |
| `users`, `sessions`, `anchor_states` | Accounts, login sessions and per-anchor state (see `banco/estrutura_atual.sql`) |

## Database notes
- `schema.sql` + `migracao.sql`: initial install and incremental migrations.
- `banco/estrutura_atual.sql`: full current structure (no data).
- Dumps with real data must **not** go into the repository (already blocked by `.gitignore`).

## Publishing to GitHub
```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\publicar.ps1 -Repo https://github.com/YOUR_USER/YOUR_REPO.git
```
Next times: `.\publicar.ps1 -Msg "what changed"`. The script refuses to push if a database password is found in `db.php` or `api.php`.
