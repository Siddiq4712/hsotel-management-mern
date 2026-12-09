import React from 'react';
import { Descriptions, Table, Tag, Timeline } from 'antd';
import moment from 'moment';
import { requestTimestamp } from './StudentApplicationDetails';

const paymentStatuses = {
  pending: { label: 'Pending', color: 'gold' },
  paid: { label: 'Paid', color: 'green' },
  refunded: { label: 'Refunded', color: 'blue' },
};
const currency = value => value != null && Number.isFinite(Number(value)) ? `₹${Number(value).toFixed(2)}` : '—';

export default function StudentFoodOrderDetails({ order }) {
  const payment = order.status === 'cancelled' && order.payment_status === 'pending'
    ? { label: 'No payment due' } : paymentStatuses[order.payment_status] || { label: 'Unknown' };
  const updated = order.status !== 'pending' && requestTimestamp(order.updatedAt);
  const placed = requestTimestamp(order.createdAt || order.order_date);
  const items = [
    ...(placed ? [{ content: `Order placed · ${placed}` }] : []),
    ...(updated ? [{ content: `${order.status === 'cancelled' ? 'Cancelled' : 'Order updated'} · ${updated}` }] : []),
  ];
  return (
    <div className="student-request-tab-content">
      <Descriptions bordered size="small" column={{ xs: 1, sm: 2 }}>
        <Descriptions.Item label="Order date">{requestTimestamp(order.order_date || order.createdAt) || '—'}</Descriptions.Item>
        <Descriptions.Item label="Serving date">{order.requested_time ? moment(order.requested_time).utcOffset(330).format('DD MMM YYYY') : '—'}</Descriptions.Item>
        <Descriptions.Item label="Status"><Tag className="capitalize">{order.status}</Tag></Descriptions.Item>
        <Descriptions.Item label="Payment status"><Tag color={payment.color}>{payment.label}</Tag></Descriptions.Item>
        <Descriptions.Item label="Total amount">{currency(order.total_amount)}</Descriptions.Item>
        {order.notes && <Descriptions.Item label="Notes" span={{ xs: 1, sm: 2 }}>{order.notes}</Descriptions.Item>}
      </Descriptions>
      <Table rowKey="id" dataSource={order.FoodOrderItems || []} pagination={false} size="small" scroll={{ x: 500 }}
        columns={[
          { title: 'Item', key: 'item', render: (_, row) => row.SpecialFoodItem?.name || 'Food item' },
          { title: 'Quantity', dataIndex: 'quantity' },
          { title: 'Unit price', dataIndex: 'unit_price', render: currency },
          { title: 'Subtotal', dataIndex: 'subtotal', render: currency },
          { title: 'Instructions', dataIndex: 'special_instructions', render: value => value || '—' },
        ]}
      />
      {items.length > 0 && <><h3 className="font-semibold">Order activity</h3><Timeline items={items} /></>}
    </div>
  );
}
