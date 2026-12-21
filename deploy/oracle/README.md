# Deploying StoolGTM on one free Oracle Cloud VM

What runs on the VM: the website (Docker), the LYA model (Docker, private), and Caddy (automatic HTTPS). The database stays on Supabase.
**Not tested:** these files were written on a Windows computer without running Docker builds, so expect to fix a small thing or two on the first build. Take it step by step and keep the error text of anything that fails (without keys in it).

You need: an Oracle Cloud account (a card is used for identity checks), your Supabase, Firecrawl and NVIDIA keys, and the model files from this computer (about 2.5 GB).

## 1. Create the VM (Oracle console, in your browser)
1. Compute > Instances > Create instance.
2. Image: **Canonical Ubuntu 24.04** (aarch64 / Arm). Shape: **VM.Standard.A1.Flex** (Ampere), **4 OCPU and 24 GB memory** (the Always Free maximum). If it says "out of capacity", try again later or another availability domain.
3. Networking: keep "Assign a public IPv4 address". Boot volume: 100 GB.
4. Add SSH keys: **Generate a key pair** and download the private key file. Keep it safe; it is the only way in.
5. Create. Note the **public IP** (for example 203.0.113.5).

## 2. Open the web ports
- In the console: Networking > Virtual cloud networks > your VCN > Security Lists > Default > **Add ingress rules**: source `0.0.0.0/0`, TCP, destination port **80**, and a second rule for **443**. Do not open 3000 or 8766.
- On the VM itself (Oracle's Ubuntu also has its own firewall), after step 3:
```
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo apt-get install -y iptables-persistent && sudo netfilter-persistent save
```

## 3. Log in and install Docker
From PowerShell on your computer (replace the key path and IP):
```
ssh -i "C:\path\to\ssh-key.key" ubuntu@203.0.113.5
```
On the VM:
```
sudo apt-get update && sudo apt-get install -y docker.io docker-compose-v2
sudo usermod -aG docker ubuntu
exit
```
Log in again so the group applies.

## 4. Put the code on the VM (no GitHub push needed)
On your computer, in the project folder, after the work is committed:
```
git archive --format=zip -o stoolgtm.zip HEAD
scp -i "C:\path\to\ssh-key.key" stoolgtm.zip ubuntu@203.0.113.5:~
```
On the VM:
```
sudo apt-get install -y unzip
mkdir -p ~/stoolgtm && unzip -o stoolgtm.zip -d ~/stoolgtm
```
(`git archive` only includes committed files, and never `.env`.)

## 5. Put the LYA model on the VM
On the VM: `sudo mkdir -p /opt/stoolgtm/models/run /opt/stoolgtm/models/hf-cache && sudo chown -R ubuntu /opt/stoolgtm`

On your computer (PowerShell; each command is one line):
```
scp -i "C:\path\to\ssh-key.key" "D:\lya-gtm-v1\runs\mockQ_stageB3_10000_cc_softce_top6_e4_s0\model.safetensors" "D:\lya-gtm-v1\runs\mockQ_stageB3_10000_cc_softce_top6_e4_s0\rl_agent_config.json" "D:\lya-gtm-v1\runs\mockQ_stageB3_10000_cc_softce_top6_e4_s0\questions.json" ubuntu@203.0.113.5:/opt/stoolgtm/models/run/
scp -r -i "C:\path\to\ssh-key.key" "D:\lya-gtm-v1\runs\mockQ_stageB3_10000_cc_softce_top6_e4_s0\tokenizer" "D:\lya-gtm-v1\runs\mockQ_stageB3_10000_cc_softce_top6_e4_s0\encoder" ubuntu@203.0.113.5:/opt/stoolgtm/models/run/
scp -r -i "C:\path\to\ssh-key.key" "D:\laya-local\hf-cache\hub" ubuntu@203.0.113.5:/opt/stoolgtm/models/hf-cache/
```
Do not copy `checkpoint_latest` or `midrun_latest` (they are large and not needed). The folder must end up as `/opt/stoolgtm/models/run/model.safetensors` and `/opt/stoolgtm/models/hf-cache/hub/models--convaiinnovations--laya/...`.

## 6. Settings
On the VM:
```
cd ~/stoolgtm/deploy/oracle
cp env.production.example .env.production
chmod 600 .env.production
nano .env.production
```
Fill in every empty value (`SITE_ADDRESS` is your IP with dashes plus `.sslip.io`, for example `203-0-113-5.sslip.io`). Leave `AUTOPILOT_TICK` empty for now.

In the Supabase dashboard: Authentication > URL Configuration: add `https://<SITE_ADDRESS>` as the Site URL / a redirect URL, or sign-in and invite links will not work on the new address.

## 7. Start it
```
docker compose --env-file .env.production up -d --build
docker compose --env-file .env.production logs -f
```
The first build on Arm takes about 10 to 20 minutes. When it is up, open `https://<SITE_ADDRESS>`. The first LYA answer after a start is slow while the model loads (a minute or two).

Useful: `docker compose --env-file .env.production ps` (are all three running), `... logs laya` (model loaded?), `... restart app`.

## 8. After it works
- **Companion:** pair it again with the new address (Connections page > new pairing code, then the companion's pair command with `https://<SITE_ADDRESS>`). The old pairing points at your own computer.
- **Autopilot on the server:** set `AUTOPILOT_TICK=inprocess` and a long `AUTOPILOT_TICK_SECRET` only when you want it. It queues LinkedIn work from this server, so first turn it off on your own computer.
- **Updating:** make a new `git archive` zip, unzip over `~/stoolgtm`, then `docker compose --env-file .env.production up -d --build`.
- **Keep the VM alive:** Oracle can reclaim an Always Free VM that stays almost idle for a week. Real use keeps it busy; an uptime check (a free monitor hitting the site every few minutes) helps.
- **Backups:** the data is in Supabase. The VM holds only code, the model copy and `.env.production`.
- **Speed:** the model runs on the CPU and NVIDIA's free tier is slow (about 55 s a page in our test), so a research run can take several minutes per company.
