import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Card, Button, Skeleton, Modal, Tag } from 'antd';
import { notification } from '../common/workspaceFeedback';
import { Monitor } from 'lucide-react';
import {
  Chart as ChartJS, ArcElement, Tooltip as ChartTooltip, Legend,
  CategoryScale, LinearScale, BarElement,
} from 'chart.js';
import { Bar } from 'react-chartjs-2';
import { adminAPI } from '../../services/api';
import DailyRateReport from '../mess/DailyRateReport';
import WorkspacePageHeader from '../common/WorkspacePageHeader';
import RoomOccupancyAnalysis from '../common/RoomOccupancyAnalysis';
import './AdminWorkspace.css';

ChartJS.register(ArcElement, ChartTooltip, Legend, CategoryScale, LinearScale, BarElement);

const BLUE = '#2454ed';
const roleColors = { Student: BLUE, Warden: '#7652c6', Mess: '#147d71', Admin: '#c88013', Parent: '#7587a3' };

export const adminRoomAssignment = {
  async loadResidents(room) {
    const response = await adminAPI.getAssignableStudents({ hostel_id: room.hostel_id });
    return response.data?.data ?? [];
  },
  assign: (room, residentId) => adminAPI.assignRoomStudents(room.id, { student_ids: [residentId] }),
};

const AdminDashboard = () => {
  // --- STATE ---
  const [stats, setStats] = useState(null);
  const [chartData, setChartData] = useState(null);
  const [loading, setLoading] = useState(true);

  // New States for Screen Sharing
  const [activeShare, setActiveShare] = useState(null);
  const [pendingShares, setPendingShares] = useState([]);
  const announcedShares = useRef(new Set());
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);

  // --- DATA FETCHING ---
  const fetchDashboardData = useCallback(async ({ quiet = false } = {}) => {
    if (!quiet) setLoading(true);
    try {
      // Fetch stats (Critical)
      const statsRes = await adminAPI.getDashboardStats().catch(() => ({ data: { data: {} } }));
      setStats(statsRes.data.data);

      // Fetch charts (Optional - fails silently if no data)
      const chartRes = await adminAPI.getAdminChartData().catch(() => ({ data: { data: {} } }));
      setChartData(chartRes.data.data);

    } catch (err) {
      console.error('Dashboard partially failed to load', err);
    } finally {
      if (!quiet) setLoading(false);
    }
  }, []);

  // --- NOTIFICATION POLLING (Check for Shared Screens) ---
  const checkLiveNotifications = useCallback(async () => {
    try {
      const res = await adminAPI.getNotifications();
      // Filter for unread "share" type notifications
      const shares = res.data.data.filter(n => n.type === 'share' && n.status === 'unread');
      
      setPendingShares(shares);
      shares.forEach(share => {
        if (announcedShares.current.has(share.id)) return;
        announcedShares.current.add(share.id);
        notification.info({
          title: "Live Screen Share",
          description: `Mess Manager from "${share.hostelName}" is sharing the Daily Rate Ledger.`,
          icon: <Monitor size={20} className="text-blue-500" />,
          key: share.id,
        });
      });
    } catch (e) {
      // Silently log the error only once or if it's not a 404
      if (!e.message.includes('404')) {
        console.error("Notification sync issue:", e.message);
      }
    }
  }, []);

  useEffect(() => { 
    fetchDashboardData(); 
    // Start polling for notifications every 20 seconds
    const interval = setInterval(checkLiveNotifications, 20000);
    return () => clearInterval(interval);
  }, [fetchDashboardData, checkLiveNotifications]);

  const handleOpenShare = (share) => {
    setPendingShares(current => current.filter(item => item.id !== share.id));
    setActiveShare(share);
    setIsShareModalOpen(true);
    // Mark as read in backend
    adminAPI.markNotificationRead(share.id);
    // Remove notification bubble
    notification.destroy(share.id);
  };

  const totalRooms = stats?.totalRooms;
  const roles = (chartData?.userRoles?.labels ?? []).map((label, index) => ({
    label,
    count: chartData.userRoles.counts[index],
  })).sort((first, second) => second.count - first.count);

  const monthlyFinancialsData = useMemo(() => ({
    labels: chartData?.monthlyFinancials?.labels || [],
    datasets: [
      {
        label: 'Revenue',
        data: chartData?.monthlyFinancials?.income || [],
        backgroundColor: BLUE,
        borderRadius: 5,
      },
      {
        label: 'Expenses',
        data: chartData?.monthlyFinancials?.expenses || [],
        backgroundColor: '#D93025',
        borderRadius: 5,
      },
    ],
  }), [chartData]);

  if (loading || !stats) return <Skeleton active className="p-8" />;

  return (
    <section className="module-page admin-overview" aria-labelledby="admin-overview-title">
      <WorkspacePageHeader id="admin-overview-title" title="Hostel Administration" description="A clear view of your hostel operations.">
        <Button onClick={fetchDashboardData}>Refresh</Button>
      </WorkspacePageHeader>

      {pendingShares.map(share => (
        <Button key={share.id} onClick={() => handleOpenShare(share)}>
          View Live Screen · {share.hostelName}
        </Button>
      ))}

      <dl className="admin-metrics admin-overview-metrics">
        {[
          ['Active hostels', stats.totalHostels],
          ['Campus wardens', stats.totalWardens],
          ['Students', stats.totalStudents],
          ['Total rooms', totalRooms],
        ].map(([label, value]) => (
          <div className="admin-surface admin-metric" key={label}>
            <dt>{label}</dt>
            <dd>{value ?? '—'}</dd>
          </div>
        ))}
      </dl>

      <RoomOccupancyAnalysis
        stats={stats}
        showHostelBreakdown
        fetchRoomDetails={adminAPI.getRoomOccupancy}
        setRoomAvailability={adminAPI.setRoomAvailability}
        setRoomCategories={adminAPI.setRoomCategories}
        assignment={adminRoomAssignment}
        onRoomsChanged={() => fetchDashboardData({ quiet: true })}
        title="Room occupancy analysis"
      />

      <div className="admin-overview-panels">
        <section className="admin-surface admin-overview-panel" aria-labelledby="user-distribution-title">
          <h3 id="user-distribution-title">User distribution</h3>
          <p>Accounts by role</p>
          {roles.length ? (
            <ul className="admin-legend admin-role-list">
              {roles.map(({ label, count }) => (
                <li key={label}>
                  <span className="admin-legend-dot" style={{ backgroundColor: roleColors[label] ?? '#7587a3' }} />
                  <span>{label}</span>
                  <strong>{count}</strong>
                </li>
              ))}
            </ul>
          ) : <p>No account counts available.</p>}
        </section>

        <Card className="admin-surface admin-financial-panel" title="Monthly Financial Analysis">
          <div className="h-72">
            <Bar data={monthlyFinancialsData} options={{ responsive: true, maintainAspectRatio: false }} />
          </div>
        </Card>
      </div>

        {/* --- LIVE SHARE MODAL --- */}
        <Modal
          title={
            <div className="flex items-center gap-2">
              <Monitor size={20} className="text-blue-600" />
              <span>Live Shared Review: {activeShare?.hostelName}</span>
              <Tag color="blue" className="ml-2">Live View</Tag>
            </div>
          }
          open={isShareModalOpen}
          onCancel={() => setIsShareModalOpen(false)}
          width={1300}
          footer={null}
          centered
          styles={{ body: { padding: '32px', background: '#f8fafc', maxHeight: '85vh', overflowY: 'auto' } }}
        >
          {activeShare && (
            <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
               {/* Rendering the report in read-only mode using the shared data */}
               <DailyRateReport 
                sharedData={activeShare.reportData} 
                isReadOnly={true} 
               />
            </div>
          )}
        </Modal>

    </section>
  );
};

export default AdminDashboard;
