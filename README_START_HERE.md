# NEO CAMPAIGN PORTAL — Claude Code starter package

1. Create a project folder named NEO_CAMPAIGN_PORTAL on your computer and extract these files into it.
2. Keep the file named CLAUDE.md at the project root. It is the persistent project specification, not the starter chat message.
3. Open that folder in Claude Code.
4. Copy the full contents of START_NEO_PORTAL.txt into the Claude Code chat and submit it.
5. Claude should begin implementation. Provide requested service credentials through the provider's secure environment configuration, never by adding passwords or keys to CLAUDE.md.

This package contains instructions to build the portal. It is not a deployed portal and does not start automatic monitoring by itself. Deployed ingestion workers and scheduled jobs are required for continuous updates.

## Decisions already specified
- Guests can use all public information without registration.
- Registered members complete a profile; their photo is optional and profile private by default.
- Eight core list fields: employer, union, bargaining-unit employees, location, employer legal representative, union YTD record, employer-attorney YTD record, filing date.
- Active RC cases are the default view, with broader NLRB case filters and a historical archive.
- Annual records use verified certified RC election outcomes by default, with transparent methodology and evidence.
- Suggested refresh goals: cases hourly, news/social every two hours, legislation every six hours, nightly reconciliation. Platform access and upstream limits determine actual coverage.
- Sharing uses public URLs, social previews and a website embed.

## Official research starting points
- https://www.nlrb.gov/advanced-search
- https://www.nlrb.gov/cases-decisions/cases
- https://www.nlrb.gov/reports/nlrb-case-activity-reports/representation-cases
- https://www.nlrb.gov/last-two-weeks-activity
- https://api.congress.gov/

These are source entry points, not a guarantee of unrestricted automated access or complete fields. Claude must validate source availability, supported methods and current documentation during implementation.
