import {
  getHostelWorkflowSettings,
  listWorkflowSettingsHistory,
  saveHostelWorkflowSettings,
} from '../services/workflowSettingsService.js';
import { ParentStudent, User } from '../models/index.js';

export const getAdminHostelWorkflowSettings = async (req, res) => {
  try {
    const data = await getHostelWorkflowSettings(req.params.id);
    if (!data.hostel_id || !data.hostel_name) {
      return res.status(404).json({ success: false, message: 'Hostel not found.' });
    }
    res.json({ success: true, data });
  } catch (error) {
    res.status(error.status || 500).json({ success: false, message: error.message || 'Unable to load workflow settings.' });
  }
};

export const updateAdminHostelWorkflowSettings = async (req, res) => {
  try {
    const { configuration, revision } = req.body || {};
    const data = await saveHostelWorkflowSettings(req.params.id, configuration, req.user, revision);
    res.json({ success: true, data, message: `Workflow settings saved for ${data.hostel_name}.` });
  } catch (error) {
    res.status(error.status || 500).json({ success: false, message: error.message || 'Unable to save workflow settings.' });
  }
};

export const getAdminWorkflowSettingsHistory = async (req, res) => {
  try {
    const history = await listWorkflowSettingsHistory(req.params.id, req.query.limit);
    res.json({ success: true, data: history });
  } catch (error) {
    res.status(error.status || 500).json({ success: false, message: error.message || 'Unable to load settings history.' });
  }
};

export const getMyHostelWorkflowSettings = async (req, res) => {
  try {
    let hostelId = req.staffWorkspace?.hostel?.id || req.user.hostel_id || null;

    if (req.user.role === 'admin' && req.query.hostel_id) {
      hostelId = Number(req.query.hostel_id);
    } else if (req.user.role === 'parent' && req.query.student_id) {
      const studentId = Number(req.query.student_id);
      const link = await ParentStudent.findOne({ where: { parent_id: req.user.userId, student_id: studentId } });
      if (!link) return res.status(403).json({ success: false, message: 'Access denied for this student.' });
      const student = await User.findByPk(studentId, { attributes: ['hostel_id'] });
      hostelId = student?.hostel_id || null;
    }

    const data = await getHostelWorkflowSettings(hostelId);
    res.json({ success: true, data });
  } catch (error) {
    res.status(error.status || 500).json({ success: false, message: error.message || 'Unable to load workflow settings.' });
  }
};
