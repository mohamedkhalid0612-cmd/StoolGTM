/**
 * The plain sentences the program shows to the person at the terminal. Fixed text only: none of them can hold a name, a profile link, a message text, a token or a hash.
 */

/** What a person has to do when the program stops with NEEDS_PERSON (the code is the contract's). */
export const PERSON_NEEDED_TEXT = {
  LOGIN_NEEDED:
    "A person is needed: LinkedIn asks to log in. Log in yourself in the browser window that stays open. This program never types or handles a password.",
  CHALLENGE_SHOWN:
    "A person is needed: LinkedIn shows a security check. Complete it yourself in the browser window that stays open. This program never solves or skips a security check.",
  RESTRICTION_NOTICE:
    "A person is needed: LinkedIn shows a notice about the account. Read it in the browser window that stays open and deal with it on LinkedIn yourself. Nothing more is sent until an Admin resumes sending.",
  RATE_LIMIT_MESSAGE:
    "A person is needed: LinkedIn says a limit was reached. Do not try to get around it. Look at the browser window, wait for the limit to pass, and ask an Admin to resume sending when you are sure.",
  PAGE_NOT_AS_EXPECTED: "A person is needed: the page did not look as expected, so the program stopped and did nothing more. Look at the browser window that stays open.",
  MESSAGE_BOX_NOT_FOUND:
    "A person is needed: the message box was not found (the contact may not be connected any more). Look at the browser window that stays open. Nothing was sent.",
  CONTACT_NOT_FOUND: "A person is needed: the contact's profile could not be used or does not exist. Check the contact's link in the dashboard. Nothing was done.",
  DELIVERY_UNKNOWN:
    "A person is needed: the message may or may not have been sent. Open the conversation in the browser window that stays open. If the message is there, mark the draft as sent in the dashboard. Do not send it again before you have looked.",
};

/** Why the server handed out no task, in words. */
export const NO_TASK_TEXT = {
  DISABLED: "The LinkedIn companion is switched off for your organization. An Admin can switch it on in Settings. Checking again later.",
  KILL_SWITCH: "Sending is stopped by the kill switch. An Admin must clear it first. Checking again later.",
  PAUSED: "Sending is paused. Check LinkedIn in the browser window, then an Admin can resume. Checking again later.",
  OUTSIDE_WINDOW: "It is outside the sending window. Waiting.",
  DEVICE_BUSY: "This device still holds an earlier task. Waiting.",
  DAILY_LIMIT: "The daily limit is reached. Waiting.",
  HOURLY_LIMIT: "The hourly limit is reached. Waiting.",
  MIN_GAP: "The minimum wait between two tasks has not passed. Waiting.",
  NOTHING_QUEUED: "Nothing is queued. Waiting.",
};

/** The reasons that mean "the organization has stopped sending": the program says so plainly and checks again at the server's pace. */
export const STOPPED_REASONS = ["KILL_SWITCH", "PAUSED", "DISABLED"];

export const HEARTBEAT_STATE_TEXT = {
  ACTIVE: "The dashboard says sending is on.",
  DISABLED: "The dashboard says the LinkedIn companion is switched off for your organization.",
  PAUSED: "The dashboard says sending is paused.",
  KILLED: "The dashboard says sending is stopped by the kill switch.",
};

export const UNAUTHORIZED_TEXT =
  "The dashboard does not accept this computer any more (an Admin may have removed it). Run the unpair command, ask an Admin for a new pairing code, and pair again.";
export const NOT_PAIRED_TEXT = "This computer is not paired yet. Ask an Admin for a pairing code in the dashboard (Settings, LinkedIn companion), then run: pair <code> --api <dashboard address>";
export const BROWSER_MISSING_TEXT =
  "The browser library is not installed yet, so the program cannot open Chrome. See the README, section 'Before the first run'. Nothing was claimed from the queue.";
