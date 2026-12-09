import { useEffect, useState } from 'react';
import { messAPI } from '../../services/api';

export default function useConsumptionMonth(month, hostelId, { enabled = true, monthly = false, menu = false, date, revision = 0 } = {}) {
  const entry = monthly ? 'monthly' : menu ? 'menu' : undefined;
  const key = `${month}:${hostelId ?? ''}:${entry ?? ''}:${date ?? ''}:${revision}`;
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    messAPI.getMonthlyConsumption({ month, ...(hostelId ? { hostel_id: hostelId } : {}), ...(entry ? { entry } : {}), ...(date ? { date } : {}) })
      .then(response => { if (active) setResult({ key, data: response.data.data }); })
      .catch(error => {
        if (active) setResult({ key, error: error.response?.data?.message || error.message || 'Unable to check the consumption status for this month.' });
      });
    return () => { active = false; };
  }, [enabled, key, month, hostelId, entry, date]);
  const current = enabled && result?.key === key ? result : null;
  return { data: current?.data, error: current?.error, loading: enabled && !current };
}
