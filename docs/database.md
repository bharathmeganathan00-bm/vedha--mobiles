# V2 database design

Shop membership connects an Auth user to a shop and role. Access policies look up active membership on every protected operation. Products, customers, suppliers and sales use shop-aware foreign keys to enforce record ownership. The `create-staff` Edge Function verifies the caller’s session and shop role before creating a confirmed email-and-password account. Supabase Auth writes app metadata after inserting the user, so the provisioning trigger handles both events in the same transaction. The affected user can retry missing membership using the role stored by the Auth admin API.

| Area | Records |
| --- | --- |
| Catalog | Products, categories, normalized scan codes and serialized mobile units |
| Stock | Append-only stock movements, private current costs, and purchase records |
| Billing | Invoice headers, item and shop snapshots, payments, returns, warranty records and invoice revisions |
| Repairs | Repair jobs, part consumption, warranty claims and linked final invoices |
| Shop | Settings, expenses, cash registers and audit logs |

Currency values are integers in paise. GST rates are stored in basis points. Exclusive GST rounds tax per line and inclusive GST rounds the taxable component per line. Reports use the stored invoice amounts and historical costs. Quantity stock uses a rolling weighted average rounded to a paise. Serialized costs are recorded for each phone. A restocked return restores its original item cost into the rolling average. Sales, returns, receipts and device operations use transactions and shop-scoped advisory locks with row checks. Request UUIDs make bill creation, collections and returns safe to retry.

RLS policies expose purchase records only to purchase roles and keep cost tables outside the public API schema. Reports calculate cost-sensitive totals in a role-checked database function. Full invoice revisions use idempotent request UUIDs and store before-and-after snapshots of invoice lines, payments, and returns. Replaced lines remain superseded for return and warranty history; return records remain attached while refund totals can be revised and are allocated to those records. Stock and active warranty state are reconciled transactionally. Run the database suite after permission or transaction changes.

The original A5 artwork is the default on all formats, and the original A4 and 80 mm variations are available in settings. Invoices snapshot their shop details. Custom logos are stored in a private shop-scoped bucket with signed read URLs.

