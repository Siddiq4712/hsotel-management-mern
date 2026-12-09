import React from 'react';
import { Card, Typography } from 'antd';
import { ArrowLeft, Smartphone } from 'lucide-react';
import { Link } from 'react-router-dom';
import AndroidAppDownloadButton from '../components/common/AndroidAppDownloadButton';
import WorkspaceContextHeader from '../components/common/WorkspaceContextHeader';
import { useAuth } from '../context/AuthContext';

export default function MobileAppDownload() {
  const { user } = useAuth();

  return (
    <section aria-label="Download Mobile App">
      <WorkspaceContextHeader headingAs="h1" title="Download Mobile App"
        description="Install NEC Hostel on your Android phone." />
      <div className="grid max-w-5xl gap-4 md:grid-cols-2">
        <Card>
          <div className="mb-4 flex items-center gap-3">
            <span className="workspace-page-icon"><Smartphone size={22} aria-hidden="true" /></span>
            <Typography.Title level={2} style={{ margin: 0, fontSize: 20 }}>NEC Hostel for Android</Typography.Title>
          </div>
          <AndroidAppDownloadButton className="min-h-11 w-full sm:w-auto" />
          <p className="mt-4 text-sm text-slate-600">On iPhone or iPad, continue using the web portal.</p>
          {['admin', 'mess'].includes(user.role) && (
            <p className="mt-2 text-sm text-slate-600">Use the web portal for your {user.role === 'admin' ? 'Admin' : 'Mess'} workspace.</p>
          )}
        </Card>
        <Card>
          <Typography.Title level={2} style={{ fontSize: 20 }}>How to install</Typography.Title>
          <ol className="list-decimal space-y-3 pl-5 text-sm leading-relaxed text-slate-700">
            <li>Open this page on your Android phone and tap <strong>Download Android APK</strong>.</li>
            <li>Open the downloaded file and tap <strong>Install</strong>. If Android asks, allow installs from the app you used to open the download.</li>
            <li>Open NEC Hostel and sign in with your hostel account.</li>
          </ol>
        </Card>
      </div>
      {user.role === 'parent' && (
        <Link to="/dashboard" className="mt-5 inline-flex items-center gap-2 text-sm font-semibold text-blue-700">
          <ArrowLeft size={16} aria-hidden="true" /> Return to Parent Portal
        </Link>
      )}
    </section>
  );
}
