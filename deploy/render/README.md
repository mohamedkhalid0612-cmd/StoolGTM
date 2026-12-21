# Deploying StoolGTM free: website on Render, LAYA model on your own computer

```
browser / companion  ->  Render (website, free)  ->  Cloudflare Tunnel  ->  your computer (LAYA, port 8766)
                              |
                              +-> Supabase (database), NVIDIA (AI), Firecrawl (page reading)
```

**Not tested:** `render.yaml` and the script were written without running a Render build. Take it step by step and keep the error text of anything that fails (without keys in it).

## Know the limits first
- **Render free web service:** 512 MB memory, a small share of a CPU. It **sleeps after 15 minutes with no visitors** and takes up to a minute to wake. Files on it are lost on every restart. 750 free hours a month.
- **Research runs live inside the website.** If the site sleeps or restarts while a run is going, that run is lost. Keep the page open while a run is going; the open page counts as a visitor.
- **LAYA is only available while your computer is on** and the script below is running. When it is off, the website still works and the LAYA score is simply left empty and retried later.
- **Autopilot's own timer is not used** on Render (it needs a site that never sleeps). See "Autopilot" at the end.
- **The 512 MB memory is tight** for Next.js plus a research run. If the service restarts with "Out of memory", say so and we pick another host.

## 1. Render account and the site
1. Create an account at render.com (sign in with GitHub). As far as I know the free web service needs no card; if Render asks for one, stop and tell me.
2. **New > Blueprint**, connect this GitHub repository (`StoolGTM`; Render may ask to install its GitHub app: allow it for this repository only). The commit with `render.yaml` must be pushed to GitHub first.
3. Render reads `render.yaml` and lists the settings. Fill the blank ones yourself in Render's page (never in chat):
   - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `SUPABASE_DB_URL`: copy from your local `.env`.
   - `AI_COMPAT_API_KEY` (your NVIDIA key) and `FIRECRAWL_API_KEY`: from your local `.env`.
   - `LYA_GTM_URL` and `LYA_GTM_TOKEN`: type `-` for now; you set the real values in step 3.
4. Apply. The first build takes several minutes. If the build stops with an out-of-memory message, tell me.
5. When it says **Live**, open `https://<service name>.onrender.com`. If the name `stoolgtm` was taken, Render shows the name it used.

## 2. Tell Supabase the new address
Supabase dashboard > Authentication > URL Configuration: add `https://<service name>.onrender.com` as the Site URL (or an extra redirect URL). Without it, sign-in and invite links fail on the new address.

## 3. LAYA on your computer
1. Install the tunnel program once (PowerShell): `winget install --id Cloudflare.cloudflared`, then close and reopen PowerShell.
2. From the project folder: `powershell -ExecutionPolicy Bypass -File scripts\start-laya-tunnel.ps1`
3. It loads the model (a minute or two), then prints a line with `https://....trycloudflare.com`. That is the tunnel address.
4. In Render > your service > Environment:
   - `LYA_GTM_URL` = that address (no path at the end).
   - `LYA_GTM_TOKEN` = the single line in `D:\laya-local\lya-token.txt` (made the first time you run the script; open the file and copy it).
5. Save. Render restarts the site (about a minute).
6. Leave the PowerShell window open while you want LAYA scores. **Ctrl+C stops the model and the tunnel.**
7. **Every time you start the script again the address changes.** Copy the new one into `LYA_GTM_URL` (the password stays the same).

A quick tunnel is for testing: Cloudflare gives no uptime promise. The model only answers calls that carry the password; anyone else gets "401".

## 4. The companion
Pair it again with the Render address (Connections page > new pairing code), because the old pairing points at your computer. Its regular check-ins may also keep the site awake while it runs.

## 5. Autopilot
Leave `AUTOPILOT_TICK` empty. Turn Autopilot off on your own computer first if it is on there, so two servers do not queue the same work. To run it on Render you need an outside scheduler that calls `POST /api/autopilot/tick` once a minute with `Authorization: Bearer <AUTOPILOT_TICK_SECRET>` (set that secret in Render first). The same call wakes a sleeping site. I can set this up later.

## 6. Updating
Push to GitHub, then in Render: Manual Deploy > Deploy latest commit (auto-deploy is off on purpose, so a push does not restart the site in the middle of a run).
