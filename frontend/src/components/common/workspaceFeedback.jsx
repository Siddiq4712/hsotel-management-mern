import { PlusOutlined } from '@ant-design/icons';
import React, { useMemo } from 'react';
import { App, message as antdMessage, notification as antdNotification } from 'antd';
import { NOTIFICATION_DURATION_MS } from '../../../../shared/notificationPolicy';

const duration = NOTIFICATION_DURATION_MS / 1000;
const closeIcon = <PlusOutlined rotate={45} />;
const closable = { closeIcon, 'aria-label': 'Dismiss notification' };
const timed = { duration, pauseOnHover: false, closable };

function withMessagePolicy(getApi) {
  const feedback = { destroy: key => getApi().destroy(key) };
  for (const type of ['success', 'error', 'warning', 'info', 'loading']) {
    feedback[type] = (content, durationOrClose, onClose) => {
      const config = content && typeof content === 'object' && 'content' in content
        ? content
        : { content };
      const closeCallback = typeof durationOrClose === 'function' ? durationOrClose : onClose;
      return getApi()?.[type]?.({
        onClose: closeCallback,
        ...config,
        ...timed,
        duration: type === 'loading' && (config.duration ?? durationOrClose) === 0 ? 0 : duration,
      });
    };
  }
  feedback.warn = feedback.warning;
  return feedback;
}

function withNotificationPolicy(getApi) {
  return {
    open: options => getApi().open({ ...options, ...timed }),
    success: options => getApi().success({ ...options, ...timed }),
    info: options => getApi().info({ ...options, ...timed }),
    warning: options => getApi().warning({ ...options, ...timed }),
    error: options => getApi().error({ ...options, ...timed }),
    destroy: key => getApi().destroy(key),
  };
}

export const message = withMessagePolicy(() => antdMessage);
export const notification = withNotificationPolicy(() => antdNotification);

export function useWorkspaceFeedback() {
  const { message: appMessage, notification: appNotification, modal } = App.useApp();
  const message = useMemo(() => withMessagePolicy(() => appMessage), [appMessage]);
  const notification = useMemo(() => withNotificationPolicy(() => appNotification), [appNotification]);
  return { message, notification, modal };
}
