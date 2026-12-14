import {
  Hostel,
  HostelWorkflowSettings,
  WorkflowSettingsChange,
  sequelize,
} from '../models/index.js';
import {
  DEFAULT_WORKFLOW_SETTINGS,
  normalizeWorkflowSettings,
  validateWorkflowSettings,
} from '../../shared/workflowSettings.js';

export async function getHostelWorkflowSettings(hostelId, { transaction, lock } = {}) {
  if (hostelId == null) {
    return {
      hostel_id: null,
      revision: 0,
      configuration: normalizeWorkflowSettings(DEFAULT_WORKFLOW_SETTINGS, false),
    };
  }

  const numericId = Number(hostelId);
  if (!Number.isSafeInteger(numericId) || numericId <= 0) {
    throw Object.assign(new Error('Valid hostel ID is required.'), { status: 400 });
  }
  let hostel;
  let row;
  try {
    hostel = await Hostel.findByPk(numericId, {
      attributes: ['id', 'name', 'parent_approval_required'],
      transaction,
      ...(lock ? { lock } : {}),
    });
    if (hostel) {
      row = await HostelWorkflowSettings.findByPk(numericId, {
        transaction,
        ...(lock ? { lock } : {}),
      });
    }
  } catch (cause) {
    throw Object.assign(new Error('Hostel workflow settings are temporarily unavailable. Please try again.', { cause }), {
      status: 503, code: 'WORKFLOW_SETTINGS_UNAVAILABLE',
    });
  }
  if (!hostel) throw Object.assign(new Error('Hostel not found.'), { status: 404 });

  const configuration = normalizeWorkflowSettings(row?.configuration || {}, Boolean(hostel.parent_approval_required));
  return {
    hostel_id: numericId,
    hostel_name: hostel.name || null,
    revision: Number(row?.revision || 0),
    updated_at: row?.updatedAt || null,
    configuration,
  };
}

export async function saveHostelWorkflowSettings(hostelId, rawConfiguration, actor, expectedRevision = null, exitPolicyUpdate = null, parentTransaction = null) {
  const numericId = Number(hostelId);
  if (!Number.isSafeInteger(numericId) || numericId <= 0) {
    throw Object.assign(new Error('Valid hostel ID is required.'), { status: 400 });
  }

  let configuration;
  if (!exitPolicyUpdate) {
    try {
      configuration = validateWorkflowSettings(rawConfiguration);
    } catch (error) {
      throw Object.assign(error, { status: 400 });
    }
  }

  const write = async transaction => {
    const hostel = await Hostel.findByPk(numericId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!hostel) throw Object.assign(new Error('Hostel not found.'), { status: 404 });

    const existing = await HostelWorkflowSettings.findByPk(numericId, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    if (
      expectedRevision !== null &&
      expectedRevision !== undefined &&
      Number(existing?.revision || 0) !== Number(expectedRevision)
    ) {
      throw Object.assign(
        new Error('Another administrator updated these workflow settings. Reload and try again.'),
        { status: 409 }
      );
    }

    if (exitPolicyUpdate) {
      const current = normalizeWorkflowSettings(existing?.configuration, hostel.parent_approval_required);
      try {
        configuration = validateWorkflowSettings({
          ...current,
          hostel_exit: { ...current.hostel_exit, [exitPolicyUpdate.scope]: exitPolicyUpdate.entry },
        });
      } catch (error) {
        throw Object.assign(error, { status: 400 });
      }
    } else if (existing?.configuration?.hostel_exit) {
      configuration.hostel_exit = existing.configuration.hostel_exit;
    } else {
      delete configuration.hostel_exit;
    }

    const nextRevision = Number(existing?.revision || 0) + 1;
    if (existing) {
      await existing.update(
        { configuration, revision: nextRevision, updated_by: actor.userId },
        { transaction }
      );
    } else {
      await HostelWorkflowSettings.create(
        {
          hostel_id: numericId,
          configuration,
          revision: nextRevision,
          updated_by: actor.userId,
        },
        { transaction }
      );
    }

    if (!exitPolicyUpdate) {
      await hostel.update(
        { parent_approval_required: Boolean(configuration.outpass.require_parent_approval) },
        { transaction }
      );
    }

    await WorkflowSettingsChange.create(
      {
        hostel_id: numericId,
        actor_id: actor.userId,
        actor_name: actor.userName || 'Administrator',
        revision: nextRevision,
        configuration,
      },
      { transaction }
    );

    return {
      hostel_id: numericId,
      hostel_name: hostel.name,
      revision: nextRevision,
      configuration,
    };
  };
  return parentTransaction ? write(parentTransaction) : sequelize.transaction(write);
}

export async function listWorkflowSettingsHistory(hostelId, limit = 15) {
  const numericId = Number(hostelId);
  if (!Number.isSafeInteger(numericId) || numericId <= 0) return [];
  return WorkflowSettingsChange.findAll({
    where: { hostel_id: numericId },
    order: [['id', 'DESC']],
    limit: Math.min(Math.max(Number(limit) || 15, 1), 50),
  });
}
