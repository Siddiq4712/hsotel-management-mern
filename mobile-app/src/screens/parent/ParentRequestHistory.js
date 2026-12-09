import React, { useCallback, useRef, useState } from 'react';
import { ActivityIndicator } from 'react-native';
import { parentAPI } from '../../api/api';
import Button from '../../components/common/Button';
import Card from '../../components/common/Card';
import { Segments, Text, ui } from '../../components/common/ReferenceDesign';
import usePagedHistory from '../../hooks/usePagedHistory';
import useAfterPaintFocusEffect from '../../hooks/useAfterPaintFocusEffect';
import colors from '../../theme/colors';
import ParentRequestCard, { needsParentConsent } from './ParentRequestCard';

const categories = [['outpass', 'Gate passes'], ['leave', 'Leave'], ['reduction', 'Mess reductions']];

export default function ParentRequestHistory({ studentId, revision, renderActions }) {
  const [kind, setKind] = useState('outpass');
  const { rows, loading, error, hasMore, retry, loadMore, reload } = usePagedHistory(parentAPI.getRequests, { studentId, kind, revision });
  const lastReload = useRef(reload);
  const hasFocused = useRef(false);
  lastReload.current = reload;
  useAfterPaintFocusEffect(useCallback(() => {
    if (hasFocused.current) lastReload.current();
    hasFocused.current = true;
  }, []));
  return <>
    <Segments items={categories} value={kind} onChange={setKind} />
    {rows.map(item => <ParentRequestCard key={`${kind}-${item.id}`} kind={kind} item={item} showApproval>
      {needsParentConsent(kind, item) && renderActions(kind, item)}
    </ParentRequestCard>)}
    {loading && <ActivityIndicator accessibilityLabel="Loading requests" color={colors.primary} />}
    {error && <Card style={{ gap: 10 }}>
      <Text style={ui.description}>{error}</Text>
      <Button variant="secondary" onPress={retry}>Retry</Button>
    </Card>}
    {!loading && !error && rows.length === 0 && <Card><Text style={ui.description}>No requests in this category.</Text></Card>}
    {!loading && !error && hasMore && <Button variant="secondary" onPress={loadMore}>Load older requests</Button>}
  </>;
}
