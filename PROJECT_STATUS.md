# Vedha Mobiles V2 status

## Implemented

- Original red crown logo and exact supplied invoice header, plus optional legacy A4 and thermal assets.
- Independent React, Vite and TypeScript workspace with Supabase Auth, roles, RLS and migrations.
- Billing counter with product lookup, barcode and IMEI scanning, local drafts, held bills, charge modes, split payments, credit and payment collection.
- Invoice artwork preview, 58 mm, 80 mm, A5 and A4 print layouts, PDF download, invoice history, line returns and authorized non-GST invoice date and time edits with automatic revision history.
- Catalog, categories, serialized phone registration, barcode aliases, category and price labels for billing and stock receipt, stock ledger and quantity-stock purchases.
- Contacts, expenses, repair job cards and parts consumption, repair billing, warranties and claims, cash register and financial summary reports.
- Opt-in development seed, Netlify configuration and setup documentation.

## Verified locally

- Lint, TypeScript checks and the Vite production build pass.
- Eighteen automated tests pass, including barcode stock receipt and retry handling, invoice timestamp edits, category barcode encoding, owner setup, safe seed retries, sale rollback, duplicate submission, serialized sales, returns, role isolation and repair billing in embedded PostgreSQL.
- Four Chromium tests pass. They verify the exact asset hashes, desktop and mobile preview, single-page preview output at each paper size, and the original header embedded in the downloaded PDF. A separate browser check verified Code 128 decoding, two-copy label output and both checkout paths with fixture data.

## Pending

- A dedicated V2 Supabase project or local Docker stack is required for hosted Auth, Storage, email invitations and full PostgREST acceptance testing.
- Test real barcode scanners, camera permissions and shop printer drivers with each paper and sticker size.
- Finish the full master brief, including financial invoice revisions with tax corrections, exchange and credit-note workflows, bulk inventory import, purchase returns and supplier payment transactions, repair advances, customer and supplier statements, cash adjustments, advanced report breakdowns, and a historical migration utility.
- Review supported tax settings and printed documents with the business before live financial use.

No production deployment has been performed.

