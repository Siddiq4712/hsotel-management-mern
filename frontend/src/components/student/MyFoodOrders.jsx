import { PermissionButton as Button } from '../common/PermissionControls';
import { DatePicker } from '../common/MomentPickers';
import StudentRequestPage from './StudentRequestPage';
import StudentFoodOrderDetails from './StudentFoodOrderDetails';
import { RequestPanel, requestPagination } from '../common/RequestQueue';
import React, { useState, useEffect, useCallback } from 'react';
import { Card, Table, Space, Tag, Typography, Modal, ConfigProvider, Skeleton, Divider, Empty, Tooltip } from 'antd';
import { message } from '../common/workspaceFeedback';
import { 
  Eye, XCircle, Search, RefreshCw, ClipboardList, 
  History, ShoppingBag, Clock, CheckCircle2, Truck, 
  AlertTriangle, IndianRupee, Utensils, Inbox
} from 'lucide-react';
import { studentAPI } from '../../services/api';
import moment from 'moment';

const { Text, Paragraph } = Typography;

const OrderSkeleton = () => (
  <div className="module-page p-8 space-y-6 bg-slate-50 min-h-screen">
    <Skeleton.Input active style={{ width: 300 }} />
    <Card className="border-none shadow-sm rounded-surface p-6 bg-white">
      <Skeleton active paragraph={{ rows: 10 }} />
    </Card>
  </div>
);

const MyFoodOrders = () => {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dateRange, setDateRange] = useState(null);
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [viewModalVisible, setViewModalVisible] = useState(false);
  
  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 8;

  const fetchOrders = useCallback(async () => {
    setLoading(true);
    try {
      let params = {};
      if (dateRange && dateRange[0] && dateRange[1]) {
        params = {
          from_date: dateRange[0].format('YYYY-MM-DD'),
          to_date: dateRange[1].format('YYYY-MM-DD')
        };
      }
      const response = await studentAPI.getFoodOrders(params);
      if (response.data.success) {
        setOrders(response.data.data);
      }
    } catch (error) {
      message.error('Failed to sync institutional canteen logs.');
    } finally {
      setTimeout(() => setLoading(false), 800);
    }
  }, [dateRange]);

  useEffect(() => { fetchOrders(); }, [fetchOrders]);

  const handleCancelOrder = (id) => {
    Modal.confirm({
      title: 'Confirm Cancellation',
      icon: <AlertTriangle className="text-rose-500 mr-2" size={22} />,
      content: 'Warden approval may be required if preparation has begun. Proceed?',
      okText: 'Yes, Void Request',
      okType: 'danger',
      cancelText: 'Back',
      className: 'rounded-surface',
      onOk: async () => {
        try {
          const response = await studentAPI.cancelFoodOrder(id);
          if (response.data.success) {
            message.success('Request voided successfully');
            fetchOrders();
          }
        } catch (e) { message.error('Cancellation rejected by server.'); }
      },
    });
  };

  const statusMap = {
    pending: { color: 'warning', icon: <Clock size={12} />, label: 'Requested' },
    confirmed: { color: 'blue', icon: <CheckCircle2 size={12} />, label: 'Confirmed' },
    preparing: { color: 'purple', icon: <Utensils size={12} />, label: 'In Kitchen' },
    ready: { color: 'cyan', icon: <ShoppingBag size={12} />, label: 'At Counter' },
    delivered: { color: 'success', icon: <Truck size={12} />, label: 'Served' },
    cancelled: { color: 'error', icon: <XCircle size={12} />, label: 'Cancelled' }
  };

  const columns = [
    {
      title: 'Order Ref',
      key: 'id',
      render: (_, r) => (
        <Space direction="vertical" size={0}>
          <Text strong className="text-slate-700">ORD-#{r.id}</Text>
          <Text className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">
            {moment(r.order_date).format('DD MMM, hh:mm A')}
          </Text>
        </Space>
      )
    },
    {
      title: 'Workflow Status',
      dataIndex: 'status',
      render: (status) => (
        <Tag 
          icon={statusMap[status]?.icon} 
          color={statusMap[status]?.color} 
          className="rounded-full border-none px-3 font-bold uppercase text-[10px]"
        >
          {statusMap[status]?.label || status}
        </Tag>
      )
    },
    {
      title: 'Recon Amount',
      dataIndex: 'total_amount',
      align: 'right',
      render: (amt) => (
        <Text strong className="text-blue-600">₹{parseFloat(amt).toFixed(2)}</Text>
      )
    },
    {
      title: 'Actions',
      key: 'actions',
      align: 'right',
      render: (_, r) => (
        <Space>
          <Button 
            icon={<Eye size={14}/>} 
            className="rounded-control border-none shadow-sm bg-slate-50 hover:bg-blue-50 transition-colors"
            onClick={() => { setSelectedOrder(r); setViewModalVisible(true); }}
          />
          {r.status === 'pending' && (
            <Tooltip title="Void Request">
              <Button permissionAction="delete" 
                danger 
                type="text" 
                icon={<XCircle size={14}/>} 
                onClick={() => handleCancelOrder(r.id)} 
              />
            </Tooltip>
          )}
        </Space>
      )
    }
  ];

  if (loading) return <OrderSkeleton />;

  return (
    <ConfigProvider>
      <StudentRequestPage title="Additional Food Requests"
          description="Track the status and charges of your additional food requests."
          actions={<Tag color="blue">{orders.filter(o => !['delivered', 'cancelled'].includes(o.status)).length} active</Tag>}>

        <RequestPanel title="Order history" count={orders.length} filters={<>
            <DatePicker.RangePicker
              placeholder={['Start date', 'End date']}
              value={dateRange}
              onChange={val => { setDateRange(val); setCurrentPage(1); }}
            />
            <Button 
              type="primary" 
              icon={<Search size={16}/>} 
              onClick={fetchOrders} 
            >
              Apply Filter
            </Button>
            <Button 
              aria-label="Reset dates and refresh orders"
              icon={<RefreshCw size={16}/>} 
              onClick={() => { setDateRange(null); setCurrentPage(1); fetchOrders(); }}
            />
          </>}>
          {orders.length > 0 ? (
            <Table 
              dataSource={orders} 
              columns={columns} 
              rowKey="id" 
              scroll={{ x: 680 }}
              pagination={{
                ...requestPagination,
                current: currentPage,
                pageSize: pageSize,
                onChange: (p) => setCurrentPage(p),
              }}
            />
          ) : (
            <div className="py-24 flex flex-col items-center justify-center bg-white">
              <Empty 
                image={<div className="bg-slate-50 p-8 rounded-full mb-4"><Inbox size={64} className="text-slate-200" /></div>}
                description={
                  <div className="space-y-1">
                    <Text strong className="text-slate-600 text-lg block">No Requests Found</Text>
                    <Text className="text-slate-400 block">Your institutional canteen order history for this period is empty.</Text>
                  </div>
                }
              >
                <Button type="link" onClick={() => { setDateRange(null); fetchOrders(); }} className="font-bold text-blue-600 mt-2">
                  View All Orders
                </Button>
              </Empty>
            </div>
          )}
        </RequestPanel>

        {/* Audit Modal (Unchanged Detail Logic) */}
        <Modal
          title={<div className="flex items-center gap-2 text-blue-600"><ClipboardList size={20}/> Additional Food Details</div>}
          open={viewModalVisible}
          onCancel={() => setViewModalVisible(false)}
          footer={<Button type="primary" onClick={() => setViewModalVisible(false)} className="rounded-control h-11 px-8">Close Dossier</Button>}
          width={800}
          className="rounded-surface"
        >
          {selectedOrder && <StudentFoodOrderDetails order={selectedOrder} />}
        </Modal>
      </StudentRequestPage>
    </ConfigProvider>
  );
};

export default MyFoodOrders;
