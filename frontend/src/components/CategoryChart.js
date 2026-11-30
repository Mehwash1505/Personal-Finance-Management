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

const CategoryChart = ({ categories, unavailable, periodLabel }) => {
  const data = useMemo(
    () => categories.map(({ name, value }) => ({ name: formatCategoryLabel(name), value })),
    [categories]
  );

  const total = data.reduce((sum, item) => sum + item.value, 0);

  return (
    <div className="bg-surface/80 backdrop-blur-xl border border-border p-6 rounded-xl shadow-2xl">
      <div className="flex justify-between items-baseline mb-4">
        <div>
          <h2 className="text-xl font-semibold text-text-light">Spending by Category</h2>
          {periodLabel && <p className="text-xs text-text-muted">{periodLabel}</p>}
        </div>
        {!unavailable && <span className="text-sm text-text-muted">{formatCurrency(total)} total</span>}
      </div>

      {unavailable ? (
        <p className="text-text-muted">Category breakdown is unavailable until bank data loads.</p>
      ) : data.length > 0 ? (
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
