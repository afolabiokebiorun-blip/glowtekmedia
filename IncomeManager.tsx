import { useMemo, useState } from "react";
import { Download, Loader2, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import DocumentManager from "@/components/accounting/DocumentManager";
import PeriodFilter from "@/components/accounting/PeriodFilter";
import { useAccountingSettings, useChartOfAccounts, useFinanceRole, useIncomeEntries } from "@/hooks/useAccounting";
import { formatMoney, inRange, presetRange, toISODate, type PeriodRange } from "@/lib/accounting/calc";
import { exportCSV, exportExcel, exportPDF } from "@/lib/accounting/exporters";
import {
  ENTRY_STATUSES,
  PAYMENT_METHODS,
  type IncomeEntry,
  type EntryStatus,
  type PaymentMethod,
} from "@/types/accounting";

const schema = z.object({
  entry_date: z.string().min(1, "Date is required"),
  customer: z.string().trim().max(160).optional(),
  invoice_number: z.string().trim().max(80).optional(),
  account_id: z.string().uuid().nullable(),
  description: z.string().trim().max(1000).optional(),
  amount: z.number().nonnegative("Amount cannot be negative").max(1_000_000_000),
  vat_amount: z.number().nonnegative().max(1_000_000_000),
  tax_amount: z.number().nonnegative().max(1_000_000_000),
  amount_received: z.number().nonnegative().max(1_000_000_000),
  bank: z.string().trim().max(120).optional(),
  reference: z.string().trim().max(120).optional(),
  notes: z.string().trim().max(2000).optional(),
});

const emptyForm = () => ({
  entry_date: toISODate(new Date()),

  customer: "",

  invoice_number: "",

  account_id: null as string | null,

  income_source: "manual",

  branch: "",

  department: "",

  received_by: "",

  description: "",

  amount: 0,

  vat_amount: 0,

  tax_amount: 0,

  amount_received: 0,

  payment_method: "bank_transfer" as PaymentMethod,

  bank: "",

  reference: "",

  payment_status: "paid",

  posting_status: "draft",

  status: "paid" as EntryStatus,

  notes: "",
});

const PAGE_SIZE = 15;

export const IncomeManager = () => {
  const { income, create, update, softDelete, loading } = useIncomeEntries();
  const { accounts } = useChartOfAccounts();
  const { settings } = useAccountingSettings();
  const { canEdit, canDelete } = useFinanceRole();

  const symbol = settings?.currency_symbol ?? "₦";
  const revenueAccounts = accounts.filter((a) => ["revenue", "other_income"].includes(a.account_type));

  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<IncomeEntry | null>(null);
  const [form, setForm] = useState(emptyForm());
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [range, setRange] = useState<PeriodRange>(presetRange("this_year"));
  const [rangeKey, setRangeKey] = useState("this_year");
  const [page, setPage] = useState(1);
  const [sortDesc, setSortDesc] = useState(true);

  const accountName = (id: string | null) => accounts.find((a) => a.id === id)?.name ?? "Uncategorised";

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = income.filter((i) => {
      if (!inRange(i.entry_date, range)) return false;
      if (statusFilter !== "all" && i.status !== statusFilter) return false;
      if (!q) return true;
      return [
        i.customer,
        i.invoice_number,
        i.reference,
        i.description,
        i.bank,
        i.category,
        accountName(i.account_id),
        String(i.amount),
        i.entry_date,
      ]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });
    return rows.sort((a, b) =>
      sortDesc ? b.entry_date.localeCompare(a.entry_date) : a.entry_date.localeCompare(b.entry_date),
    );
  }, [income, search, statusFilter, range, sortDesc, accounts]);

  const pageRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const total = filtered.reduce((a, r) => a + Number(r.amount || 0), 0);

  const openNew = () => {
    setEditing(null);
    setForm(emptyForm());
    setOpen(true);
  };

  const openEdit = (row: IncomeEntry) => {
    setEditing(row);
    setForm({
      entry_date: row.entry_date,
      customer: row.customer ?? "",
      invoice_number: row.invoice_number ?? "",
      account_id: row.account_id,
      description: row.description ?? "",
      amount: Number(row.amount),
      vat_amount: Number(row.vat_amount),
      tax_amount: Number(row.tax_amount),
      amount_received: Number(row.amount_received),
      payment_method: row.payment_method,
      bank: row.bank ?? "",
      reference: row.reference ?? "",
      status: row.status,
      notes: row.notes ?? "",
    });
    setOpen(true);
  };

  const applyVat = () => {
    const rate = Number(settings?.vat_rate ?? 0) / 100;
    setForm((f) => ({ ...f, vat_amount: Number((f.amount * rate).toFixed(2)) }));
  };

  const save = async () => {
    const parsed = schema.safeParse(form);
    if (!parsed.success) {
      toast.error(parsed.error.errors[0]?.message ?? "Please check the form");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        ...form,
        customer: form.customer || null,
        invoice_number: form.invoice_number || null,
        description: form.description || null,
        bank: form.bank || null,
        reference: form.reference || null,
        notes: form.notes || null,
        category: accountName(form.account_id),
      };
      if (editing) {
        await update.mutateAsync({ id: editing.id, ...payload });
        toast.success("Income record updated");
      } else {
        const id = await create.mutateAsync(payload);
        setEditing({ ...(payload as unknown as IncomeEntry), id });
        toast.success("Income record created — you can now attach documents");
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save record");
    } finally {
      setSaving(false);
    }
  };

  const exportRows = () =>
    filtered.map((i) => ({
      Date: i.entry_date,
      Customer: i.customer ?? "",
      Invoice: i.invoice_number ?? "",
      Category: accountName(i.account_id),
      Description: i.description ?? "",
      Amount: Number(i.amount),
      VAT: Number(i.vat_amount),
      Tax: Number(i.tax_amount),
      "Payment Method": i.payment_method,
      Bank: i.bank ?? "",
      Reference: i.reference ?? "",
      Status: i.status,
    }));

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
          <CardTitle className="text-base">Income Records</CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm">
                  <Download className="mr-2 h-4 w-4" /> Export
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => exportCSV(exportRows(), "income-records")}>CSV</DropdownMenuItem>
                <DropdownMenuItem onClick={() => exportExcel(exportRows(), "income-records", "Income")}>
                  Excel
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() =>
                    exportPDF({
                      company: settings?.company_name,
                      title: "Income Records",
                      subtitle: `${toISODate(range.from)} → ${toISODate(range.to)}`,
                      fileName: "income-records",
                      sections: [
                        {
                          head: ["Date", "Customer", "Category", "Amount", "Status"],
                          body: filtered.map((i) => [
                            i.entry_date,
                            i.customer ?? "",
                            accountName(i.account_id),
                            formatMoney(Number(i.amount), symbol),
                            i.status,
                          ]),
                        },
                      ],
                    })
                  }
                >
                  PDF
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => window.print()}>Print</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            {canEdit && (
              <Dialog open={open} onOpenChange={setOpen}>
                <DialogTrigger asChild>
                  <Button size="sm" onClick={openNew}>
                    <Plus className="mr-2 h-4 w-4" /> New Income
                  </Button>
                </DialogTrigger>
                <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
                  <DialogHeader>
                    <DialogTitle>{editing ? "Edit income record" : "New income record"}</DialogTitle>
                  </DialogHeader>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label>Date *</Label>
                      <Input
                        type="date"
                        value={form.entry_date}
                        onChange={(e) => setForm({ ...form, entry_date: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Customer</Label>
                      <Input
                        value={form.customer}
                        maxLength={160}
                        onChange={(e) => setForm({ ...form, customer: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Invoice number</Label>
                      <Input
                        value={form.invoice_number}
                        maxLength={80}
                        onChange={(e) => setForm({ ...form, invoice_number: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Category (account)</Label>
                      <Select value={form.account_id ?? ""} onValueChange={(v) => setForm({ ...form, account_id: v })}>
                        <SelectTrigger>
                          <SelectValue placeholder="Select revenue account" />
                        </SelectTrigger>
                        <SelectContent>
                          {revenueAccounts.map((a) => (
                            <SelectItem key={a.id} value={a.id}>
                              {a.code} — {a.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5 sm:col-span-2">
                      <Label>Description</Label>
                      <Textarea
                        rows={2}
                        maxLength={1000}
                        value={form.description}
                        onChange={(e) => setForm({ ...form, description: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Amount ({symbol}) *</Label>
                      <Input
                        type="number"
                        min={0}
                        step="0.01"
                        value={form.amount}
                        onChange={(e) => setForm({ ...form, amount: Number(e.target.value) })}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="flex items-center justify-between">
                        VAT
                        <button type="button" className="text-xs text-primary underline" onClick={applyVat}>
                          apply {settings?.vat_rate ?? 0}%
                        </button>
                      </Label>
                      <Input
                        type="number"
                        min={0}
                        step="0.01"
                        value={form.vat_amount}
                        onChange={(e) => setForm({ ...form, vat_amount: Number(e.target.value) })}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Withholding tax</Label>
                      <Input
                        type="number"
                        min={0}
                        step="0.01"
                        value={form.tax_amount}
                        onChange={(e) => setForm({ ...form, tax_amount: Number(e.target.value) })}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Amount received</Label>
                      <Input
                        type="number"
                        min={0}
                        step="0.01"
                        value={form.amount_received}
                        onChange={(e) => setForm({ ...form, amount_received: Number(e.target.value) })}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Payment method</Label>
                      <Select
                        value={form.payment_method}
                        onValueChange={(v) => setForm({ ...form, payment_method: v as PaymentMethod })}
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {PAYMENT_METHODS.map((m) => (
                            <SelectItem key={m.value} value={m.value}>
                              {m.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label>Bank</Label>
                      <Input
                        value={form.bank}
                        maxLength={120}
                        onChange={(e) => setForm({ ...form, bank: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Reference</Label>
                      <Input
                        value={form.reference}
                        maxLength={120}
                        onChange={(e) => setForm({ ...form, reference: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Status</Label>
                      <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v as EntryStatus })}>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {ENTRY_STATUSES.map((s) => (
                            <SelectItem key={s.value} value={s.value}>
                              {s.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5 sm:col-span-2">
                      <Label>Notes</Label>
                      <Textarea
                        rows={2}
                        maxLength={2000}
                        value={form.notes}
                        onChange={(e) => setForm({ ...form, notes: e.target.value })}
                      />
                    </div>
                  </div>

                  <div className="space-y-2 rounded-lg border border-border p-3">
                    <p className="text-sm font-medium">Supporting documents</p>
                    <DocumentManager incomeId={editing?.id} canDelete={canDelete} />
                  </div>

                  <div className="flex justify-end gap-2">
                    <Button variant="outline" onClick={() => setOpen(false)}>
                      Close
                    </Button>
                    <Button onClick={save} disabled={saving}>
                      {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                      {editing ? "Save changes" : "Create record"}
                    </Button>
                  </div>
                </DialogContent>
              </Dialog>
            )}
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          <PeriodFilter
            value={range}
            activeKey={rangeKey}
            onChange={(r, k) => {
              setRange(r);
              setRangeKey(k);
              setPage(1);
            }}
          />

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-[240px] flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="pl-9"
                placeholder="Search customer, invoice, amount, reference…"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
              />
            </div>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-[170px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                {ENTRY_STATUSES.map((s) => (
                  <SelectItem key={s.value} value={s.value}>
                    {s.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Badge variant="secondary">
              {filtered.length} records · {formatMoney(total, symbol)}
            </Badge>
          </div>

          <div className="overflow-x-auto rounded-md border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="cursor-pointer select-none" onClick={() => setSortDesc((s) => !s)}>
                    Date {sortDesc ? "↓" : "↑"}
                  </TableHead>
                  <TableHead>Customer</TableHead>
                  <TableHead>Invoice</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead className="text-right">VAT</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="w-[90px]" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  <TableRow>
                    <TableCell colSpan={8} className="py-8 text-center text-muted-foreground">
                      Loading…
                    </TableCell>
                  </TableRow>
                ) : pageRows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="py-8 text-center text-muted-foreground">
                      No income records for this filter.
                    </TableCell>
                  </TableRow>
                ) : (
                  pageRows.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="whitespace-nowrap">{row.entry_date}</TableCell>
                      <TableCell>{row.customer ?? "—"}</TableCell>
                      <TableCell>{row.invoice_number ?? "—"}</TableCell>
                      <TableCell>{accountName(row.account_id)}</TableCell>
                      <TableCell className="text-right font-medium">
                        {formatMoney(Number(row.amount), symbol)}
                      </TableCell>
                      <TableCell className="text-right">{formatMoney(Number(row.vat_amount), symbol)}</TableCell>
                      <TableCell>
                        <Badge variant={row.status === "paid" ? "default" : "secondary"}>{row.status}</Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        {canEdit && (
                          <Button size="icon" variant="ghost" onClick={() => openEdit(row)}>
                            <Pencil className="h-4 w-4" />
                          </Button>
                        )}
                        {canDelete && (
                          <Button
                            size="icon"
                            variant="ghost"
                            onClick={() => {
                              softDelete.mutate(row.id);
                              toast.success("Record removed");
                            }}
                          >
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>

          {pageCount > 1 && (
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">
                Page {page} of {pageCount}
              </span>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={page === 1} onClick={() => setPage((p) => p - 1)}>
                  Previous
                </Button>
                <Button size="sm" variant="outline" disabled={page === pageCount} onClick={() => setPage((p) => p + 1)}>
                  Next
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default IncomeManager;
