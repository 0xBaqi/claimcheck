# ClaimCheck privacy policy

Last updated: 20 December 2026

ClaimCheck is a Forge app for Jira Cloud, made by Abdulbakky Agboola (Baronal Labs). This page says what data it uses and where that data goes.

## What ClaimCheck reads

- The CSV and .xlsx files you choose from a Jira issue's attachments, and any text you paste into the app.
- The issue's key, summary, project and attachment details, and your permissions on it.

ClaimCheck calls Jira as the signed-in user, so it can only read what that user can already see.

## What ClaimCheck stores

In Atlassian's Forge storage, for your site:

- The contract: bill of quantities, variations and settings, and the names of the files they came from.
- Certificates: quantities, amounts, dates, issue keys, claim file names, and the Atlassian account ID of the person who issued each one.
- A summary of the last check on each issue.

It does not store names, email addresses or profile details from Atlassian accounts, and it does not keep copies of the attached files. Text inside the files you import, such as item descriptions, is stored as part of the contract.

In Jira, ClaimCheck adds review and certificate comments, and saves the certificate number, amounts and date on the issue, when a user asks it to.

## Where data goes

ClaimCheck runs on Atlassian's Forge platform and makes no calls to servers outside Atlassian. It has no analytics or advertising, and data is not sold or shared. If you use ClaimCheck through Rovo, Atlassian processes that conversation under its own terms. If an admin lets other AI tools use ClaimCheck, the results go to those tools.

If something fails, technical error details are written to Forge's app logs, which the developer can read to fix the problem.

## Keeping and deleting data

Data stays in Forge storage while the app is installed. After it is uninstalled, Atlassian handles the stored data under its Forge data retention rules. Comments and issue data in Jira stay until you delete them there.

## Questions

Open an issue at https://github.com/0xBaqi/claimcheck/issues. Do not include confidential contract data.
