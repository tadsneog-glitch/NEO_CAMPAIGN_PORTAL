# Website widget (embed)

A public, live list of NLRB cases from the portal that can be placed on any website, including one built with Hostinger. Each case opens the full portal in a new tab.

## Getting the code
Open **/widget** on the portal (also linked from the site footer and Admin). Then:
1. Choose the case type, status, state, optional search, number of cases (3, 5, 10, 15 or 25) and layout (detailed or compact).
2. Check the preview.
3. Copy one of the two snippets.

| Option | Code | Use when | Height |
| --- | --- | --- | --- |
| A, simple frame | `<iframe src="…/embed/cases?…">` | Any builder, including Hostinger Website Builder | Fixed, sized for the chosen number of cases on desktop; scrolls inside on narrow phones |
| B, auto-sizing | `<div data-neo-portal-widget …></div>` + `<script src="…/embed.js" async>` | WordPress and builders that allow scripts | Fits its content on every screen size |

Option B's script (`public/embed.js`) only builds the iframe and sets its height. The widget page sends its height to the host page with `postMessage`, and the script accepts only messages from the portal's own origin. No cookies, tracking or personal data are involved.

`data-` options for Option B:
- `data-type`: `RC`, `R_ALL`, `ULP` or `ALL`;
- `data-status`: `open`, `closed` or `all`;
- `data-state`: a two-letter code;
- `data-q`: search text;
- `data-limit`: 3, 5, 10, 15 or 25;
- `data-view`: `list` or `compact`;
- `data-title`: an accessible title for the frame.

## Hostinger
**Website Builder** (per Hostinger's help article "Hostinger Website Builder: How to Embed Custom Code"):
1. Open the **Add elements** panel on the left and drag **Embed code** onto the page.
2. Click the element, choose **Enter code**, paste **Option A**, and click **Embed code**.
3. Resize the element to about the preview's height, and check the mobile view.
4. **Update** the website. If the widget doesn't show online, clear the browser cache.

**WordPress on Hostinger:** add a **Custom HTML** block and paste Option B (or A), then publish.

**Menu link:** add a navigation item, for example "Campaign Portal", that points to the portal's address.

## What it shows
Only public case fields: employer, case number, status, union, proposed unit size (representation cases), city and state, filing date. Also the scope, the total count, the last-verified time and an attribution line.

Never member or account data, staff-only phone numbers, admin notes or private bookmarks.

## Security: which sites may show it
- `/embed/*` may be framed by the portal itself (`'self'`) and the origins in `EMBED_ALLOWED_ORIGINS`.
- Every other route sends `X-Frame-Options: DENY` and `frame-ancestors 'none'`, so account, admin and member pages can't be framed anywhere.
- **Current setting:** `render.yaml` sets `EMBED_ALLOWED_ORIGINS=https://www.neoconsultinggroup.org https://neoconsultinggroup.org https://www.neolaborconsultinggroup.com https://neolaborconsultinggroup.com` on the web service. The widget works on both company websites (with or without "www"); if the neolaborconsultinggroup.com page is later moved to neoconsultinggroup.org, the same embed code works there unchanged.
- **While the site is under construction:** Hostinger's editor and preview use a temporary address, so the widget may show as a blank box there until the site is published on neoconsultinggroup.org. To test on a temporary address, add it to `EMBED_ALLOWED_ORIGINS` on the web service (space-separated; wildcards such as `https://*.example.com` are allowed) and redeploy, since the header is fixed at build time. Remove it again after launch.
- If unset, the default is any https site.

## If the portal moves to its own address
After switching to, for example, `https://portal.neoconsultinggroup.org`, update `NEXT_PUBLIC_SITE_URL` and copy fresh snippets from `/widget`. Pasted snippets contain the full portal address.

## Tested (2026-12-04, locally)
A stand-in company site on a different origin, with both snippets pasted as generated, loaded a local copy of the portal holding 25 production cases. Desktop and iPhone-size checks:
- both widgets loaded with no console errors;
- Option B sized itself to its content (431 px desktop, 549 px phone, compact with 5 cases);
- Option A at 910 px fit 10 detailed cases on desktop and scrolls inside on a phone;
- `/widget` generated matching code, copy worked and the preview loaded.

Not yet tested inside a real Hostinger site: the company website is under construction.
