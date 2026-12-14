const deductionLabels = { cashToken: 'Cash tokens sold', creditToken: 'Sister concern bills', specialOrders: 'Special food orders',
  guestIncome: 'Guest meals', legacyUnclassified: 'Recorded deductions' };

// The month's spending, income set against it, and man-days that produce the daily rate.
export function rateBreakdown(data) {
  if (!data || data.rateOnly || !Array.isArray(data.expenses) || !Number(data.totalManDays)) return null;
  const money = value => Math.round(Number(value || 0) * 100) / 100;
  return {
    expenses: data.expenses.map(row => ({ name: row.name, amount: money(row.amount) })).filter(row => row.amount)
      .sort((a, b) => b.amount - a.amount),
    gross: money(data.subTotal),
    deductions: Object.entries(data.deductions || {}).map(([key, row]) => ({ name: deductionLabels[key] || key, amount: money(row?.amount) }))
      .filter(row => row.amount),
    totalDeductions: money(data.totalDeductions),
    water: money(data.waterTotal),
    food: money(data.foodExpenses ?? data.totalExpenses),
    manDays: Number(data.totalManDays),
    reductionDays: Number(data.totalReductionDays || 0),
    rate: Number(data.dailyRate),
  };
}
