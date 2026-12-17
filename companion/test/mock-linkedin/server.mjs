/**
 * A tiny local stand-in for LinkedIn, for the companion's tests: a plain Node `http` server on 127.0.0.1 (no dependency, never reachable from outside this computer) that serves the pages the
 * program must handle. NO test ever touches linkedin.com or any external host.
 *
 *   const mock = await startMockLinkedIn();            // an ephemeral port
 *   mock.setScenario("some-slug", "connect");          // what /in/some-slug is
 *   ... run the program with  --allow-origin <mock.origin>  and a task whose profile link ends in /in/some-slug ...
 *   mock.state("some-slug")                            // what the page saw: clicks, the invitation, the messages
 *   await mock.close();
 *
 * Scenarios (`setScenario(slug, name, options)`):
 *   connect     a profile with Connect. Connect opens the invitation dialog, "Send without a note" makes it Pending.   options: noDialog, limitOnConnect, limitOnInvite, openProfile
 *   pending     a profile with Pending
 *   connected   a profile with Message. Message opens the box; Send puts the text in the conversation.                 options: noBox, prefill, silentSend, thread
 *   login       the profile link leads to the login page                         challenge   ... to a security-check page
 *   restricted  ... to a restriction notice                                      notFound    ... to a page that does not exist
 *   unexpected  a page with none of the buttons                                  limitAlert  a page with the weekly-limit message
 *   captcha     a profile page with a CAPTCHA frame                              loginField  a profile page with a password field
 *   feed        the profile link leads to /feed/ (same host), a page with a Connect button of somebody else
 *
 * The messaging page (2026-12-16, the real LinkedIn's shape): with `messagePage: true` the Message button leads to a full page, /messaging/thread/<slug>/, whose conversation pane begins with the one-to-one card of the
 * person (a link to /in/<slug>/) and then holds the same list and form. Options: `noPersonCard`, `cardSlug` (the card belongs to another person), `lateBoxMs` (the form is shown only after this many ms).
 *
 * Options that make an element match twice: `twice`: "connectButton" | "messageButton" | "box" | "send" | "thread" (a second open conversation).
 *
 * CR-018. The conversation of a connected profile (after Message was opened) takes more options: `conversation`: [{ from: "them" | "us", text }] (the messages in order; without it the page holds the
 * one fixed message of the contact and then the person's own `thread`), `noThread`: true (an empty conversation), `noThreadList`: true (no event list), `noCloseButton`: true. A click on the close button is
 * counted (`closeClicks`).
 *
 * The people-search page (the one address a FIND_CONTACTS task opens) is /search/results/people/?keywords=... The page is chosen by the COMPANY: the first quoted part of `keywords` (the program puts the
 * company name there in quotes). `mock.setSearch(company, name, options)` sets what that company's search is; `mock.searchState(company)` says what the page saw (looks, the keywords, clicks on the
 * Connect buttons of its cards). Scenarios: `results` (options: cards, emptyNotice, lateMs, alert, captcha, loginField), `noList` (a page with no list and no notice), `limit` (the limit message of the
 * search), `limitAlert` (the weekly-limit message), `login`, `challenge`, `restricted`, `notFound`, `feed` (the search address leads to another page). A company with no scenario gets `noList`.
 *
 * The profile page holds fake personal data (a name, a message from the contact) so that a test can prove the program never reads them (see pages.mjs).
 */
import { createServer } from "node:http";
import { LIMIT_TEXT, challengePage, feedPage, limitPage, loginPage, messagingPage, notFoundPage, peopleSearchPage, profilePage, restrictedPage, searchLimitPage, unexpectedPage } from "./pages.mjs";

const REDIRECTS = { login: "/login", challenge: "/checkpoint/challenge/mock", restricted: "/restricted", notFound: "/404", feed: "/feed/" };

const readBody = (req) =>
  new Promise((resolve) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
  });

/** @param {{ port?: number }} [options] */
export async function startMockLinkedIn({ port = 0 } = {}) {
  /** @type {Map<string, any>} */
  const profiles = new Map();
  /** @type {Map<string, any>} the people searches, by company */
  const searches = new Map();
  const requests = [];

  const fresh = (name, options = {}) => ({
    scenario: name,
    options,
    stage: name === "pending" ? "pending" : name === "connected" ? "connected" : "profile",
    alert: null,
    thread: [...(options.thread ?? [])],
    conversation: Array.isArray(options.conversation) ? options.conversation.map((e) => ({ from: e.from, text: e.text })) : null,
    noThread: options.noThread === true,
    noThreadList: options.noThreadList === true,
    noCloseButton: options.noCloseButton === true,
    messagePage: options.messagePage === true,
    noPersonCard: options.noPersonCard === true,
    cardSlug: options.cardSlug ?? null,
    lateBoxMs: options.lateBoxMs ?? 0,
    closeClicks: 0,
    prefill: options.prefill ?? "",
    openProfile: options.openProfile === true,
    noBox: options.noBox === true,
    twice: options.twice ?? null,
    captcha: name === "captcha",
    loginField: name === "loginField",
    connectClicks: 0,
    invites: 0,
    noteClicks: 0,
    messageOpens: 0,
    sent: [],
  });

  const freshSearch = (name, options = {}) => ({ scenario: name, options, looks: 0, keywords: [], connectClicks: 0 });
  /** The company of a search: the first quoted part of the keywords. */
  const companyOf = (keywords) => /^"([^"]*)"/.exec(keywords ?? "")?.[1] ?? "";

  const send = (res, status, html, headers = {}) => {
    res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...headers });
    res.end(html);
  };
  const redirect = (res, to, status = 303) => {
    res.writeHead(status, { location: to, "cache-control": "no-store" });
    res.end();
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    requests.push({ method: req.method ?? "GET", path: url.pathname });
    const path = url.pathname;
    if (path === "/search/results/people/" || path === "/search/results/people") {
      if (req.method !== "GET") return send(res, 405, unexpectedPage());
      const keywords = url.searchParams.get("keywords") ?? "";
      const company = companyOf(keywords);
      const st = searches.get(company) ?? freshSearch("noList");
      if (!searches.has(company)) searches.set(company, st);
      st.looks += 1;
      st.keywords.push(keywords);
      if (REDIRECTS[st.scenario]) return redirect(res, REDIRECTS[st.scenario], 302);
      if (st.scenario === "limit") return send(res, 200, searchLimitPage());
      if (st.scenario === "limitAlert") return send(res, 200, limitPage());
      if (st.scenario === "results") return send(res, 200, peopleSearchPage(st.options));
      return send(res, 200, peopleSearchPage({ noList: true }));
    }
    if (path === "/search/connect" && req.method === "POST") {
      // a click on the Connect button of a result card: the program must never make one. Counted for every company that was searched last.
      for (const st of searches.values()) st.connectClicks += 1;
      return redirect(res, "/search/results/people/");
    }
    if (req.method === "GET") {
      if (path === "/login") return send(res, 200, loginPage());
      if (path.startsWith("/checkpoint/challenge")) return send(res, 200, challengePage());
      if (path === "/restricted") return send(res, 200, restrictedPage());
      if (path === "/404") return send(res, 404, notFoundPage());
      if (path === "/feed/") return send(res, 200, feedPage());
    }
    // The messaging page the Message button opens when the scenario has `messagePage` (the real LinkedIn's shape): GET /messaging/thread/<slug>/
    const t = /^\/messaging\/thread\/([a-z0-9_%-]{3,100})\/?$/.exec(path);
    if (t && req.method === "GET") {
      const ts = profiles.get(t[1]);
      if (!ts || ts.stage !== "box") return send(res, 404, notFoundPage());
      return send(res, 200, messagingPage(t[1], ts));
    }
    const m = /^\/in\/([a-z0-9_%-]{3,100})(?:\/([a-z-]+))?$/.exec(path);
    if (!m) return send(res, 404, notFoundPage());
    const [, slug, action] = m;
    const st = profiles.get(slug) ?? fresh("unexpected");

    if (req.method === "GET" && !action) {
      if (REDIRECTS[st.scenario]) return redirect(res, REDIRECTS[st.scenario], 302);
      if (st.scenario === "unexpected") return send(res, 200, unexpectedPage());
      if (st.scenario === "limitAlert") return send(res, 200, limitPage());
      return send(res, 200, profilePage(slug, st));
    }
    if (req.method !== "POST" || !action) return send(res, 405, unexpectedPage());

    st.alert = null;
    if (action === "connect" && st.stage === "profile") {
      st.connectClicks += 1;
      if (st.options.limitOnConnect) st.alert = LIMIT_TEXT;
      else if (st.options.noDialog) {
        st.invites += 1;
        st.stage = "pending";
      } else st.stage = "dialog";
    } else if (action === "invite" && st.stage === "dialog") {
      if (st.options.limitOnInvite) {
        st.alert = LIMIT_TEXT;
        st.stage = "profile";
      } else {
        st.invites += 1;
        st.stage = "pending";
      }
    } else if (action === "invite-note") {
      st.noteClicks += 1;
    } else if (action === "open-message") {
      st.messageOpens += 1;
      st.stage = "box";
      if (st.messagePage) return redirect(res, `/messaging/thread/${slug}/`);
    } else if (action === "close-message") {
      st.closeClicks += 1;
      st.stage = "connected";
    } else if (action === "send" && st.stage === "box") {
      let text = "";
      try {
        text = String(JSON.parse(await readBody(req)).text ?? "");
      } catch {
        text = "";
      }
      st.sent.push(text);
      if (!st.options.silentSend) {
        st.thread.push(text.trim());
        if (st.conversation) st.conversation.push({ from: "us", text: text.trim() });
      }
      res.writeHead(204);
      return res.end();
    }
    return redirect(res, `/in/${slug}`);
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  const address = server.address();
  const actualPort = typeof address === "object" && address ? address.port : port;

  return {
    origin: `http://127.0.0.1:${actualPort}`,
    port: actualPort,
    requests,
    /** Sets what /in/<slug> is. */
    setScenario(slug, name, options = {}) {
      profiles.set(slug, fresh(name, options));
    },
    /** What the page saw for a slug. */
    state(slug) {
      const st = profiles.get(slug);
      if (!st) return null;
      return { stage: st.stage, connectClicks: st.connectClicks, invites: st.invites, noteClicks: st.noteClicks, messageOpens: st.messageOpens, closeClicks: st.closeClicks, sent: [...st.sent], thread: [...st.thread] };
    },
    /** Sets what the people search of a company is (CR-018). `company` is the name the task carries. */
    setSearch(company, name, options = {}) {
      searches.set(company, freshSearch(name, options));
    },
    /** What the search page saw for a company: how often it was opened, the keywords it was opened with, and the clicks on the Connect buttons of its cards. */
    searchState(company) {
      const st = searches.get(company);
      if (!st) return null;
      return { looks: st.looks, keywords: [...st.keywords], connectClicks: st.connectClicks };
    },
    async close() {
      await new Promise((resolve) => {
        server.close(() => resolve(undefined));
        server.closeAllConnections?.();
      });
    },
  };
}
