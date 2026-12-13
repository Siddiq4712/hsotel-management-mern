// Reprice this month's quantities at last month's rates to isolate price changes.
export function compareConsumptionPrices(current, previous, categories) {
  const prior = new Map(previous.map(row => [row.key, row]));
  const groups = new Map();
  const rows = current.map(row => {
    const category = categories.get(row.itemId) || 'Uncategorized';
    const group = groups.get(category) || { key: category, category, total: 0, matched: 0, currentCost: 0, previousCost: 0 };
    groups.set(category, group);
    group.total++;
    const unitPrice = row.priceAvailable && row.quantity > 0 ? row.cost / row.quantity : null;
    const old = prior.get(row.key);
    const previousPrice = old?.priceAvailable && old.quantity > 0 ? old.cost / old.quantity : null;
    if (unitPrice != null && previousPrice != null) {
      group.matched++;
      group.currentCost += row.cost;
      group.previousCost += row.quantity * previousPrice;
    }
    return { ...row, category, unitPrice, previousPrice };
  });
  return { rows, categories: [...groups.values()].sort((a, b) => a.category.localeCompare(b.category)) };
}
