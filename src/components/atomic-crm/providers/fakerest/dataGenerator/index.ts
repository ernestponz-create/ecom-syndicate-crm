import { generateCompanies } from "./companies";
import { generateContactNotes } from "./contactNotes";
import { generateContacts } from "./contacts";
import { generateDealNotes } from "./dealNotes";
import { generateDeals } from "./deals";
import { finalize } from "./finalize";
import { generateSales } from "./sales";
import { generateTags } from "./tags";
import { generateTasks } from "./tasks";
import type { Db } from "./types";

export default (): Db => {
  const db = {} as Db;
  db.sales = generateSales(db);
  db.tags = generateTags(db);
  db.companies = generateCompanies(db);
  db.contacts = generateContacts(db);
  db.contact_notes = generateContactNotes(db);
  db.deals = generateDeals(db);
  db.deal_notes = generateDealNotes(db);
  db.tasks = generateTasks(db);
  db.configuration = [
    {
      id: 1,
      config: {} as Db["configuration"][number]["config"],
    },
  ];
  finalize(db);

  db.invoice_settings = [{ id: 1, max_total_cents: 1_000_000 }];
  db.invoice_settings_history = [];
  const demo = db.contacts[0];
  db.invoice_contracts = demo
    ? [
        {
          id: 1,
          contact_id: demo.id as number,
          locked_total_cents: 1_000_000,
          status: "open",
          started_at: "2026-12-01T15:00:00.000Z",
        },
      ]
    : [];
  db.invoices = demo
    ? [
        {
          id: 1,
          contract_id: 1,
          contact_id: demo.id as number,
          amount_cents: 400_000,
          currency: "USD",
          status: "paid",
          hosted_url: "https://invoice.example.com/pay/demo-paid",
          invoice_number: "INV-DEMO-1",
          recipient_name: `${demo.first_name} ${demo.last_name}`,
          recipient_email: demo.email_jsonb?.[0]?.email ?? null,
          sent_by_sales_id: 0,
          error: null,
          created_at: "2026-12-01T15:00:00.000Z",
        },
        {
          id: 2,
          contract_id: 1,
          contact_id: demo.id as number,
          amount_cents: 250_000,
          currency: "USD",
          status: "sent",
          hosted_url: "https://invoice.example.com/pay/demo-open",
          invoice_number: "INV-DEMO-2",
          recipient_name: `${demo.first_name} ${demo.last_name}`,
          recipient_email: demo.email_jsonb?.[0]?.email ?? null,
          sent_by_sales_id: 0,
          error: null,
          created_at: "2026-12-10T15:00:00.000Z",
        },
      ]
    : [];

  return db;
};
