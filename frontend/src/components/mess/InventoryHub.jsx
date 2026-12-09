import React from 'react';
import { Tabs } from 'antd';
import { useSearchParams } from 'react-router-dom';
import ItemManagement from './ItemManagement';
import StockManagement from './StockManagement';
import InventoryManagement from './InventoryManagement';
import { MessPageHeader } from './MessPageDesign';

const tabKeys = ['items', 'stock', 'purchases'];

export default function InventoryHub({ initialTab = 'stock' }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('inventoryTab');
  const activeTab = tabKeys.includes(requestedTab) ? requestedTab : initialTab;

  function changeTab(tab) {
    const next = new URLSearchParams(searchParams);
    next.set('inventoryTab', tab);
    setSearchParams(next);
  }

  return (
    <section className="mess-design inventory-hub" aria-label="Inventory management">
      <MessPageHeader title="Inventory Management" hideScope={activeTab === 'items'}
        />
      <Tabs className="mess-tabs mess-inventory-tabs" activeKey={activeTab} onChange={changeTab} destroyOnHidden items={[
        { key: 'items', label: 'Items', children: <ItemManagement /> },
        { key: 'stock', label: 'Current Stock', children: <StockManagement /> },
        { key: 'purchases', label: 'Purchase History', children: <InventoryManagement /> },
      ]} />
    </section>
  );
}
