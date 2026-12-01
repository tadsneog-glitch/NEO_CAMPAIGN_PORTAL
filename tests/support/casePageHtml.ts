/** Synthetic NLRB case page with the same structure as real pages (fictional parties). */
export interface P { side: string; type: string; name: string; firm?: string; city?: string; state?: string }
export function casePageHtml(participants: P[], docket: [string, string, string][] = []): string {
  const rows = participants.map((p) => `<tr> <td><b> ${p.side}</b><br/>${p.type}<br/> ${p.name}<br/>${p.firm ? ` ${p.firm.replace(/&/g, "&amp;")}<br/>` : ""} </td> <td> 1 Main Street<br/> ${p.city ?? "Sampleton"}, ${p.state ?? "OH"}<br/> 44101<br/> </td> <td> (555)555-0100<br/> </td> </tr> <tr><td colspan="3">&nbsp;</td></tr>`).join(" ");
  const drows = docket.map(([d, doc, by]) => `<tr> <td>${d}</td> <td><a href="#">${doc}</a></td> <td>${by}</td> </tr>`).join(" ");
  return `<html><body><h2>Docket Activity</h2> <hr/> <table class='docket-activity-table views-table'> <thead><tr><th>Date</th><th>Document</th><th>Issued/Filed By</th></tr></thead> <tbody> ${drows} </tbody> </table>
<h2>Participants</h2> <hr/> <table class='Participants views-table case-decisions-table'> <thead> <tr> <th>Participant</th> <th>Address</th> <th>Phone</th> </tr> </thead> <tbody> ${rows} </tbody> </table> <h2>Related Cases</h2></body></html>`;
}
