import { confirmedServiceNeed, outreachStatus, type OutreachQualification } from "@/lib/contracts/outreach-qualification";
import { DCard, CardTitle } from "./DCard";

function percent(value: number | null) {
  if (value === null) return "Unavailable";
  if (value > 0.9 && Math.round(value * 10000) === 9000) return ">90%";
  if (value < 0.9 && Math.round(value * 10000) === 9000) return "<90%";
  return (value * 100).toFixed(2) + "%";
}

export function OutreachQualificationPanel({ reviews, now }: { reviews: readonly OutreachQualification[]; now: number }) {
  return (
    <DCard labelledBy="outreach-qualification-heading">
      <CardTitle id="outreach-qualification-heading">Outreach qualification</CardTitle>
      <p className="m-0 text-sm text-ink-muted">Autopilot requires an ICP match, verified LinkedIn activity, and a combined LYA-GTM-v1 score above 90%. A stated need for our services is shown as a signal and is not required.</p>
      <ul className="m-0 list-none divide-y divide-line p-0" aria-label="Decision-maker qualifications">
        {reviews.map((review) => {
          const status = outreachStatus(review, new Date(now));
          return (
            <li className="grid gap-2 py-3 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,.8fr)_minmax(0,.8fr)_minmax(0,1.2fr)]" key={review.contact_id}>
              <div className="flex flex-col">
                <span className="font-semibold text-ink">{review.company_name}</span>
                <span className="text-sm text-ink-muted">{review.contact_name}</span>
              </div>
              <div className="text-sm"><div className="text-ink-muted">Company-fit LAYA</div><strong>{percent(review.company_score)}</strong></div>
              <div className="text-sm"><div className="text-ink-muted">LAYA with LinkedIn</div><strong>{percent(review.combined_score)}</strong></div>
              <div className="text-sm">
                <strong className={status === "Qualified for outreach" ? "text-brand" : "text-ink"}>{status}</strong>
                <div className="text-ink-muted">{confirmedServiceNeed(review) ? "Signal: stated need for our services" : "Signal: no stated need found"}</div>
                {review.posts.length ? (
                  <ul className="m-0 list-none p-0 text-ink-muted">
                    {review.posts.map((post, index) => <li key={post.url}><a className="underline" href={post.url} rel="noreferrer" target="_blank">Post from {post.day}</a>{index >= 2 ? " (additional context)" : null}</li>)}
                  </ul>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </DCard>
  );
}
