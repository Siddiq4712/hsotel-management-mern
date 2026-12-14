import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Table, Button, Drawer, Typography, Select } from 'antd';
import { message } from '../common/workspaceFeedback';
import { messAPI } from '../../services/api';
import moment from 'moment';
import { DatePicker } from '../common/MomentPickers';
import AdditionalFoodStudentReport from './AdditionalFoodStudentReport';
import {
  additionalFoodSummary, ACTIVE_FOOD_ORDER_STATUSES, foodOrderServingDate, foodOrderItemMeal, foodOrderItemName,
} from '../../utils/additionalFoodSummary';
import { MessPageHeader } from './MessPageDesign';
import { PermissionButton, PermissionModal } from '../common/PermissionControls';
import WorkspaceTableSummary from '../common/WorkspaceTableSummary';
import WorkspaceToolbar from '../common/WorkspaceToolbar';

const { Text } = Typography;
const columns = [
  { title: 'Serving date', dataIndex: 'serving_date', render: value => moment(value).format('DD MMM YYYY') },
  { title: 'Category', dataIndex: 'category' },
  { title: 'Meal', dataIndex: 'meal_type' },
  { title: 'Food', dataIndex: 'food', render: value => <Text strong>{value}</Text> },
  { title: 'No. of students', dataIndex: 'student_count', align: 'right' },
  { title: 'Student orders (qty)', dataIndex: 'student_quantity', align: 'right' },
  { title: 'Mess extras (qty)', dataIndex: 'staff_quantity', align: 'right' },
  { title: 'Total quantity', dataIndex: 'quantity', align: 'right', render: value => <Text strong>{value}</Text> },
];
const orderColumns = [
  { title: 'Order', dataIndex: 'id', render: id => `#${id}` },
  { title: 'Student', key: 'student', render: (_, order) => order.Student?.userName || `Student #${order.student_id}` },
  { title: 'Serving date', key: 'serving_date', render: (_, order) => moment(foodOrderServingDate(order)).format('DD MMM YYYY') },
  { title: 'Source', dataIndex: 'order_source', render: source => source === 'staff' ? 'Mess extra' : 'Student order' },
  { title: 'Items', dataIndex: 'FoodOrderItems', render: items => (items || []).map(item => `${foodOrderItemName(item)} × ${item.quantity}`).join(', ') },
  { title: 'Status', dataIndex: 'status', render: status => status.charAt(0).toUpperCase() + status.slice(1) },
];

export default function MessOrderDashboard() {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [date, setDate] = useState(null);
  const [meal, setMeal] = useState('all');
  const [manageOrdersOpen, setManageOrdersOpen] = useState(false);
  const [orderToCancel, setOrderToCancel] = useState(null);
  const [cancelling, setCancelling] = useState(false);
  const requestVersion = useRef(0);
  const fetchOrders = useCallback(async (automatic = false) => {
    const version = ++requestVersion.current;
    if (!automatic) setLoading(true);
    try {
      const response = await messAPI.getFoodOrders({ status: ACTIVE_FOOD_ORDER_STATUSES });
      if (version === requestVersion.current) setOrders(response.data.data || []);
    } catch (error) {
      if (version === requestVersion.current) message.error(error.response?.data?.message || 'Unable to load the food order summary.');
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    fetchOrders();
    const interval = setInterval(() => fetchOrders(true), 30000);
    return () => {
      clearInterval(interval);
      requestVersion.current++;
    };
  }, [fetchOrders]);
  const servingDate = date?.format('YYYY-MM-DD');
  const summary = useMemo(() => additionalFoodSummary(orders, { date: servingDate, meal }), [orders, servingDate, meal]);
  const managedOrders = useMemo(() => orders.filter(order => (
    order.status !== 'cancelled' &&
    (!servingDate || foodOrderServingDate(order) === servingDate) &&
    (meal === 'all' || order.FoodOrderItems?.some(item => foodOrderItemMeal(item) === meal))
  )), [orders, servingDate, meal]);

  const cancelOrder = async () => {
    if (!orderToCancel || cancelling) return;
    setCancelling(true);
    try {
      await messAPI.cancelFoodOrder(orderToCancel.id);
      setOrders(current => current.filter(order => order.id !== orderToCancel.id));
      setOrderToCancel(null);
      message.success(`Order #${orderToCancel.id} cancelled.`);
      fetchOrders(true);
    } catch (error) {
      message.error(error.response?.data?.message || 'Unable to cancel the order.');
    } finally {
      setCancelling(false);
    }
  };

  return (
    <section className="mess-design mess-page-stack">
      <MessPageHeader title="Additional Food Order Summary"
        description="Student orders and extras recorded by mess staff, updated every 30 seconds."
        actions={<>
          <Button onClick={() => setManageOrdersOpen(true)}>Manage orders</Button>
          <AdditionalFoodStudentReport />
          <Button onClick={() => fetchOrders()}>Refresh</Button>
        </>} />
      <section className="workspace-data-panel inventory-table">
        <WorkspaceToolbar className="workspace-data-toolbar">
          <DatePicker aria-label="Summary serving date" value={date} onChange={setDate} placeholder="All serving dates" format="DD MMM YYYY" />
          <Select aria-label="Summary meal" value={meal} onChange={setMeal} style={{ minWidth: 160 }} options={['all', 'Breakfast', 'Lunch', 'Dinner'].map(value => ({ value, label: value === 'all' ? 'All meals' : value }))} />
        </WorkspaceToolbar>
        <WorkspaceTableSummary entries={[
          ['Students', summary.student_count], ['Food entries', summary.rows.length], ['Total quantity', summary.quantity],
        ]} />
        <p className="mess-table-note">Each food’s student count is unique. A student with both an order and a mess-recorded extra counts once. Cancelled orders are excluded.</p>
        <Table rowKey="key" dataSource={summary.rows} columns={columns} loading={loading} pagination={{ pageSize: 12 }} scroll={{ x: 880 }} locale={{ emptyText: 'No additional food selections for these filters.' }} />
      </section>
      <Drawer title="Manage additional food orders" size="large" open={manageOrdersOpen} destroyOnHidden
        onClose={() => !orderToCancel && setManageOrdersOpen(false)}>
        <Table
          rowKey="id"
          size="small"
          dataSource={managedOrders}
          loading={loading}
          pagination={{ pageSize: 10 }}
          scroll={{ x: 680 }}
          locale={{ emptyText: 'No orders for the selected serving date and meal.' }}
          columns={[...orderColumns, {
            title: 'Actions', key: 'actions', render: (_, order) => order.status !== 'delivered' && (
              <PermissionButton permissionAction="delete" permissionScreen="food-orders" danger size="small"
                aria-label={`Cancel order #${order.id}`} onClick={() => setOrderToCancel(order)}>
                Cancel
              </PermissionButton>
            ),
          }]}
        />
        <PermissionModal permissionAction="delete" permissionScreen="food-orders" open={Boolean(orderToCancel)}
          title={`Cancel order #${orderToCancel?.id}?`} okText="Cancel order" cancelText="Keep order"
          okButtonProps={{ danger: true }} confirmLoading={cancelling}
          onOk={cancelOrder} onCancel={() => !cancelling && setOrderToCancel(null)}>
          <p>This will cancel every item in the order.</p>
        </PermissionModal>
      </Drawer>
    </section>
  );
}
