export const reconciliation = new URL('../../import-work/august-2026/reconciliation.json', import.meta.url);

export const sampleBilling = {
  summary: { dailyRate: 50.25, messDays: 5 },
  daily: { dailyRate: 50.25 },
  rows: [
    { studentId: 1, regNo: 'TEST01', college: 'nec', messDays: 2, messAmount: 100.50,
      additionalAmount: 10, bedCharges: 20, hinduIndianExpress: 2, roundingUp: 0.50, finalAmount: 133 },
    { studentId: 2, regNo: 'TEST02', college: 'lapc', messDays: 3, messAmount: 150.75,
      additionalAmount: 0, bedCharges: 10, hinduIndianExpress: 1, roundingUp: 0.25, finalAmount: 162 }
  ]
};
