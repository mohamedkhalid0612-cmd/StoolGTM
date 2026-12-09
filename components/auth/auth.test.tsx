import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { SessionContext, type Session } from "@/components/shell/SessionProvider";
import { AuthPanel } from "./AuthPanel";
import { SignInForm, SignUpForm } from "./AuthForms";
import { OnboardingForm, ReadingBlock } from "./OnboardingForm";
import { StepBar } from "./StepBar";
import { AuthNotice, AuthPasswordField, AuthTextField } from "./ui";

const nav = vi.hoisted(() => ({ path: "/sign-in", expired: false }));

vi.mock("next/navigation", () => ({
  usePathname: () => nav.path,
  useRouter: () => ({ replace() {}, push() {}, refresh() {}, prefetch() {} }),
  useSearchParams: () => new URLSearchParams(nav.expired ? "expired=1" : ""),
}));

function words(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .replace(/\s+([.,])/g, "$1");
}

const noOrg: Session = { state: { status: "no-org" }, me: null, isAdmin: false, refresh: async () => {} };

describe("sign-in brand panel (CR-012 sign-in board)", () => {
  it("shows a sample finding on sign in: Fernhollow Foods, 3 of 4 criteria met, a quote, a link, Met, no 0-100 score", () => {
    nav.path = "/sign-in";
    const html = renderToStaticMarkup(<AuthPanel />);
    const w = words(html);
    expect(html).toContain('aria-label="About StoolGTM"');
    expect(w).toContain("Research-first prospecting");
    expect(w).toContain("Every finding has a source.");
    expect(w).toContain("Fit scores for each criterion, backed by a quote and a link to the page it came from.");
    expect(w).toContain("Fernhollow Foods");
    expect(w).toContain("3 of 4 criteria met");
    expect(w).toContain("fernhollowfoods.example/about · Industry");
    expect(w).toContain("Met");
    expect(w).toContain("Sample data");
    expect(w).not.toMatch(/\/100|Northwind/);
  });

  it("is the insight gradient with grain and a glass pill", () => {
    nav.path = "/sign-in";
    const html = renderToStaticMarkup(<AuthPanel />);
    expect(html).toContain("bg-insight");
    expect(html).toContain("grain");
    expect(html).toContain("backdrop-blur");
  });

  it("shows the three steps of what happens next in one white card on create account (choices K1, S1)", () => {
    nav.path = "/sign-up";
    const html = renderToStaticMarkup(<AuthPanel />);
    const w = words(html);
    expect(html).toContain('aria-label="What happens next"');
    expect(w).toContain("Set up in minutes");
    expect(w).toContain("From your website to researched prospects.");
    for (const s of ["Create your organization", "You become its admin and can invite your team.", "We read your website", "Your ICP is drafted from it. No long form to fill in.", "Add companies and review", "Import or discover companies, then check the evidence."]) {
      expect(w).toContain(s);
    }
    expect(html.match(/<ol/g)).toHaveLength(1);
    expect(html).not.toContain("Fernhollow");
  });
});

describe("sign-in and create-account forms (logic and words unchanged)", () => {
  it("sign in: Email and Password, one button, the way to create an account", () => {
    nav.expired = false;
    const w = words(renderToStaticMarkup(<SignInForm />));
    expect(w).toContain("Email");
    expect(w).toContain("Password");
    expect(w).toContain("Sign in");
    expect(w).toContain("New to StoolGTM? Create an account");
    expect(w).not.toContain("Your session ended");
  });

  it("sign in after a session ended shows the warning notice with its words, as a status", () => {
    nav.expired = true;
    const html = renderToStaticMarkup(<SignInForm />);
    expect(html).toContain('role="status"');
    expect(words(html)).toContain("Your session ended Sign in again to continue. Anything you had not saved was not stored.");
  });

  it("create account: Work email, Password with its hint, the button and the way back", () => {
    const html = renderToStaticMarkup(<SignUpForm />);
    const w = words(html);
    expect(w).toContain("Work email");
    expect(w).toContain("At least 8 characters.");
    expect(w).toContain("Create account");
    expect(w).toContain("Already have an account? Sign in");
  });
});

describe("form pieces", () => {
  it("a field with an error is invalid, points to its message, and the message has a shape and words", () => {
    const html = renderToStaticMarkup(<AuthTextField id="e" label="Email" error="Enter your email address" />);
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="e-error"');
    expect(html).toMatch(/<p id="e-error" role="alert"[^>]*><svg[^>]*aria-hidden="true"/);
    expect(words(html)).toContain("Enter your email address");
  });

  it("a field without an error is not invalid and its message holder stays hidden", () => {
    const html = renderToStaticMarkup(<AuthTextField id="e" label="Email" />);
    expect(html).not.toContain("aria-invalid");
    expect(html).toMatch(/<p id="e-error" role="alert" class="[^"]*\bhidden\b/);
  });

  it("the password field has a 44 px show/hide button that says what it does", () => {
    const html = renderToStaticMarkup(<AuthPasswordField id="p" label="Password" hint="At least 8 characters." />);
    expect(html).toContain('aria-label="Show password"');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain("w-11");
    expect(html).toContain('aria-describedby="p-hint"');
  });

  it("inputs sit on the sunken surface with a line-strong edge (3:1 or more)", () => {
    const html = renderToStaticMarkup(<AuthTextField id="e" label="Email" />);
    expect(html).toContain("bg-surface-sunken");
    expect(html).toContain("--p-line-strong");
  });

  it("notices: an error is announced at once (alert), the others politely (status), and each has a title", () => {
    expect(renderToStaticMarkup(<AuthNotice tone="danger" title="We could not sign you in">x</AuthNotice>)).toContain('role="alert"');
    expect(renderToStaticMarkup(<AuthNotice tone="warning" title="Your session ended">x</AuthNotice>)).toContain('role="status"');
    expect(renderToStaticMarkup(<AuthNotice tone="success" title="Almost there">Check your email</AuthNotice>)).toContain("Almost there");
  });
});

describe("setup: two-step indicator and reading wording (choices I1, R2, V1, A2)", () => {
  it("StepBar: the current step is marked, a finished step is ticked and says '(done)'", () => {
    const html = renderToStaticMarkup(
      <StepBar
        label="Setup steps"
        steps={[
          { label: "Name and website", state: "done" },
          { label: "Your ICP", state: "current" },
        ]}
      />,
    );
    expect(html).toContain('aria-label="Setup steps"');
    expect(html).toContain('aria-current="step"');
    expect(words(html)).toContain("Name and website (done)");
    expect(html.match(/aria-current="step"/g)).toHaveLength(1);
    expect(html).toContain("pill-active");
  });

  it("the first screen shows step 1 current, the two answers and the one button", () => {
    const html = renderToStaticMarkup(
      <SessionContext.Provider value={noOrg}>
        <OnboardingForm />
      </SessionContext.Provider>,
    );
    const w = words(html);
    expect(html).toContain('aria-label="Setup steps"');
    expect(w).toContain("Name and website");
    expect(w).toContain("Your ICP");
    expect(w).toContain("Set up your organization");
    expect(w).toContain("Organization name");
    expect(w).toContain("Your agency or company name.");
    expect(w).toContain("Your website");
    expect(w).toContain("We read only the public pages of this site, and only if its robots.txt allows it.");
    expect(w).toContain("Create organization and ICP");
    expect(html).toContain('placeholder="yourcompany.com"');
    expect(html.match(/aria-current="step"/g)).toHaveLength(1);
    expect(html).not.toContain("(done)");
  });

  it("while the site is read: one spinner and the four lines without ticks, in a polite status", () => {
    const html = renderToStaticMarkup(<ReadingBlock />);
    const w = words(html);
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(w).toContain("Reading your website. This takes up to a minute.");
    expect(w).toContain("What happens while we read:");
    for (const s of ["Checking that your website allows reading", "Reading your main pages", "Working out who your best customers are", "Checking every quote against your pages"]) {
      expect(w).toContain(s);
    }
    expect(html.match(/animate-spin/g)).toHaveLength(1);
    expect(html).not.toContain("<svg");
  });
});
