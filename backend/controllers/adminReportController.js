import { Op } from 'sequelize';
import { Hostel } from '../models/index.js';
import { billingMonth } from '../services/billingDays.js';
import { loadDailyRateReport } from '../services/dailyRateReport.js';
import { loadMessExpenseReport } from '../services/messExpenseReport.js';
import { loadAdminMonthlyMessReport } from '../services/monthlyMessReport.js';
import { getAdditionalFoodStudentReport } from './additionalFoodReportController.js';

function reportError(res, error) {
  if (!error.status || error.status >= 500) {
    console.error('Admin report error:', error);
    return res.status(500).json({ success: false, message: 'Unable to generate the report. Please retry.' });
  }
  return res.status(error.status).json({ success: false, message: error.message });
}

export async function resolveAdminReportHostel(req, res, next, value) {
  const id = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ message: 'Select a valid hostel.' });
  }
  if (req.staffWorkspace) return res.status(403).json({ message: 'Open Reports in the Admin workspace.' });
  try {
    const hostel = await Hostel.findByPk(id, { attributes: ['id', 'name'] });
    if (!hostel) return res.status(404).json({ message: 'Hostel not found.' });
    req.reportHostel = hostel;
    next();
  } catch (error) {
    return reportError(res, error);
  }
}

export async function getAdminMonthlyMessReport(req, res) {
  try {
    const { month, year } = billingMonth(req.query.month, req.query.year);
    const report = await loadAdminMonthlyMessReport(req.reportHostel.id, month, year);
    return res.json({ success: true, data: report });
  } catch (error) {
    return reportError(res, error);
  }
}

export async function getAdminDailyRateReport(req, res) {
  try {
    const { month, year } = billingMonth(req.query.month, req.query.year);
    const { data, approvedStatement } = await loadDailyRateReport(req.reportHostel.id, month, year);
    let scopeLabel = data.scopeLabel;
    if (!scopeLabel && data.billingMode === 'shared' && data.sharedSummary?.hostelIds?.length) {
      const hostels = await Hostel.findAll({
        where: { id: { [Op.in]: data.sharedSummary.hostelIds } },
        attributes: ['name'],
        order: [['id', 'ASC']],
        raw: true
      });
      scopeLabel = hostels.map(hostel => hostel.name).join(' + ');
    }
    const status = data.status || (
      approvedStatement ? 'Approved historical statement'
        : data.historicalMonthlySummary ? (Number(month) === 9 && Number(year) === 2026 ? 'September 2026 workbook' : 'Historical monthly rate')
          : data.finalized || data.legacyFinalized ? 'Finalized'
            : 'Calculated preview'
    );
    return res.json({ success: true, data: { ...data, ...(scopeLabel ? { scopeLabel } : {}), status } });
  } catch (error) {
    return reportError(res, error);
  }
}

export async function getAdminMessExpenseReport(req, res) {
  try {
    const period = billingMonth(req.query.month, req.query.year);
    const report = await loadMessExpenseReport(req.reportHostel.id, period);
    return res.json({ success: true, data: report });
  } catch (error) {
    return reportError(res, error);
  }
}

export function getAdminAdditionalFoodReport(req, res) {
  const scopedRequest = Object.create(req);
  scopedRequest.user = { ...req.user, hostel_id: req.reportHostel.id };
  return getAdditionalFoodStudentReport(scopedRequest, res);
}
