-- Official news sources: NLRB RSS feeds and the Federal Register API.
alter table articles add column source_id text references sources(id);
alter table articles add column external_id text;           -- the source's own id (RSS guid / FR document number)
alter table articles add column raw jsonb;                  -- source item as received (untrusted text)
alter table articles add column updated_at timestamptz not null default now();
create unique index articles_source_identity on articles (source_id, external_id) where source_id is not null;
create index articles_published_idx on articles (published, published_at desc);

insert into sources (id, name, url, state, cadence, coverage, setup_path) values
 ('nlrb-rss', 'NLRB RSS feeds (press releases, decisions, GC memos)', 'https://www.nlrb.gov/resources/rss-feeds', 'inactive_not_built',
  'Goal: every 2 hours', 'Latest items of NLRB press releases, announcements, Board decisions, ALJ decisions, appellate court decisions and General Counsel memos (each feed shows its 10 most recent).',
  'Runs on the worker (job news-sync)'),
 ('federal-register', 'Federal Register API', 'https://www.federalregister.gov/developers/documentation/api/v1', 'inactive_not_built',
  'Goal: every 2 hours', 'Rules and proposed rules from the NLRB, Wage and Hour Division, OLMS, OSHA and EEOC.',
  'Runs on the worker (job news-sync)')
on conflict (id) do update set name = excluded.name, url = excluded.url, cadence = excluded.cadence, coverage = excluded.coverage, setup_path = excluded.setup_path;

insert into job_schedules (job, cron) values ('news-sync', '41 */2 * * *') on conflict (job) do nothing;
