# StoolGTM LinkedIn companion

A small program you run on your own computer. It works through the LinkedIn tasks that your organization approved in the StoolGTM dashboard (send a connection request, check whether it was accepted, send an approved message, find people at a company, read the replies of a contact) in a Chrome window that you can watch.

It is a separate program from the dashboard. The dashboard never opens LinkedIn; only this program does, and only on your computer.

## What it does

- Asks the dashboard for the next task, one at a time, at the pace the dashboard sets (never faster than every 30 seconds).
- Opens the one address the dashboard hands out (a contact's profile link, or for a people search the one search page), in a Chrome window that stays visible on your screen.
- Before a first Autopilot request or message, it checks the visible profile header for a current decision-making role at the researched company. That text stays in memory. It also checks whether LinkedIn offers the appropriate action and requires a first-degree connection before messaging.
- For the two reading tasks (see "The two reading tasks") it reads a short list of people from one search page, or the contact's own replies from one conversation. Nothing else.
- Acts only on the contact's own profile page, and only on a button or box that is there exactly once. Before every click, and before it types, it checks that the browser is still on exactly that profile page (`/in/<name>`). If LinkedIn sent the browser somewhere else (the feed, a search, another person), or the page shows a button twice so that it cannot tell which one is the contact's, it stops and asks for you.
- Does the one task, then tells the dashboard what happened.
- Stops and asks for you when a person is needed (see "When a person is needed").

## What it never does

- It never reads, copies, stores or sends cookies or any other data kept by the browser. Your LinkedIn login stays in the browser's own profile folder on your disk and nowhere else.
- It never types or handles a password. If LinkedIn asks you to log in, you log in yourself in the window.
- It never solves, skips or works around a security check, a CAPTCHA, a limit message or an account notice. It stops and tells you.
- It never uses a proxy, a changed browser identity, a browser extension or anything that hides that a program is driving the window. Chrome's sandbox stays on.
- It never talks to any address except the dashboard address you gave when you paired (plus the one LinkedIn address the dashboard hands out, opened in the browser window: a profile link, or the one people-search page).
- It never keeps what it reads from LinkedIn. The names, headlines and profile links of a search, and the text of a reply, exist in the program's memory only until the result is sent to the dashboard. They are never written to a file, a log line or a message on the screen.
- It never sends a message twice. Before it presses Send it writes the task's id (the id only) into a small file on your computer (`sent-tasks.log`, see "Files"), and it refuses to send any task whose id is already in that file. Once Send was pressed it only reports "delivered", or "may or may not have been sent" so that a person looks. It never presses Send again.
- Its pace is plain and fixed. There is no random timing.

## The two reading tasks

These two tasks only read. They never write, connect or send anything. Both are meant to be run with the same care as the others: one task at a time, with fixed waits.

**Find people at a company (FIND_CONTACTS).** The dashboard gives the program a company name and a few job-title phrases. The program builds one search address from them (for example `"Acme" ("head of people" OR "hr director")`), opens it, waits for the list, and reads at most the first five results on that first page: the name, the headline and the profile link of each. Then it reports them.
- It reads the first page only. It does not scroll, does not go to page two, and does not open any profile.
- It does not click Connect or Message or anything else. It does not type.
- A result without a link to a person's own profile (a private member, a company page) is left out.
- If nobody is found it reports "none found". If LinkedIn asks to log in, shows a security check, a limit or a notice, or the page is not the search page, it stops and asks for you. It does not try again and does not search another way.

**Read the replies of a contact (CHECK_REPLY).** The dashboard gives the program the profile link of a contact the product already wrote to. The program opens the profile, opens the message box with the Message button (the same button the sending task uses), and reads the contact's own last messages: at most five, oldest first, as plain text; a message longer than 2000 characters is reduced to its first 1000 and its last 1000 characters (a closing request to stop is not lost, and the server reads both ends). It reads no name, no time and no link. It then closes the conversation again.
- It never types and never presses Send. This is built in: this task runs on a browser connection that can click only the Message button and the button that closes the conversation, and that can never type.
- It reads the contact's messages only. Your own messages are only counted, and the message box is never read (it may hold a half-written message of yours).
- It needs the page to show exactly one conversation. If it sees several open conversations, or none it recognizes, it stops and asks for you. It never guesses whose messages they are.
- If the contact is not connected (the profile shows Connect or Pending) it reports "no conversation" and clicks nothing.
- If the contact wrote messages but none can be read as text (a picture, a voice note), it stops and asks for you. It never reports "no reply" in that case.
- Opening a conversation can mark it as read on LinkedIn. That is how LinkedIn works; the program does not do it on purpose.

Both tasks can be rehearsed. A rehearsal does the same steps (including opening and closing the conversation) and counts what it sees, but reads no text at all and reports only "rehearsed".

## Windows desktop companion

In **Connections**, download the Windows installer, choose **Connect LinkedIn**, and open the companion. Confirm the dashboard address, sign in to LinkedIn in the dedicated Chrome window, and close that window when finished. Choose **Start companion** in the desktop app when the intended account is ready. The same pairing is used by Autopilot. Keep the companion running while LinkedIn outreach is active.

To change accounts, choose **Switch LinkedIn account** in Connections. The dashboard pauses outreach. Open the companion, finish the sign-in in Chrome, and review the queue and connection states before resuming the workspace. Use a separate workspace when testing from a second LinkedIn account.

Build the installer on Windows x64 with `./companion/desktop/build-windows.ps1`. The build uses the local Node.js executable and license, the installed companion dependencies, and the Windows .NET Framework compiler. It writes `public/downloads/stoolgtm-companion-setup.exe`. Include that generated file in the web deployment, and sign the installer for customer distribution. Google Chrome is required on the customer's computer.

## Command-line setup for development

## Before the first run

1. Install Node.js 22 or newer and Google Chrome.
2. Use this folder as it is. The browser library (`playwright-core`) is already installed inside this folder, with the owner's agreement. It drives the Chrome you already have and downloads no browser. Do not add other packages.
3. Open a terminal in the **main project folder** (the folder that holds `companion/`). Run every command as `node companion/src/cli.mjs ...`, as shown below. (If you are inside the `companion/` folder, `node src/cli.mjs ...` does the same. Do not use `npm run` if the folder path contains an ampersand (&): npm cannot handle that on Windows.)
4. Ask an Admin for a pairing code: dashboard, Connections, button "Create pairing code". The code is valid for a short time and works once.

## Pairing

```
node companion/src/cli.mjs pair <code> --api <dashboard address> --label "My laptop"
```

The dashboard address looks like `https://dashboard.example.com` (no path at the end). Plain `http://` is refused. For a test on this same computer only, add `--insecure-localhost` and use the local address the dashboard shows.

Before it sends the code, the program prints the host it is about to send it to, so you can see that it is the dashboard you meant.

The program saves a settings file in `.stoolgtm-companion` inside your home folder. It holds the dashboard address and the device token that proves this computer is paired. The program restricts the file and folder to your user account; if your system does not allow that, it says so. The token is never printed. Keep the file private and never copy it anywhere.

To set where Chrome is (only if it is not found by itself), add `--chrome-path "C:\Path\To\chrome.exe"` when pairing.

## Sign in or switch your LinkedIn account

Pause LinkedIn tasks in Connections and stop any companion already running on this computer. From the project folder, run:

```
node companion/src/cli.mjs account
```

Sign out in the Chrome window if you are switching accounts and sign in to the account you want to use. Close the window when you finish. The command opens the dedicated profile for manual sign-in. Pairing stays with the computer. Review queued tasks and contact connection states for the new account before resuming.

## First: rehearse

After pairing and signing in, start with a rehearsal:

```
node companion/src/cli.mjs rehearse
```

A rehearsal asks the dashboard for the next task in rehearsal mode. The program opens the profile (or, for a people search, the search page) in the window and looks at the page: where the buttons are, whether the message box opens, whether the list of results is there. It clicks nothing that connects and sends nothing, and it types nothing. It reads no name, no headline and no message. It then reports "rehearsed" and the task goes back to the queue unchanged.

At the end the program prints a line `MATCHES name=number ...`: for every element it looked for, how many times it was found on the page (numbers only, no text). Check these on your real account: the button it will click (`connectButton`, `messageButton`, `messageBox`, `sendMessageButton`) must show `1`. `0` means the program did not recognize the page; `2` or more means it would stop because it cannot tell which one is the contact's. Tell the person who maintains the program what you see.

A rehearsal looks at one task and stops. Run it first, and run it again after LinkedIn changes its pages. The page selectors in `src/selectors.mjs` are best guesses until a rehearsal on a real account has confirmed them.

### Check these selectors on a real page

The two reading tasks (CR-018) were written without a real LinkedIn page to look at. **Update 2026-12-16:** the owner's first rehearsal showed that LinkedIn's people search no longer uses the classic markup (and that its class names are scrambled and change). The five `resultList`, `resultCard`, `resultCardName`, `resultCardHeadline` and `resultCardLink` selectors were rewritten from a structure printout of the real page (roles and tags only, no class names); they still wait for the next rehearsal to confirm them. **Every other selector below is still a guess** (modelled on LinkedIn's classic page markup and on the local stand-in page), and so is the people-search address. A wrong guess stops the program (nothing found where something must be); it never gives a wrong answer. Run a rehearsal of each of the two tasks on your real account and compare the `MATCHES` line with this table.

**Update 2026-12-16 (profile, invitation pop-up, message page):** the profile buttons (`connectButton`, `pendingButton`, `messageButton`) and the invitation pop-up (`sendWithoutNoteButton`) were rewritten from structure printouts of the real pages, and a real connection request was sent with them. The message step was reworked after a printout of the real messaging page: **the Message button opens a full messaging page (path `/messaging/...`), not a pop-up on the profile.** The message box (`messageBox`) and its Send button (`sendMessageButton`) come from that printout. Before the program types or presses Send it now checks that the page is a conversation with THIS contact: the browser is on the contact's profile page, or on a messaging page whose one-to-one card links to the contact's profile (`threadPerson`, the slug of the task filled into the selector). Any other page or person stops it with nothing typed (`tasks/common.mjs` `inConversationOf`). The program also looks for the box a fixed number of times after the click (`TIMING.boxPolls`), because the messaging page builds itself after it opens. Still guesses: the person's own messages (`ownMessage`), the contact's messages (`theirMessage`), `threadList` and the close button, which need a conversation with messages to be printed.

| Task | Element in the MATCHES line | What it must show on a real page | What it is |
|---|---|---|---|
| Find people | `resultList` | `1` when the search shows results | the list of results |
| Find people | `resultCard` | how many people the first page lists (usually up to 10) | one result of the list |
| Find people | `resultCardName` | the same number as `resultCard` (less for private members, who have no link) | the name inside the title link |
| Find people | `resultCardHeadline` | the same number as `resultCard` | the line under the name |
| Find people | `resultCardLink` | the same number as `resultCard` (less for private members) | the title link of a result |
| Find people | `resultEmpty` | `1` only when the search finds nobody | the "no results" notice |
| Read replies | `messageButton` | `1` on a connected contact | the Message button (same as the sending task) |
| Read replies | `messageBox` | `1` after the conversation opened | the message box of the open conversation |
| Read replies | `threadList` | `1` | the list of messages of the open conversation |
| Read replies | `theirMessage` | how many messages the contact wrote in the open conversation | one message of the contact |
| Read replies | `ownMessage` | how many messages you wrote in it | one message of yours (only counted) |
| Read replies | `closeConversationButton` | `1` (the rehearsal closes the conversation at the end: check that it closes) | the button that closes the conversation |

Also check by eye in the first rehearsal: that the search page opened is the people-search page and shows the people you expect, and that the Message button opens a small conversation window on the profile (it must not leave the profile page). If a number is `0` where it must be `1`, or `2` where it must be `1`, do not run the task for real: tell the person who maintains the program what you see. The selectors, the search path and the phrases of the limit messages are all in `src/selectors.mjs` and `src/linkedin-urls.mjs`.

## Running

```
node companion/src/cli.mjs run
```

The program starts Chrome once and closes it again (a check, before anything is claimed from the queue, so that a missing Chrome or a locked profile shows up while no task is held), and then works through the queue until you stop it. Each line it prints looks like `10:42:07 CONNECT task=<id> state=DONE code=REQUESTED`. It prints no names, no profile links, no message text and no token. If Chrome cannot be started for a task that was claimed, the program reports that task, says so, and stops instead of claiming more.

Only one companion program may run on a computer at a time (it uses the browser profile). A second one refuses to start and says so.

The first time, Chrome opens with an empty profile. Log in to LinkedIn yourself in that window. The login is kept in the program's own Chrome profile folder (`.stoolgtm-companion/chrome-profile` in your home folder), so you only log in again when LinkedIn asks. Do not use that window for anything else. On macOS and Linux Chrome keeps what it saves in that folder with a basic password store, so the folder's permission (only your account can open it) is what protects the login; do not loosen it.

To stop: press Ctrl+C once (or close the terminal window, or send the program a termination request). The program finishes the step it is in, reports it, and then stops. Do the same a second time to leave immediately. If you stop it in the middle of a message, the dashboard marks that message as "may or may not have been sent" and a person looks at the conversation.

The dashboard decides the pace and when sending is allowed. If sending is paused or stopped there, the program says so and checks again later.

## When a person is needed

The program stops, prints one sentence saying what to do, and leaves the window open. Do what it says in the window (for example log in, finish a security check, or read a notice), then press Enter in the terminal. (With no terminal to press Enter in, the window stays open for 10 minutes.) The dashboard pauses sending until an Admin resumes it, so nothing more is sent in the meantime.

| It says | What to do |
|---|---|
| LinkedIn asks to log in | Log in yourself in the window |
| A security check is shown | Complete it yourself; the program never does it |
| A notice about the account | Read it on LinkedIn and deal with it there; sending stays paused until an Admin resumes |
| A limit was reached | Do not try to get around it; wait; an Admin resumes when you are sure |
| The page did not look as expected (also: the browser is not on the contact's profile, or a button shows twice) | Look at the window; nothing was done |
| The message box was not found | The contact may not be connected any more; nothing was sent |
| The page does not show exactly one conversation (reading replies), or the result list was not found (finding people) | Look at the window; nothing was typed, sent or clicked. Tell the person who maintains the program what you see |
| The contact could not be used | Check the contact's link in the dashboard |
| The message may or may not have been sent (also: this task was already sent from this computer once) | Open the conversation. If the message is there, mark the draft as sent in the dashboard. Do not send it again before you have looked |

## Status and unpairing

```
node companion/src/cli.mjs status
node companion/src/cli.mjs unpair
```

`status` shows whether this computer is paired and what the dashboard says (sending on, paused, stopped). If the dashboard no longer accepts the computer, it says so; unpair, ask an Admin for a new code and pair again.

`unpair` deletes the settings file with the device token on this computer (and a leftover half-written copy of it). It does not touch the Chrome profile folder or the record of sent messages; delete the profile folder yourself if you also want to remove the LinkedIn login. An Admin can also remove the device in the dashboard, which makes its token useless at once.

## Files and where they are

- In the `.stoolgtm-companion` folder in your home folder (never inside the repository): `settings.json` (address and device token), `chrome-profile/` (the dedicated Chrome profile), `run.lock` (the id of the running program, so that only one runs), `sent-tasks.log` (the ids, and nothing else, of the messages for which Send was pressed). Keep the folder private; do not delete `sent-tasks.log` while messages are queued.
- Source: `src/`. The page selectors are in `src/selectors.mjs` (the only place that names LinkedIn page elements). `src/api.mjs`, `src/linkedin-urls.mjs` and `src/protocol.mjs` import only built-in Node modules and each other: the dashboard's own tests read them without loading the browser library.
- Tests: `test/`. They run against a local stand-in page on this computer (`test/mock-linkedin/`, which also has a people-search page and a conversation page with fake people and fake texts) and never contact LinkedIn or any other site. Run them from the main project folder with `node node_modules/vitest/vitest.mjs run companion`.

## Test-only options

`--insecure-localhost` (allow plain `http` to a dashboard on this same computer) and `--allow-origin http://127.0.0.1:<port>` (open the profile path on a local stand-in page instead of LinkedIn) exist for the automated tests. You never need them for real work.
