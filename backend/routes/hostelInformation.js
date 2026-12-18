import express from 'express';
import { Op } from 'sequelize';
import { auth } from '../middleware/auth.js';
import { Holiday, Hostel, HostelWorkflowSettings, ParentStudent, Role, User } from '../models/index.js';
import { resolveAssignedStudents } from '../controllers/tutorController.js';
import { messInventoryContext } from '../services/inventoryScope.js';
import { publishedMenuForHostel } from '../services/weeklyMenuPlanning.js';
import { today } from '../utils/weeklyMenu.js';
import { screenForView } from '../../shared/permissions.js';
import { normalizeRole } from '../../shared/roles.js';

const router = express.Router();
router.use(auth);

async function assignedHostelIds(user) {
  switch (user.role) {
    case 'student':
      return [user.hostel_id];
    case 'parent': {
      const links = await ParentStudent.findAll({
        where: { parent_id: user.userId },
        attributes: ['student_id'],
        include: [{
          model: User, as: 'Student', required: true, where: { status: true },
          attributes: ['hostel_id'],
          include: [{ model: Role, as: 'role', required: true, attributes: ['roleName'] }],
        }],
      });
      return links.filter(link => normalizeRole(link.Student.role) === 'student')
        .map(link => link.Student.hostel_id);
    }
    case 'tutor':
      return (await resolveAssignedStudents(user)).map(student => student.hostel_id);
    case 'mess':
      return user.hostel_id ? (await messInventoryContext({ user })).hostel_ids : [];
    case 'security': {
      const settings = await HostelWorkflowSettings.findAll({ attributes: ['hostel_id', 'configuration'] });
      return settings.filter(row => ['Hostel Security', 'College Gate Security', 'Both'].includes(
        row.configuration?.hostel_exit?.hostel?.policy?.officers?.[user.userId],
      )).map(row => row.hostel_id);
    }
    default:
      return [];
  }
}

function readInformation(screen, load) {
  return async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (screenForView(screen, req.user.role) !== screen) return res.sendStatus(403);
    try {
      const ids = [...new Set((await assignedHostelIds(req.user)).map(Number))]
        .filter(id => Number.isSafeInteger(id) && id > 0);
      const hostels = ids.length ? await Hostel.findAll({
        where: { id: ids, is_active: true }, attributes: ['id', 'name'],
        order: [['name', 'ASC'], ['id', 'ASC']], raw: true,
      }) : [];
      const data = await load(hostels, today());
      return res.json({ success: true, data });
    } catch (error) {
      if (!error.status) console.error('[hostel-information]', error.name);
      return res.status(error.status || 500).json({
        success: false, message: error.status ? error.message : 'Unable to load hostel information. Please retry.',
      });
    }
  };
}

router.get('/published-menu', readInformation('published-menu', async (hostels, date) => {
  const start = new Date(`${date}T00:00:00Z`);
  const dates = Array.from({ length: 7 }, (_, day) => {
    const current = new Date(start);
    current.setUTCDate(start.getUTCDate() + day);
    return current.toISOString().slice(0, 10);
  });
  return Promise.all(hostels.map(async hostel => ({
    ...hostel, days: await publishedMenuForHostel(hostel.id, dates),
  })));
}));

router.get('/holiday-calendar', readInformation('holiday-calendar', async (hostels, date) => {
  const holidays = hostels.length ? await Holiday.findAll({
    where: { hostel_id: hostels.map(hostel => hostel.id), date: { [Op.gte]: date } },
    attributes: ['id', 'hostel_id', 'name', 'date', 'type'], order: [['date', 'ASC'], ['name', 'ASC']], raw: true,
  }) : [];
  return hostels.map(hostel => ({
    ...hostel, holidays: holidays.filter(holiday => holiday.hostel_id === hostel.id)
      .map(({ id, name, date, type }) => ({ id, name, date, type })),
  }));
}));

export default router;
