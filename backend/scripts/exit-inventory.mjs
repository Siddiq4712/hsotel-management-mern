// Read only. Never print policies or resident identifiers to the console.
import { writeFile } from 'node:fs/promises';
import { HostelWorkflowSettings, sequelize } from '../models/index.js';
import { ExitRequest } from '../models/exitRequest.js';
import { checkConversion } from '../../shared/exitConversion.js';

try {
  const started = performance.now();
  const settings = await HostelWorkflowSettings.findAll({ raw: true, order: [['hostel_id', 'ASC']] });
  const trips = await ExitRequest.findAll({
    where: {
      status: ['Draft', 'Pending', 'Correction required', 'Ready for checkout', 'Currently outside', 'Overdue'],
    },
    attributes: ['hostel_id', 'status', 'items', 'snapshot'],
    raw: true,
  });
  const latencyMs = Math.round(performance.now() - started);
  const rows = settings.map((s) => {
    const p = s.configuration.hostel_exit?.hostel?.policy;
    const open = trips.filter((t) => t.hostel_id === s.hostel_id);
    const report = {
      hostelId: s.hostel_id,
      revision: s.revision,
      schema: p?.schemaVersion || (p ? 1 : 0),
      legacyOnly: !p && !!s.configuration.hostel_exit,
      policyBytes: Buffer.byteLength(JSON.stringify(p || {})),
      restrictions: p?.rules.filter((r) => r.enabled && r.block).length,
      officerCount: Object.keys(p?.officers || {}).length,
      openByStatus: {},
      gateItems: 0,
      withoutGateEntitlement: 0,
      snapshotBytes: 0,
    };
    for (const t of open) {
      report.openByStatus[t.status] = (report.openByStatus[t.status] || 0) + 1;
      report.snapshotBytes += Buffer.byteLength(JSON.stringify(t.snapshot));
      if (t.items?.some((i) => i.name === 'Gate pass')) report.gateItems++;
      else if (!t.snapshot?.resolved?.follow && t.status !== 'Draft') report.withoutGateEntitlement++;
    }
    if (report.schema === 1) {
      try {
        const { checked, differences } = checkConversion(p);
        Object.assign(report, { checked, differences });
      } catch (error) {
        report.blocker = error.message;
      }
    }
    return report;
  });
  const file = process.argv.find((v) => v.startsWith('--export='))?.slice(9);
  if (file) await writeFile(file, JSON.stringify(settings), { mode: 0o600, flag: 'wx' });
  console.log(JSON.stringify({ latencyMs, rows }, null, 2));
  if (rows.some((r) => r.blocker || r.differences?.length)) process.exitCode = 1;
} finally {
  await sequelize.close();
}
