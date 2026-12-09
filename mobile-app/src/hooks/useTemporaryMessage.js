import { useCallback, useEffect, useState } from 'react';
import { FEEDBACK_DURATION_MS } from '../utils/appAlert';

export function useTemporaryMessage() {
  const [message, setMessage] = useState(null);
  const showMessage = useCallback(text => setMessage(text ? { text } : null), []);

  useEffect(() => {
    if (!message) return;
    const timeout = setTimeout(() => setMessage(null), FEEDBACK_DURATION_MS);
    return () => clearTimeout(timeout);
  }, [message]);

  return [message?.text ?? '', showMessage];
}
