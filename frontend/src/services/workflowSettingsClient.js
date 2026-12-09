import * as apiExports from './api';

export async function fetchMyHostelWorkflowSettings(params) {
  try {
    const client = apiExports.workflowAPI;
    if (client && typeof client.getMyHostelSettings === 'function') {
      const res = await client.getMyHostelSettings(params);
      return res?.data?.data || null;
    }
  } catch {
    return null;
  }
  return null;
}
