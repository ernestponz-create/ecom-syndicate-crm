import type {
  Company,
  Contact,
  ContactNote,
  Deal,
  DealNote,
  Sale,
  Tag,
  Task,
} from "../../../types";
import type { ConfigurationContextValue } from "../../../root/ConfigurationContext";

export interface Db {
  companies: Company[];
  contacts: Contact[];
  contact_notes: ContactNote[];
  deals: Deal[];
  deal_notes: DealNote[];
  sales: Sale[];
  tags: Tag[];
  tasks: Task[];
  configuration: Array<{ id: number; config: ConfigurationContextValue }>;
  invoice_settings: Array<{ id: number; max_total_cents: number }>;
  invoice_settings_history: Array<{
    id: number;
    old_cents: number;
    new_cents: number;
    changed_by_sales_id: number | null;
    changed_at: string;
  }>;
  invoice_contracts: Array<{
    id: number;
    contact_id: number;
    locked_total_cents: number;
    status: "open" | "settled" | "released";
    started_at: string;
  }>;
  invoices: Array<{
    id: number;
    contract_id: number;
    contact_id: number;
    amount_cents: number;
    currency: string;
    status: "sending" | "sent" | "paid" | "void" | "failed";
    hosted_url: string | null;
    invoice_number: string | null;
    recipient_name: string | null;
    recipient_email: string | null;
    sent_by_sales_id: number | null;
    error: string | null;
    created_at: string;
  }>;
}
