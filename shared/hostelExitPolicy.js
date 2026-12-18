import { validCampus } from './campusPresence.js';
import {validateV2} from './exitWorkflowV2.js';
const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const requirements = ['Required', 'Optional', 'Disabled'];
const decisions = ['Approve', 'Notify', 'View', 'Hidden'];
const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const text = (value, max = 120) => typeof value === 'string' && value.length <= max;
const oneOf = (value, choices) => choices.includes(value);
const int = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
const list = (value, check, max = 250) => Array.isArray(value) && value.length <= max && value.every(check);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const day = value => typeof value === 'string' && isoDate.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const matrix = value => list(value, row => list(row, cell => decisions.includes(cell), 4) && row.length === 4, 6) && value.length === 6;
const documents = value => list(value, item => text(item), 4) && value.length === 4;
const mode = value => oneOf(value, ['Sequential', 'Parallel', 'Mixed']);
const verifier = value => oneOf(value, ['Warden', 'Hostel Security', 'Either']);
const checkpoint = value => oneOf(value, ['Mandatory', 'Optional', 'Disabled']);

export function validateHostelExitPolicy(policy) {
  const fail = section => { throw new Error(`Invalid hostel exit policy ${section}.`); };
  if (!object(policy)) fail('configuration');
  if(policy.schemaVersion===2){validateHostelExitPolicy({...policy,schemaVersion:1});return validateV2(policy);}
  if(policy.schemaVersion!=null&&policy.schemaVersion!==1)fail("schema version");
  const { start, end, saturday, weekly, rules, holidays, officers } = policy;
  if (![start, end, saturday].every(value => time.test(value)) || start >= end) fail('working hours');
  if (!int(policy.limit, 1, 366) || !int(policy.notice, 0, 8784) || !int(policy.monthly, 1, 1000) ||
      !int(policy.minimum, 0, 366) || !int(policy.cap, 1, 366) || !oneOf(policy.reduction, ['Automatic', 'Optional']) ||
      !list(policy.categories, value => text(value, 100) && Boolean(value.trim()), 100) || typeof policy.adjust !== 'boolean') fail('limits or mess reduction');
  if (!list(holidays, row => object(row) && day(row.date) &&
      oneOf(row.type, ['Holiday', 'Vacation', 'Working day']))) fail('calendar');
  if (!matrix(policy.matrix) || !mode(policy.mode) || !documents(policy.documents) ||
      !list(policy.events, value => text(value), 30)) fail('approval, documents or notifications');
  if (policy.campus !== undefined && !validCampus(policy.campus)) fail('campus boundary, reminder order or recheck interval');
  if (!verifier(policy.checkout) || !verifier(policy.checkin) || !checkpoint(policy.exit) || !checkpoint(policy.entry) ||
      !oneOf(policy.method, ['QR', 'Manual lookup', 'Both']) || !int(policy.early, 0, 1440) ||
      !int(policy.grace, 0, 1440) || !int(policy.expiry, 1, 8784) || typeof policy.extension !== 'boolean' ||
      !object(officers) || Object.keys(officers).length > 250 || Object.entries(officers).some(([id, value]) =>
        !/^\d+$/.test(id) || !oneOf(value, ['Hostel Security', 'College Gate Security', 'Both', 'Unassigned']))) fail('movement verification');
  const resolve = value => ({ start, end, saturday }[value] ?? value);
  if (!list(weekly, row => object(row) && text(row.id) && text(row.name) && row.name.trim() &&
      list(row.on, value => oneOf(value, [...weekdays, 'Holiday / vacation']), 8) && row.on.length > 0 &&
      time.test(resolve(row.from)) && (time.test(resolve(row.to)) || resolve(row.to) === '24:00') &&
      resolve(row.from) < resolve(row.to) &&
      list(row.requirements, value => requirements.includes(value), 2) && row.requirements.length === 2)) fail('weekly rules');
  if (new Set(weekly.map(row => row.id)).size !== weekly.length || weekly.some((row, i) => weekly.slice(i + 1).some(other =>
    row.on.some(value => other.on.includes(value)) &&
    resolve(row.from) < resolve(other.to) && resolve(other.from) < resolve(row.to)))) fail('overlapping weekly rules');
  if (!list(rules, row => object(row) && text(row.id) && text(row.name) && row.name.trim() &&
      ['dept', 'batch', 'student'].every(key => text(row[key]) && row[key].trim()) &&
      day(row.from) && day(row.until) && row.from <= row.until && typeof row.enabled === 'boolean' &&
      (row.block === true
        ? oneOf(row.target, ['All requests', 'Checkout', 'Leave letter', 'Gate pass', 'Mess reduction'])
        : row.block === false && matrix(row.matrix) && mode(row.mode) && documents(row.documents) &&
          list(row.requirements, value => oneOf(value, [...requirements, 'Inherit']), 4) &&
          row.requirements.length === 4 && row.requirements[0] === 'Required' && row.requirements[3] === 'Inherit'
      ))) fail('temporary rules or restrictions');
  if (new Set(rules.map(row => row.id)).size !== rules.length) fail('duplicate rule identifiers');
  if (rules.some((row, i) => !row.block && row.enabled && rules.slice(i + 1).some(other => {
    const rank = item => item.student !== 'All' ? 2 : item.dept !== 'All' || item.batch !== 'All' ? 3 : 4;
    return !other.block && other.enabled && rank(row) === rank(other) && row.from <= other.until && other.from <= row.until &&
      ['dept', 'batch', 'student'].every(key => row[key] === 'All' || other[key] === 'All' || row[key] === other[key]);
  }))) fail('overlapping temporary rules');

  return {
    start, end, saturday, holidays, weekly, matrix: policy.matrix, mode: policy.mode, rules: rules.map(row => {
      const { id, name, block, enabled, dept, batch, student, from, until } = row;
      return { id, name, block, enabled, dept, batch, student, from, until, ...(block ? { target: row.target } : {
        matrix: row.matrix, mode: row.mode, documents: row.documents, requirements: row.requirements,
      }) };
    }),
    limit: policy.limit, notice: policy.notice, monthly: policy.monthly,
    checkout: policy.checkout, checkin: policy.checkin, exit: policy.exit, entry: policy.entry, method: policy.method,
    ...(policy.campus && {campus: policy.campus}),
    early: policy.early, grace: policy.grace, expiry: policy.expiry, extension: policy.extension, officers,
    minimum: policy.minimum, reduction: policy.reduction, categories: policy.categories, cap: policy.cap,
    adjust: policy.adjust, documents: policy.documents, events: policy.events,
  };
}
