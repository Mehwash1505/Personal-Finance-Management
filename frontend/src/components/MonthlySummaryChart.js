import React from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatCompactCurrency, formatCurrency } from '../utils/currency';

const MonthlySummaryChart = ({ data, unavailable }) => {
  return (
    <div className="card p-6">
      <h2 className="text-xl font-semibold mb-4 text-text-light">Monthly Income vs. Expenses</h2>
      {unavailable ? (
        <p className="text-text-muted">Monthly figures are unavailable until data loads.</p>
      ) : data?.length > 0 ? (
        <ResponsiveContainer width="100%" height={300}>
          <ComposedChart
            data={data}
            margin={{ top: 5, right: 16, left: 4, bottom: 5 }}
          >
            <CartesianGrid strokeDasharray="3 3" stroke='rgb(var(--c-border))'/>
            <XAxis dataKey="month" tick={{ fill: 'rgb(var(--c-text-muted))' }}/>
            <YAxis width={85} tick={{ fill: 'rgb(var(--c-text-muted))' }} tickFormatter={formatCompactCurrency} />
            <Tooltip
              contentStyle={{ backgroundColor: 'rgb(var(--c-surface))', border: '1px solid rgb(var(--c-border))', color: 'rgb(var(--c-text-light))', borderRadius: 12 }}
              formatter={(value) => formatCurrency(value)}
              cursor={{fill: 'rgba(110, 118, 129, 0.2)'}}
            />
            <Legend wrapperStyle={{ color: 'rgb(var(--c-text-light))' }} />
            <Bar dataKey="Income" fill="#10B981" />
            <Bar dataKey="Expenses" fill="#3B82F6" />
            <Line dataKey="Net" name="Net cash flow" type="monotone" stroke="#F59E0B" strokeWidth={2} dot={{ r: 3 }} />
          </ComposedChart>
        </ResponsiveContainer>
      ) : (
        <p className="text-text-muted">No transactions in this period.</p>
      )}
    </div>
  );
};

export default MonthlySummaryChart;
