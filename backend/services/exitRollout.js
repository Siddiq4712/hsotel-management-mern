export const enabledFor = (feature, id) =>
  (process.env['HOSTEL_EXIT_V2_' + feature + '_HOSTELS'] || '').split(',').some((v) => v.trim() === String(id));
