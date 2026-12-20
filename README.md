# ClaimCheck

ClaimCheck checks a contractor's interim payment claim in Jira before a quantity surveyor certifies it.

Attach the claim (CSV or .xlsx) to a Jira issue. ClaimCheck reads it against the priced bill of quantities, approved variations and the certificates already issued, then shows what to certify and why: quantities above the BoQ, rates that differ from the contract, arithmetic slips, previous quantities that disagree with the last certificate, short retention, missing advance recovery and more. Every naira (or dollar) of difference between the claim and the recommended certificate is traced to a finding.

## What it does

- **Issue panel:** pick the claim attachment (or paste it), check it, read the findings, line items and valuation, post the review as a comment, and issue the certificate.
- **Project page:** import the BoQ and variations, set the contract terms (retention, advance recovery, materials on site, VAT, withholding tax), and see the certificate ledger with claimed against certified per certificate.
- **Rovo agent and action:** "ClaimCheck QS" answers questions like "Check the claim on CB-14" with a read-only summary. The same action is exposed through Forge's Rovo MCP module.

Defaults follow the FIDIC 1999 Red Book: retention per clause 14.3, advance recovery per clause 14.2 (starts when certified work passes 10% of the contract sum, 25% of each certificate, fully recovered by 90%), materials on site at 80%. All of them can be changed per project.

## Try it

1. Install the app on a Jira Cloud site and open a project.
2. Attach `samples/boq.csv` and `samples/variations.csv` to any issue. Open **ClaimCheck** from the project's tabs (it may be under **More**). On the Contract tab, enter the issue's key, find the files and import both. On Settings, set the advance payment to 28,296,225.
3. Attach `samples/claim-ipc01.csv` to a new issue. Click the apps button beside the issue title and choose **ClaimCheck** to show its panel. In the panel, check it and issue certificate No. 1 (₦21,418,950).
4. After certificate No. 1 is issued, attach `samples/claim-ipc02.xlsx` to another issue, open the panel the same way and check it. The contractor claims ₦37,750,287.50; ClaimCheck recommends ₦23,067,900 and lists the planted errors: a quantity above the BoQ, a rate above the contract rate, an arithmetic slip, an item not in the contract, a previous quantity that disagrees with certificate No. 1, short retention and missing advance recovery.

## Develop

```
npm install
npm test          # engine and service tests
forge deploy      # needs a Forge login
forge install
```

The engine (`src/engine`) has no Forge dependency and runs anywhere. `src/backend` holds the application logic with Jira and storage passed in, so the tests run it against in-memory fakes. `src/frontend` is UI Kit.

## Licence

MIT
