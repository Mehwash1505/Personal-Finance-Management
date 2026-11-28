import React, { useMemo } from 'react';
import { Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { formatCategoryLabel } from '../utils/transactions';
import { formatCurrency } from '../utils/currency';

const COLORS = [
  '#3B82F6',
  '#10B981',
  '#F59E0B',
  '#EF4444',
  '#8B5CF6',
  '#EC4899',
  '#14B8A6',
  '#F97316',
  '#84CC16',
  '#6366F1',
];

const CategoryChart = ({ transactions }) => {
  const data = useMemo(() => {
    const totals = {};

    transactions.forEach((t) => {
      if (t.type !== 'expense') return;
      const label = formatCategoryLabel(t.category);
      totals[label] = (totals[label] || 0) + t.amount;
    });

    return Object.entries(totals)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);
  }, [transactions]);

  const total = data.reduce((sum, item) => sum + item.value, 0);

  return (
    <div className="bg-surface/80 backdrop-blur-xl border border-border p-6 rounded-xl shadow-2xl">
      <div className="flex justify-between items-baseline mb-4">
        <h2 className="text-xl font-semibold text-text-light">Spending by Category</h2>
        <span className="text-sm text-text-muted">{formatCurrency(total)} total</span>
      </div>

      {data.length > 0 ? (
        <ResponsiveContainer width="100%" height={300}>
          <PieChart>
            <Pie
              data={data}
              dataKey="value"
              nameKey="name"
              cx="40%"
              cy="50%"
              innerRadius={60}
              outerRadius={100}
              paddingAngle={2}
            >
              {data.map((entry, index) => (
                <Cell key={entry.name} fill={COLORS[index % COLORS.length]} />
              ))}
            </Pie>

            <Tooltip
              formatter={(value) => formatCurrency(value)}
              contentStyle={{ backgroundColor: 'rgb(var(--c-surface))', border: '1px solid rgb(var(--c-border))', color: 'rgb(var(--c-text-light))', borderRadius: 12 }}
            />

            <Legend
              layout="vertical"
              align="right"
              verticalAlign="middle"
              iconType="square"
              wrapperStyle={{ color: 'rgb(var(--c-text-light))', paddingLeft: '20px' }}
            />
          </PieChart>
        </ResponsiveContainer>
      ) : (
        <p className="text-text-muted">No expenses in this period.</p>
      )}
    </div>
  );
};

export default CategoryChart;
