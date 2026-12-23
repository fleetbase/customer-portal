> v0.2.0 ~ "The customer portal, redesigned"

---
## New

**A new portal.** A top bar with the courier's name and logo, Home, Orders, Billing, Support and Documents, a New order button and an account menu. On a phone, bottom tabs (Home, Orders, New, Billing, More). Light, dark and phone layouts throughout.

**Home.** The delivery on its way on a live map, "Needs you" (overdue and due invoices, tickets waiting on the customer, an unfinished order) and recent orders. Each person can arrange the sections, turn counts, invoices and tickets on or off, and add cards from other extensions. Home says when a booked order is waiting for a courier.

**Orders.** Search, Active / Delivered / All, a table on a computer and cards on a phone, and a map view. Order details sit beside a live map with progress, route, activity, items, documents, share, reschedule and cancel. Cancelling keeps the customer's reason and cancels through Fleet-Ops; orders link to their invoice.

**New order.** Four steps (where, what, when, Service Quote) with saved places, documents and Save for later. The map draws the real road between stops, Pick on the map works as in Fleet-Ops (tap, drag the pin, use the address), and customers can use Google Maps when the organization has a key. New address and Add an item open beside the panel on a computer and as sheets on a phone.

**Billing, Support and Documents.** Invoices paid on the page; the billing total leaves out drafts and void invoices. Tickets with replies, photos and files can be opened again, and show their order; courier-only notes never reach customers. Documents, Address book, Notifications, Account and Members.

**Members.** Only a company account's admins add or remove people, change roles or resend sign-in links. Adding an email that already has an account asks first, and new members get an email to choose a password or sign in.

**Emails to customers.** About their orders, invoices, tickets and files, each only when the account keeps that choice on, and never when Fleet-Ops or Ledger already wrote about it:
- "Running late" and "Driver almost there", at most once per order per day, when Fleet-Ops sends those events.
- Daily invoice reminders: two days before due, the day after, then every 7 days up to three times; none for paid invoices or when Ledger already reminded that day.
- An import sends each account one "N orders were booked for you" email instead of one per order.
- Times use the person's time zone, else the courier's. The courier's team hears when a customer reopens a ticket.

**Sign-in.** Shows the courier's name and logo, offers another way for the second step, and resets a password with an emailed code on the portal's own reset page.

**For couriers.** The portal's settings in the console use the console's settings layout and save bar.

---
## Fixed

- Two-factor sign-in, email verification and password reset open again.
- Customers can no longer list or convert other customers' contacts.
- Order details show on phones; custom fields are saved; ticket and tracking links lead back to their page; a ticket no longer links to an order that is gone.

---
## Upgrading

- No migrations.
- Reminders and digests run from Laravel's scheduler (invoice reminders daily at 08:30), which Fleetbase already runs.
- **Requires** fleetbase/core-api **^2.1.0**, `@fleetbase/ember-core` and `@fleetbase/ember-ui` **^0.5.0**, console **>=0.10.0**, Fleet-Ops 0.7 or 0.8 and Ledger 0.1 or 0.2.
- The old portal frame, dashboard cards and modals are removed.

---
## Need help?
- [GitHub Discussions](https://github.com/fleetbase/fleetbase/discussions)
- [Discord](https://discord.gg/HnTqQ6zAVn)
---
