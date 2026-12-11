# How to A/B test a block in Payload CMS

This guide follows a booking link from its first draft to a shared winner. Start with the [demo setup](docs/integration.md#run-the-demo) or use an existing page in a project with [Payload Block Experiments](README.md) installed.

## Find an experiment

Open the Payload dashboard and look for **Experiments**. Search by name or goal and use the status filters. Selecting a past page run opens its own results. Only the current run can change traffic. On the official Website template, open **Pages**, choose a page, then open **Content** and expand a block. The generated **Link clicked** goal measures clicks on CMS links within that experiment.

## Create a test from an existing block

1. Open a page in the admin and save any pending changes as a draft. On the block you want to test, click **Create experiment from this block**. Confirm to replace that block in the draft. Cancel to leave it in place.
2. Click **Open experiment**. Give it a name other editors can recognize. A contains the original content. B starts as an editable copy. To add C, duplicate a variant row using the native array menu. To compare block types, replace the content of one variant with another registered block.
3. Choose a conversion goal. Set each traffic allocation to a whole number and make the total 100. Save your changes. Under **Experiment results**, use the **Preview** link in each variant’s row. Preview requires an editor session and is excluded from measurement.
4. Review the affected pages. Click **Activate** and confirm. Publish the page draft when you want this placement to go live. Placements already published start participating on activation.

## Reuse the test and see it as a visitor

On another page or child page, click **Add Layout**, insert **A/B Experiment**, and select the experiment by name and state. Save the draft and publish it when ready. A child page participates when it contains a placement.

Open both URLs in the same private browser window. You will see the same variant of that experiment at each placement. A different browser profile gets an independent assignment and may happen to receive the same variant. In the demo, click **Allow analytics** to enable measurement. The booking block includes a schedule control and a booking link.

## Read the results

Open the experiment and click **Refresh results**. **Traffic** shows the configured allocation. **Exposed visitors** counts distinct visitors with a recorded exposure per variant. Traffic allocation alone does not count as an exposure. An exposure is recorded when a visitor with consent sees the block in an active tab or interacts with its goal. Each visitor contributes at most one exposure per placement over the life of the experiment. Seeing two placements can count as two exposures from one visitor.

The demo goal is **Booking link click**. The click is attributed to the placement containing the link. Each visitor contributes at most one conversion per placement. One conversion from two exposures gives a rate of 50%. A dash means there is no denominator. If the query fails, the panel displays **Results unavailable**.

## Schedule a test

When **Schedule traffic** is available, save your changes, check the displayed time zone and choose the start and optional end. An end pauses traffic and serves the control. Review the results before choosing a winner. **Review required** means a scheduled action could not run. Check whether the test is still active and pause it manually if necessary. See [Scheduling](docs/scheduling.md).

## Decide whether you have enough evidence

Open **Advanced statistics** when your site has enabled it. Use **Sample size and duration** to plan a two-variant test. The calculator does not change traffic. The report counts assigned visitors, including those who never saw the block. Only visitors with a complete conversion window enter the sequential comparison.

**Waiting for more data** means the test needs more assignments or follow-up time. **Review data quality** means you should check tracking and the traffic split before drawing conclusions. **No clear difference yet** can still include a meaningful improvement or loss. Use the daily charts and segments for follow-up questions. Review the [evidence guide](docs/advanced-statistics.md) before releasing a winner.

For full-page runs, choose a click goal for interactions or a server-confirmed goal for outcomes such as a saved form. A click alone cannot complete a server-confirmed goal.

## Pause, choose a winner or edit one copy

- **Pause** serves the first variant and stops measurement. Resuming restores previous assignments. Content, variant IDs, weights and the goal are fixed after the first activation. Create a new experiment to test changes to them.
- **Finish and choose winner** asks you to select a variant and confirm the affected pages. Every linked placement serves the winner on its next load, including for visitors previously assigned elsewhere. Historical results remain available.
- **Convert winner to a regular block** creates an editable copy at that position in the page draft. Edit and publish it on your own schedule. Other placements stay linked.
- **Delete** is available for a draft experiment with no placements in published pages or current drafts. Experiments that have started retain their history.

## Target an audience

In **Audience**, choose device, locale or campaign and the percentage of eligible traffic that participates. A 20% participation setting and a 50/50 variant split enrolls about 10% of eligible visitors in each variant. The rest see the baseline and generate no experiment exposures. Eligibility is evaluated for the current context; a returning eligible visitor gets the same variant. The demo uses English and remembers a valid UTM campaign for the browser session.

For two tests that must not overlap, give both the same **Mutual exclusion group** within their tenant. Reserve the first half for one and the second half for the other. Participation then applies within that half. A paused test keeps its reservation. **Exclude traffic in page experiments** also suppresses measurement for both the original and treatment of a page test. The placement panel lists pages with overlapping tests. Configure these settings before activation.

## Measure something on another page

Select a registered business goal such as **Demo request submitted** and set its attribution window (1–90 days). In the example, allow analytics, view a participating block, follow **Request a demo**, then submit the form. A successful submission credits each eligible active experiment once, using its most recent qualifying placement in the same tenant. Each visitor can convert once per placement. A booking-link click and a confirmed reservation require distinct goals.

Open **Results by page and placement** to see observed page totals and individual rows. Converted visitors / visitors counts distinct people in that row. Conversions / exposures counts converted placements per exposed placement for those visitors. One person can see two placements. Adding their visitor totals would count that person twice.

## Compare and share

Save both variants, open **Compare variants**, select the page, choose the left and right variants and switch between mobile and desktop widths. Open or copy either **Review link** for another authorized editor. The link follows the saved page draft and variant; preview does not record measurements. Removing the preview query returns to the public page.

## Restore a previous release

After finishing, select **Restore variant**, enter a reason and confirm **Roll back release**. Every linked placement serves the restored variant on its next request. Detaching a placement uses the currently live variant. The original winner, experiment end time, observations and release history remain available.
