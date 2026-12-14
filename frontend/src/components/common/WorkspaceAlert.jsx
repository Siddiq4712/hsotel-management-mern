import React, { useEffect, useEffectEvent, useState } from 'react';
import { Alert } from 'antd';
import { NOTIFICATION_DURATION_MS } from '../../../../shared/notificationPolicy';

function textKey(value) {
  return typeof value === 'string' || typeof value === 'number' ? value : '';
}

export default function WorkspaceAlert(props) {
  const { type, banner, title, message, description } = props;
  const contentKey = JSON.stringify([type, banner, textKey(title), textKey(message), textKey(description)]);
  return <TimedAlert key={contentKey} {...props} />;
}

function TimedAlert({ action, closable, onClose, onDismiss, persistent = false, ...props }) {
  const [visible, setVisible] = useState(true);

  const expire = useEffectEvent(() => {
    setVisible(false);
    onDismiss?.();
  });

  useEffect(() => {
    if (persistent) return;
    const timer = setTimeout(expire, NOTIFICATION_DURATION_MS);
    return () => clearTimeout(timer);
  }, [persistent]);

  if (!visible) return action || null;

  return (
    <Alert
      {...props}
      action={action}
      closable={persistent ? closable : {
        ...(typeof closable === 'object' && closable),
        closeIcon: true,
        'aria-label': 'Dismiss notification',
      }}
      onClose={event => {
        setVisible(false);
        onDismiss?.();
        onClose?.(event);
      }}
    />
  );
}
