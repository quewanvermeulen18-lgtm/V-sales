"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

// Validated categorical pair on the dark surface (dataviz validator: CVD ΔE 17.4, normal 28.0).
const SERIES = { revenue: "#2f7bff", expenses: "#d14f8e" };
const AXIS = { stroke: "#6b727c", fontSize: 11 };
const GRID = "#1e2024";

function money(v: number, currency: string) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    notation: Math.abs(v) >= 10_000 ? "compact" : "standard",
    maximumFractionDigits: Math.abs(v) >= 10_000 ? 1 : 0,
  }).format(v);
}

function ChartTooltip({
  active,
  payload,
  label,
  currency,
}: {
  active?: boolean;
  payload?: { name: string; value: number; color: string }[];
  label?: string;
  currency?: string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-border-strong bg-surface-2 px-3 py-2 text-xs shadow-lg">
      <div className="mb-1 font-medium text-fg">{label}</div>
      {payload.map((p) => (
        <div key={p.name} className="flex items-center gap-2 text-muted">
          <span className="h-2 w-2 rounded-sm" style={{ background: p.color }} />
          <span>{p.name}</span>
          <span className="ml-auto pl-4 font-medium tabular-nums text-fg">
            {currency ? money(p.value, currency) : p.value.toLocaleString("en-US")}
          </span>
        </div>
      ))}
    </div>
  );
}

export function RevenueChart({
  data,
  currency,
  costLabel = "Expenses",
}: {
  data: { label: string; revenue: number; expenses: number }[];
  currency: string;
  costLabel?: string;
}) {
  return (
    <div>
      <div className="mb-3 flex gap-4 text-xs text-muted" aria-hidden>
        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ background: SERIES.revenue }} />Revenue received</span>
        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ background: SERIES.expenses }} />{costLabel}</span>
      </div>
      <div className="h-64">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} barGap={2} barCategoryGap="28%">
            <CartesianGrid vertical={false} stroke={GRID} />
            <XAxis dataKey="label" tickLine={false} axisLine={false} {...AXIS} />
            <YAxis tickLine={false} axisLine={false} width={56} tickFormatter={(v) => money(v, currency)} {...AXIS} />
            <Tooltip cursor={{ fill: "rgba(255,255,255,0.04)" }} content={<ChartTooltip currency={currency} />} />
            <Bar isAnimationActive={false} dataKey="revenue" name="Revenue received" fill={SERIES.revenue} radius={[4, 4, 0, 0]} maxBarSize={22} />
            <Bar isAnimationActive={false} dataKey="expenses" name={costLabel} fill={SERIES.expenses} radius={[4, 4, 0, 0]} maxBarSize={22} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <table className="sr-only">
        <caption>Revenue and {costLabel.toLowerCase()} by month ({currency})</caption>
        <thead><tr><th>Month</th><th>Revenue</th><th>{costLabel}</th></tr></thead>
        <tbody>{data.map((d) => <tr key={d.label}><td>{d.label}</td><td>{d.revenue}</td><td>{d.expenses}</td></tr>)}</tbody>
      </table>
    </div>
  );
}

export function PipelineChart({ data }: { data: { label: string; count: number }[] }) {
  return (
    <div className="h-72">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ right: 36 }} barCategoryGap={6}>
          <XAxis type="number" hide allowDecimals={false} />
          <YAxis type="category" dataKey="label" width={104} tickLine={false} axisLine={false} {...AXIS} />
          <Tooltip cursor={{ fill: "rgba(255,255,255,0.04)" }} content={<ChartTooltip />} />
          <Bar isAnimationActive={false} dataKey="count" name="Leads" fill={SERIES.revenue} radius={[0, 4, 4, 0]} minPointSize={2}>
            <LabelList dataKey="count" position="right" fill="#9198a1" fontSize={11} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Single-series monthly sales value. */
export function SalesTrendChart({
  data,
  currency,
}: {
  data: { label: string; value: number; deals: number }[];
  currency: string;
}) {
  return (
    <div>
      <div className="h-56">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} barCategoryGap="35%" margin={{ top: 20, right: 8 }}>
            <CartesianGrid vertical={false} stroke={GRID} />
            <XAxis dataKey="label" tickLine={false} axisLine={false} {...AXIS} />
            <YAxis tickLine={false} axisLine={false} width={56} tickFormatter={(v) => money(v, currency)} {...AXIS} />
            <Tooltip cursor={{ fill: "rgba(255,255,255,0.04)" }} content={<ChartTooltip currency={currency} />} />
            <Bar isAnimationActive={false} dataKey="value" name="Sales value" fill={SERIES.revenue} radius={[4, 4, 0, 0]} maxBarSize={36}>
              <LabelList
                dataKey="deals"
                content={(props) => {
                  // Custom <text> so narrow bars don't wrap the label onto two lines.
                  const { x, y, width, value } = props as { x?: number | string; y?: number | string; width?: number | string; value?: unknown };
                  const n = Number(value);
                  if (!n) return null;
                  return (
                    <text x={Number(x) + Number(width) / 2} y={Number(y) - 6} textAnchor="middle" fill="#9198a1" fontSize={11}>
                      {n === 1 ? "1 deal" : `${n} deals`}
                    </text>
                  );
                }}
              />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <table className="sr-only">
        <caption>Sales value by month ({currency})</caption>
        <thead><tr><th>Month</th><th>Sales value</th><th>Deals</th></tr></thead>
        <tbody>{data.map((d) => <tr key={d.label}><td>{d.label}</td><td>{d.value}</td><td>{d.deals}</td></tr>)}</tbody>
      </table>
    </div>
  );
}
