# CeCortex organic launch

Local implementation and evidence, 17 December 2026. Publishing, verification, indexing and group sharing remain pending.

## Visitor journey

The homepage links to the ten pages listed in [the site map](SITE_MAP.md). The examples are fictional. Visitors can switch between the shop and salon with arrow keys and expand the draft with Enter or Space. No microphone, account or model is needed. Start free uses the existing `/login?mode=signup` flow.

The public directory includes 15 pages with unique titles, descriptions and clean canonical URLs. The [social preview](../apps/web/public/brand/cece-share.png) uses Cece’s existing glass logo, Urbanist and Instrument Serif. The homepage and new pages include WebPage structured data. The homepage identifies Cece as a web application. The crawler rules and private response headers supplement the existing access checks. The public contact and credit amounts still come from `creditTopUps.ts`. Credit requests open an email for the visitor to send.

## Owner steps after approving a release

1. Check the public address used at build time. For the current project use `https://cecortex.vercel.app`. Open the root, pricing, guides, the PNG and the sitemap anonymously. Confirm a campaign query has no effect on the canonical. Verify the final host serves the production pages without a staging access prompt.
2. In Google Search Console, use the matching URL-prefix property for `https://cecortex.vercel.app/`. If verification is needed, select HTML file verification. Supply the exact verification file for a separately approved release at the site root. Check the URL given by Google returns the file directly, select Verify and keep the file available. This does not require control of the parent vercel.app domain.
3. In that property, open Sitemaps and submit `sitemap.xml`. Check the result for retrieval errors. Inspect the homepage, pricing and one business page. Compare the canonical selected by Google with the declared canonical. Check that login, auth, account and workspace routes stay out of the submitted list. Submission does not guarantee indexing.
4. Before sharing a link, check its title, description and preview on the intended platform. To discuss a specific use case, link directly to its page. No posts or external preview requests were made in this pass.

## Measurement without new tracking

Use only existing authorized first-party aggregates for the stated purpose. No consented, campaign-level signup attribution was identified in the public site. There is no new tracking script, analytics cookie, session identifier, schema change or capture of prompts, example choices or marketing parameters.

- **Signup.** Count distinct new confirmed accounts in a reporting week, using an authorized aggregate if available. Track first workspaces separately. Do not infer total signups from the admin account listing, which has a page limit. Without a reliable count, report the metric as unavailable.
- **Repeat activity.** For workspaces with their first metered chat in a given week, count those with a metered chat on a different day within the next seven days. Divide by the eligible workspaces after the whole seven-day window has passed. Use an approved internal aggregate of ledger dates and workspace counts. This misses free-only activity and counts metered attempts even when a reply failed.
- **Credit use.** The admin overview shows grants, balances, usage and estimated provider costs. Compare granted credits minus the remaining balance for a consistent cohort at both boundaries. Account for grant adjustments. Exclude incomplete readings and label partial totals. Ledger reads in the current dashboard are capped at 1,000 rows. Use the existing UTC reporting boundary consistently.
- **Discovery.** After verification, review Search Console clicks and impressions per public page alongside the weekly totals. These series cannot attribute an individual signup to a group, visit or keyword. Keep the output aggregated and suppress identifying small groups. Leave measures unavailable where permission or coverage is missing.

## Local evidence

| Check | Outcome |
| --- | --- |
| Targeted public entry, pricing, history and settlement regressions | 29 tests passed across 4 files |
| `pnpm typecheck` | Passed |
| `pnpm test` | 892 tests passed across 90 files, including 588 web tests |
| Isolated production build | Generated 60 of 60 static pages. All 17 application and asset files in this change matched their staged copies. |
| HTTP without JavaScript | Checked 15 unique canonical URLs, 18 local link destinations, campaign parameters, structured data, sitemap, robots, private login, workspace redirect and two unknown paths returning 404. |
| Social preview | HTTP 200, PNG, 1200 × 630, 323,547 bytes. Both card formats use the same image. |
| Isolated browser | 360 and 1366 pixels with JavaScript, plus 360 without JavaScript. Both examples, keyboard navigation, reduced motion, horizontal fit, refresh, Back and both signup paths passed. No application API requests, form submissions or external requests in the final browser checks. |

The isolated copy used the installed dependencies, local copies of the project fonts and a mock empty Android release list. Public signup configuration pointed at loopback. The browser received the local server's HTML directly through Playwright's test transport. It reached the actual create-account form. Account creation, confirmation emails, production configuration, Android release availability and live search or social results were outside this check.

To repeat the targeted tests, run `pnpm --filter @cecortex/web exec vitest run test/organic-launch.test.ts test/public-site.test.ts test/creditHistory.test.ts test/creditSettlement.test.ts`. For browser QA use an isolated local production build with anonymous loopback auth configuration and no provider credentials. Use the same public site origin for the build and test. Run `py -3.11 -B apps/web/test/layout/organic_launch.py` with Chrome, Playwright and Beautiful Soup available. It expects the local server on port 43721 unless `LAUNCH_PORT` is set. Set `LAUNCH_EVIDENCE` to an existing local directory to save the six screenshots.

## Files changed in this pass

Paths are relative to the repository root.

- `apps/web/next.config.ts`
- `apps/web/public/brand/cece-share.png`
- `apps/web/src/app/page.tsx`
- `apps/web/src/app/layout.tsx`
- `apps/web/src/app/robots.ts`
- `apps/web/src/app/sitemap.ts`
- `apps/web/src/app/[slug]/page.tsx`
- `apps/web/src/app/privacy/page.tsx`
- `apps/web/src/app/terms/page.tsx`
- `apps/web/src/app/download/page.tsx`
- `apps/web/src/app/data-deletion/page.tsx`
- `apps/web/src/components/CeCortexLandingPage.tsx`
- `apps/web/src/components/CeCortexLandingPage.css`
- `apps/web/src/components/public/Launch.tsx`
- `apps/web/src/components/public/LaunchContent.ts`
- `apps/web/src/components/public/launch.css`
- `apps/web/src/lib/publicSite.ts`
- `apps/web/test/organic-launch.test.ts`
- `apps/web/test/layout/organic_launch.py`
- `docs/SITE_MAP.md`
- `docs/ORGANIC_LAUNCH.md`
