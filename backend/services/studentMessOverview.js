import { Op, col } from 'sequelize';
import { Complaint, Enrollment, ItemStock, MessBill } from '../models/index.js';
import { loadDailyRateReport } from './dailyRateReport.js';
import { datePeriod, hostelPolicy, policyError, schoolToday } from './inventoryBilling.js';
import { inventoryScope } from './inventoryScope.js';
import { rateBreakdown } from './messRateBreakdown.js';

async function studentFacingRate(hostelId, period) {
  const report = await loadDailyRateReport(hostelId, period.month, period.year).catch(error => {
    if (error.status === 409) return null;
    throw error;
  });
  const data = report?.data;
  if (data?.dailyRate == null || !Number.isFinite(Number(data.dailyRate)) ||
      (!report.approvedStatement && !data.rateOnly && !Number(data.totalManDays))) {
    return { rate: null, breakdown: null };
  }
  const source = report.approvedStatement || data.finalized || data.legacyFinalized ? 'Finalized'
    : data.rateOnly ? 'Historical monthly rate' : 'Calculated';
  const breakdown = rateBreakdown(data);
  if (breakdown && source === 'Calculated' && period.start.slice(0, 7) === schoolToday().slice(0, 7)) {
    breakdown.inProgress = true;
  }
  return { rate: { value: Number(data.dailyRate), source }, breakdown };
}

async function feeCollection(hostelId, period) {
  const where = { hostel_id: hostelId, month: period.month, year: period.year };
  const [count, billed, paid] = await Promise.all([
    MessBill.count({ where }),
    MessBill.sum('amount', { where }),
    MessBill.sum('amount', { where: { ...where, status: 'paid' } }),
  ]);
  return { generated: count > 0, ratio: Number(billed) > 0 ? Number(paid || 0) / Number(billed) : null };
}

async function complaintCounts(hostelId, period) {
  const residents = await Enrollment.findAll({
    where: { hostel_id: hostelId, status: { [Op.in]: ['active', 'suspended'] } },
    attributes: ['student_id'],
    raw: true,
  });
  const studentIds = [...new Set(residents.map(row => row.student_id))];
  if (!studentIds.length) return { open: 0, raised: 0 };
  const where = { student_id: { [Op.in]: studentIds }, category: 'mess' };
  const monthEnd = new Date(Date.UTC(period.year, period.month, 1)).toISOString().slice(0, 10);
  const [open, raised] = await Promise.all([
    Complaint.count({ where: { ...where, status: { [Op.in]: ['submitted', 'in_progress'] } } }),
    Complaint.count({ where: { ...where, createdAt: {
      [Op.gte]: new Date(period.start + 'T00:00:00+05:30'),
      [Op.lt]: new Date(monthEnd + 'T00:00:00+05:30'),
    } } }),
  ]);
  return { open, raised };
}

async function lowStockCount(hostelId, period) {
  const policy = await hostelPolicy(hostelId, period.start);
  const scope = policy.mode === 'shared' ? { inventory_id: policy.inventory_id }
    : await inventoryScope(hostelId).catch(error => {
      if (error.status === 409) return null;
      throw error;
    });
  if (!scope?.inventory_id) return null;
  return ItemStock.count({ where: {
    ...scope,
    minimum_stock: { [Op.gt]: 0 },
    current_stock: { [Op.lte]: col('minimum_stock') },
  } });
}

export async function studentMessOverview(hostelId, month) {
  if (!Number.isSafeInteger(Number(hostelId)) || Number(hostelId) < 1) {
    throw policyError('A hostel assignment is required to view mess details.', 403);
  }
  if (typeof month !== 'string' || !/^20\d{2}-\d{2}$/.test(month)) throw policyError('Choose a valid month.', 400);
  const period = datePeriod(month + '-01');
  const [rate, fees, lowStock, complaints] = await Promise.all([
    studentFacingRate(hostelId, period),
    feeCollection(hostelId, period),
    lowStockCount(hostelId, period),
    complaintCounts(hostelId, period),
  ]);
  return { ...rate, fees, lowStock, complaints };
}
