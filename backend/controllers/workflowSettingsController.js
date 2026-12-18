import {describeTarget,publishOperations} from '../services/exitPublication.js';
import {enabledFor} from '../services/exitRollout.js';
import {
  getHostelWorkflowSettings,
  listWorkflowSettingsHistory,
  saveHostelWorkflowSettings,
} from '../services/workflowSettingsService.js';
import { Enrollment, Hostel, ParentStudent, Role, User, sequelize } from '../models/index.js';
import { Op } from 'sequelize';
import { can } from '../../shared/permissions.js';
import { oversightCollegeMap } from '../services/oversightAssignments.js';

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
    const { hostel_exit: _hostelExit, ...configuration } = data.configuration;
    res.json({ success: true, data: { ...data, configuration } });
  } catch (error) {
    res.status(error.status || 500).json({ success: false, message: error.message || 'Unable to load workflow settings.' });
  }
};

async function exitPolicyScopes(req) {
  const user = req.user;
  const staff = req.staffWorkspace;
  const role = staff?.role || user.role;
  const managedHostel = staff?.hostel?.id ?? user.hostel_id;
  const assigned = user.oversight_scope;
  const collegeAssignment = Array.isArray(assigned?.colleges) ? assigned.colleges : [];
  const hostelIds = Array.isArray(assigned?.hostelIds) ? assigned.hostelIds : [];
  if (!['admin', 'warden', 'associate_warden', 'principal'].includes(role) ||
      !can(req.screenPermissions?.grants, user.role, 'workflow-settings')) return [];
  const where = { is_active: true };
  if (role === 'warden') where.id = managedHostel ?? 0;
  if (role === 'associate_warden') where.id = { [Op.in]: hostelIds.filter(Number.isSafeInteger) };
  const hostels = await Hostel.findAll({ where, attributes: ['id','name'], order: [['name','ASC']], raw:true });
  const colleges = role === 'principal' ? await oversightCollegeMap(hostels.map(row=>row.id)) : null;
  const scopes = hostels.filter(hostel => role !== 'principal' ||
    collegeAssignment.some(college => colleges.get(hostel.id).has(college))
  ).map(hostel => ({
    id:hostel.id, name:hostel.name, scope:'hostel', role,
    canEdit: role !== 'principal' && can(req.screenPermissions?.grants, user.role, 'workflow-settings', 'edit'),
  }));
  if (role !== 'associate_warden' || scopes.length < 2) return scopes;
  return [{
    ...scopes[0], id:'assigned', name:scopes.map(item=>item.name).join(', '),
    hostelIds:scopes.map(item=>item.id),
  }];
}

function listSecurityOfficers(ids) {
  return User.findAll({
    where: { status: true, ...(ids ? { userId: { [Op.in]: ids } } : {}) },
    attributes: ['userId', 'userName'],
    include: [{ model: Role, as: 'role', attributes: [], where: { roleName: ['Security', 'security'] }, required: true }],
    order: [['userName', 'ASC']], raw: true,
  });
}

const handleExitPolicy = action => async (req, res) => {
  try {
    const scopes = await exitPolicyScopes(req);
    if (action === 'scopes') return res.json({ success: true, data: scopes });
    const scope = scopes.find(row => String(row.id) === String(req.params.id) && row.scope === req.params.scope);
    if (!scope) return res.status(404).json({ success: false, message: 'Workflow scope is unavailable.' });
    const { scope: key, role } = scope;
    const ids = scope.hostelIds || [scope.id];
    if(action==='preview'||action==='publish'&&req.body?.operations)return res.json({success:true,data:await publishOperations(scope,req.body||{},req.user,action==='preview',listSecurityOfficers)});
    const targets = await Promise.all(ids.map(id => getHostelWorkflowSettings(id)));
    const entryOf = target => target.configuration.hostel_exit?.[key];
    // Prefer an existing publication to an empty default when assignments change.
    const reference = scope.hostelIds && action==='publish' &&
      targets.find(target=>target.hostel_id===req.body?.referenceId);
    const current = reference || targets.find(entryOf) || targets[0];
    const id = current.hostel_id;
    const revision = current.revision;
    const currentEntry = entryOf(current);
    const revisions = Object.fromEntries(targets.map(t=>[t.hostel_id,t.revision]));
    const where = { hostel_id: { [Op.in]:ids }, status: { [Op.in]: ['active', 'suspended'] } };
    if (role === 'principal') where.college = { [Op.in]: req.user.oversight_scope.colleges };
    const enrollments = await Enrollment.findAll({
      where, attributes: ['student_id', 'department', 'erp_batch_year'],
      order: [['id', 'DESC']], raw: true,
    });
    const enrollmentById = new Map();
    for (const row of enrollments) if (!enrollmentById.has(row.student_id)) enrollmentById.set(row.student_id, row);
    if (action === 'publish') {
      if (!scope.canEdit) return res.status(403).json({ success: false, message: 'This workflow is view only.' });
      const { policy, reason, expectedRevision } = req.body || {};
      if(policy?.schemaVersion===2||targets.some(t=>entryOf(t)?.policy.schemaVersion===2||entryOf(t)?.lastGatePolicy))return res.status(409).json({message:'Use the versioned workflow editor.'});
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
        return res.status(400).json({ success: false, message: 'A workflow revision is required.' });
      }
      if (!policy || !Array.isArray(policy.rules)) return res.status(400).json({ success: false, message: 'Invalid exit policy.' });
      const expected = req.body.expectedRevisions;
      if (scope.hostelIds && (!expected || Object.keys(expected).length !== ids.length ||
          ids.some(targetId => expected[targetId] !== revisions[targetId]) || revision !== expectedRevision)) {
        return res.status(409).json({message:'Assignments or settings changed. Reload and review all hostels.'});
      }
      const previous = currentEntry?.policy;
      if (role === 'warden' && JSON.stringify(policy.rules.filter(row => row && !row.block)) !==
          JSON.stringify((previous?.rules || []).filter(row => !row.block))) {
        return res.status(403).json({ success: false, message: 'Only Admin or Associate Wardens can change temporary rules.' });
      }
      if (role !== 'admin' && JSON.stringify(policy.officers) !== JSON.stringify(previous?.officers || {})) {
        return res.status(403).json({ success: false, message: 'Only Admin can change Security assignments.' });
      }
      const changedOfficers = Object.entries(policy.officers || {}).filter(([officer, assignment]) =>
        assignment !== 'Unassigned' && assignment !== previous?.officers?.[officer]
      ).map(([officer]) => Number(officer));
      if (changedOfficers.length && (changedOfficers.some(id => !Number.isSafeInteger(id) || id <= 0) ||
          (await listSecurityOfficers(changedOfficers)).length !== changedOfficers.length)) {
        return res.status(400).json({ success: false, message: 'Assign only active Security officers.' });
      }
      const previousRules = new Map((previous?.rules || []).map(rule => [rule.id, rule]));
      if (policy.rules.some(rule => rule && rule.student !== 'All' && !enrollmentById.has(Number(rule.student)) &&
          previousRules.get(rule.id)?.student !== rule.student)) {
        return res.status(400).json({ success: false, message: 'Choose a student in this workflow scope.' });
      }
      const saved = await sequelize.transaction(async transaction => {
        const results = [];
        // Use a stable lock order and roll back every hostel on a stale revision.
        for (const target of [...targets].sort((a,b)=>a.hostel_id-b.hostel_id)) {
          const targetPolicy = scope.hostelIds
            ? {...policy, officers:entryOf(target)?.policy.officers || {}} : policy;
          const expectedVersion = scope.hostelIds ? expected[target.hostel_id] : expectedRevision;
          results.push(await saveHostelWorkflowSettings(target.hostel_id, null, req.user, expectedVersion,
            { scope:key, entry:{ policy:targetPolicy, reason } }, transaction));
        }
        return results;
      });
      const primary = saved.find(result=>result.hostel_id===id);
      return res.json({ success:true, data:{
        revision:primary.revision, entry:entryOf(primary),
        revisions:Object.fromEntries(saved.map(result=>[result.hostel_id,result.revision])),
      } });
    }
    const [students, history, security] = await Promise.all([
      User.findAll({ where: { userId: { [Op.in]: [...enrollmentById.keys()] }, hostel_id: { [Op.in]:ids }, resident_type: 'student' },
        attributes: ['userId', 'userName', 'roll_number', 'department_name','hostel_id'], order: [['userName', 'ASC']], raw: true }),
      listWorkflowSettingsHistory(id, 50),
      role === 'admin' ? listSecurityOfficers() :
        listSecurityOfficers(Object.keys(currentEntry?.policy?.officers || {}).map(Number)),
    ]);
    const visible = entry => !entry || role !== 'principal' ? entry : {
      reason:entry.reason, policy:{...entry.policy,
        ...(entry.policy.exceptions&&{exceptions:entry.policy.exceptions.filter(e=>!e.students?.length||e.students.every(n=>enrollmentById.has(Number(n))))}),
        rules:entry.policy.rules.filter(rule =>
        rule.student === 'All' || enrollmentById.has(Number(rule.student)))},
    };
    const versions = history.filter((row, i) => {
      const value = row.configuration?.hostel_exit?.[key];
      return value && JSON.stringify(value) !== JSON.stringify(history[i + 1]?.configuration?.hostel_exit?.[key]);
    }).map(row => ({
      ...visible(row.configuration.hostel_exit[key]), revision: row.revision, by: row.actor_name, at: row.createdAt,
    }));
    const managed=targets.every(t=>entryOf(t)?.policy);
    const editorEnabled=targets.every(t=>enabledFor('EDITOR',t.hostel_id));
    const published=managed?await Promise.all(targets.map(async t=>{
      const versionsForHostel=t.hostel_id===id?history:await listWorkflowSettingsHistory(t.hostel_id,50);
      return {...describeTarget(t,Date.now()),policy:visible(entryOf(t)).policy,versions:versionsForHostel.filter(row=>entryOf(row)).map(row=>({
        reason:entryOf(row).reason,revision:row.revision,by:row.actor_name,at:row.createdAt
      }))};
    })):null;
    res.json({ success: true, data: {
      supportedSchema:2,serverTime:Date.now(),revisions,
      ...(managed&&{targets:published,conversionEnabled:editorEnabled}),
      ...scope,canEdit:scope.canEdit&&((managed&&editorEnabled)||!targets.some(t=>entryOf(t)?.policy?.schemaVersion===2||entryOf(t)?.lastGatePolicy)), revision, entry: visible(currentEntry), versions, security,
      ...(scope.hostelIds && {
        revisions, referenceId:id, referenceHostel:current.hostel_name,
        differingHostels:targets.filter(target => {
          const shared = row => ({...entryOf(row)?.policy, officers:undefined});
          return JSON.stringify(shared(target)) !== JSON.stringify(shared(current));
        }).map(target=>target.hostel_name),
      }),
      residents: students.map(student => ({
        hostelId:student.hostel_id,id: String(student.userId), name: student.userName, roll: student.roll_number,
        dept: enrollmentById.get(student.userId)?.department || student.department_name || '',
        batch: String(enrollmentById.get(student.userId)?.erp_batch_year || ''),
      })),
    } });
  } catch (error) {
    res.status(error.status || 500).json({ success: false, message: error.status ? error.message : 'Unable to load or save workflow settings.' });
  }
};

export const listExitPolicyScopes = handleExitPolicy('scopes');
export const getExitPolicy = handleExitPolicy('load');
export const publishExitPolicy = handleExitPolicy('publish');
export const previewExitPolicy = handleExitPolicy('preview');
