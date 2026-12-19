# Vedha Mobiles V2

A standalone React, Vite and TypeScript shop workspace with Supabase Auth, PostgreSQL, RLS, atomic RPCs and Storage. The invoice preview opens without an account so the shop can verify its original artwork.

## Run locally

Requires Node.js 22.12+ and npm. Use a separate Supabase development project for authenticated testing.

```powershell
npm ci
Copy-Item .env.example .env
npm run dev
```

Open the development URL shown by Vite. Visit `/bill-preview` or use **Preview bill header** from the billing counter to check the invoice header. The original logo appears on sign-in, in the workspace sidebar and as the app icon. The original bill header appears in the invoice preview, browser print and PDF download at all four paper sizes. Settings can choose the legacy size-specific variants or the editable shop header.

Choose **English** or **हिन्दी** in **Settings → Language** to change the app and invoice labels. The preference is saved in the current browser. Hindi invoice PDFs open the browser print dialog so Devanagari text renders correctly; choose **Save as PDF** there.

## Connect V2 to Supabase

1. Create a separate Supabase project for V2, or start the local Supabase CLI stack with Docker. Use the new project reference throughout setup.
2. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in `.env`. Use the project’s public publishable or anon key. Keep privileged credentials in Supabase server-side secrets.
3. For a hosted development project run `supabase link --project-ref YOUR_V2_PROJECT_REF` and `supabase db push`. For a disposable local V2 stack, run `supabase start` and `supabase migration up`.
4. In Supabase Auth, disable open user signups. Set the app’s base URL and allow its `/reset-password` redirect. Configure Auth email delivery. For local testing the app defaults to `http://localhost:5173`.
5. In **Authentication → Users** in the V2 dashboard, create the owner’s sign-in account or locate the account you already created. Copy its **User UID**. Open [bootstrap-owner.sql](supabase/bootstrap-owner.sql), replace `REPLACE_WITH_V2_AUTH_USER_UUID` with that UID and run the script in the V2 **SQL Editor** to link the account to the shop.
6. If you want sample products, run [seed.sql](supabase/seed.sql) in the same development project after linking the owner. If the seed reports that it cannot find an active owner, go back to step 5. You can sign in with an empty catalog whenever the owner account is ready.

After applying the database migrations, set the Edge Function’s `APP_ORIGIN` secret to the exact app origin and deploy with `supabase functions deploy create-staff --project-ref YOUR_V2_PROJECT_REF`. The function validates the caller’s session and shop role. From **Staff Management → Create staff account**, enter the name, email address, password and role. Staff can sign in immediately without an email confirmation step. Only the owner can create an Admin account.

The assignable roles are **Admin**, **Manager**, and **Staff**. Admin and Manager can manage billing, sales, dashboard, settings, and shop operations. The Owner and Admin manage team access, and only the Owner can manage Admins. Staff use Billing Counter to scan items, select or add checkout customers, take payment at checkout, and print their own receipts. Apply the [billing permissions migration](supabase/migrations/202601010014_billing_only_staff.sql) after the [staff roles migration](supabase/migrations/202601010013_staff_roles.sql).

Use **Staff Management → Delete user** to revoke a user’s access to the shop and remove them from the staff list. The original membership and sign-in record preserve references in invoices and repairs. Apply the [staff deletion migration](supabase/migrations/202601010015_delete_staff.sql) to enable the action.

In **Billing Counter**, choose **Warranty billing** to set the coverage dates per item and include them on the printed bill and PDF. Registered devices carry their IMEI or serial from inventory, and other products can include a model, variant, or serial entered at checkout. Use **Warranty claims** to find an item by invoice number, IMEI, or serial and open a claim within its coverage dates. Apply the [warranty billing migration](supabase/migrations/202601010016_warranty_billing.sql) before using the new flow.

For phone inventory, create or use a product category named **Mobile Phones** (the legacy **Phones** name is also supported) and assign each phone model to it. **Mobile Inventory → Register device** lists active, non-service products in that category, including products whose stock type is Quantity. Register each phone by IMEI or serial before billing it; registering a device uses existing untracked phone stock when available, otherwise it adds one unit. IMEIs must contain exactly 15 digits; the check-digit calculation is not enforced. Each registration gets its own barcode; print it from the device row and scan it at the counter to add that exact phone directly. Apply the [phone-category device migration](supabase/migrations/202601010018_phone_category_devices.sql), [category-name update](supabase/migrations/202601010019_mobile_phones_category.sql), [device barcode migration](supabase/migrations/202601010020_device_barcodes.sql), and [15-digit IMEI migration](supabase/migrations/202601010024_imei_length_only.sql) before using this flow.

Use **Inventory → Spare Parts** to add, edit, search, or delete spares, set their category, selling price, optional purchase cost and GST, record their available quantity, and list compatible phone models. **Original** and **Compatible** categories are created automatically; the owner can add, rename, or remove categories and assign them to spares. Set a selling price for existing spares before adding them to a bill. Billing Counter includes the spare catalog; stock is reduced on the first payment and returned to stock when a billed spare is returned and restocked. Apply the [spare inventory migration](supabase/migrations/202601010021_spare_inventory.sql), [spare billing migration](supabase/migrations/202601010022_spare_parts_billing.sql), and [spare categories migration](supabase/migrations/202601010023_spare_part_categories.sql) before using these features.

Use **Customer Requests** at the counter to record a customer's contact details, requested product, quantity, and notes when an item is not stocked or is out of stock. Update requests as they are ordered, received, or completed, and export the filtered list to CSV or Excel. This tracks interest only; it does not create an invoice or reserve stock. Apply the [customer requests migration](supabase/migrations/202601010025_customer_requests.sql) before using the page.

Click a sortable column heading in any data table to sort ascending; click it again to reverse the order.

Data tables offer CSV and Excel export for all rows matching the current page filters, not only the visible page of results. Action-only columns are excluded from exports.

If app-created staff see **No active staff membership**, apply [the staff metadata migration](supabase/migrations/202601010012_staff_auth_metadata.sql) in the V2 SQL Editor and ask them to click **Retry**. It restores the role originally assigned in the app. For accounts created directly in **Authentication → Users**, fill in the User UID, display name, and intended role in [link-existing-staff.sql](supabase/link-existing-staff.sql) and run it in the V2 SQL Editor.

[Supabase database functions](https://supabase.com/docs/guides/database/functions) · [Supabase Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security)

## Scanner and printer setup

- Set USB or Bluetooth scanners to keyboard-wedge mode with Enter or Tab as the suffix. Use F3 to focus the scan field and scan a registered barcode or IMEI. Use the camera scanner on HTTPS or localhost with camera permission.
- Select 58 mm, 80 mm, A5 or A4 on the invoice. In the browser print dialog, choose the matching printer stock, actual size, and turn off browser headers and footers. The thermal document uses smaller type and repeats shop contact details for legibility.
- For barcode stickers, choose the stock dimensions under Barcode Labels. Print at actual size and check one label with the scanner before a large run. Some thermal drivers require a custom page size in the printer settings.
- The header files come from the original local project. Their contact information is part of the artwork. Switch to the editable header if the business name, contact details or tax registration change.

## Verification

```powershell
npm run lint
npm run typecheck
npm run test
npm run build
npx playwright install chromium
npm run test:e2e
```

The integration suite applies the actual migrations to an embedded PostgreSQL database with Supabase Auth and Storage test fixtures. A V2 Supabase environment is required to verify hosted Auth, staff sign-in, the PostgREST API, and Storage. Hardware requires separate verification.

## Deploy V2

Create an independent GitHub repository and a new Netlify site, then import that repository into Netlify. `netlify.toml` sets the build command, `dist` publication folder, and SPA redirects. Set the two V2 frontend environment variables in Netlify. Update the Auth redirect allowlist, optional custom domain, and Edge Function origin for the new site before creating staff accounts.

## Existing data

Export approved source records to a staging environment if migration is later authorized. Map old product, customer and invoice IDs to V2, and reconcile item quantities, taxes, outstanding balances, and invoice numbering before any production import. Historical sales need their recorded costs and tax snapshots. Staff accounts need Supabase-supported migration or invitations. The current project includes a development seed and data export for selected views. A full old-system import utility remains pending.

See [Database design](docs/database.md) and [Project status](PROJECT_STATUS.md).

