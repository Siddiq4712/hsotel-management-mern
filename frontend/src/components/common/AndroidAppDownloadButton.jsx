import React, { useEffect, useState } from 'react';
import { Button } from 'antd';
import { Download } from 'lucide-react';

const apkName = 'hostel-android.apk';
const apkUrl = `${import.meta.env.BASE_URL}downloads/${apkName}`;
const apkContentTypes = ['application/vnd.android.package-archive', 'application/octet-stream', 'application/zip'];

export default function AndroidAppDownloadButton({ className, type = 'primary' }) {
  const [availability, setAvailability] = useState('checking');

  useEffect(() => {
    const controller = new AbortController();
    fetch(apkUrl, { method: 'HEAD', signal: controller.signal })
      .then(response => {
        const contentType = response.headers.get('content-type')?.split(';')[0].trim();
        const hasApk = contentType ? apkContentTypes.includes(contentType) : Number(response.headers.get('content-length')) > 0;
        setAvailability(response.ok && hasApk ? 'available' : 'unavailable');
      })
      .catch(() => {
        if (!controller.signal.aborted) setAvailability('unavailable');
      });
    return () => controller.abort();
  }, []);

  if (availability !== 'available') {
    return <p role="status" className="text-sm text-slate-600">
      {availability === 'checking' ? 'Checking download availability…' : 'The Android download is currently unavailable.'}
    </p>;
  }

  return <Button type={type} size="large" className={className} icon={<Download size={18} aria-hidden="true" />}
    href={apkUrl} download={apkName}>Download Android APK</Button>;
}
