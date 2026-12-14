import React, { createContext, useContext, useEffect, useState } from 'react';
import { Button } from 'antd';
import Alert from '../common/WorkspaceAlert';
import { inventoryAPI } from '../../services/api';
import { useStaffWorkspace } from '../../context/StaffWorkspaceContext';
import WorkspaceScope from '../common/WorkspaceScope';

export const InventoryContext = createContext(null);
export const useInventoryWorkspace = () => useContext(InventoryContext);

export default function InventoryWorkspace({ children, pageName = 'this page' }) {
  const staff = useStaffWorkspace();
  const selectedId = staff?.inventory?.id;
  const [inventory, setInventory] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    inventoryAPI.list().then(({ data }) => {
      if (!active) return;
      const inventories = data.data || [];
      const assigned = selectedId == null
        ? inventories[0]
        : inventories.find(row => Number(row.id) === Number(selectedId));
      setInventory(assigned || null);
    }).catch(failure => {
      if (active) setError(failure.message || 'Unable to load the inventory assignment.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [selectedId, revision]);

  const selectedInventory = selectedId == null || Number(inventory?.id) === Number(selectedId) ? inventory : null;
  const name = selectedInventory?.name || staff?.inventory?.name;
  return (
    <WorkspaceScope scope={{ kind: 'inventory', id: selectedInventory?.id, name, headerScope: staff?.headerScope }} label="Inventory"
      showBar={!staff && !loading && !error && Boolean(selectedInventory)}>
      {loading ? <Alert persistent type="info" title="Loading assigned inventory..." />
        : error ? <Alert type="error" showIcon title={error} action={<Button onClick={() => setRevision(value => value + 1)}>Retry</Button>} />
          : selectedInventory ? <InventoryContext.Provider value={selectedInventory}>{children}</InventoryContext.Provider>
            : <Alert type="warning" showIcon title={`An inventory assignment is required to open ${pageName}.`} />}
    </WorkspaceScope>
  );
}
