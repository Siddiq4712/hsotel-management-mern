import { withScreenPermission } from '../../auth/PermissionContext';
import { SectionTitle, Text } from '../../components/common/ReferenceDesign';
import React, { useState, useEffect, useMemo } from 'react';
import { View, ScrollView, StyleSheet } from 'react-native';
import { wardenAPI } from '../../api/api';
import { layoutUtils } from '../../utils/layoutUtils';
import WardenPage, { ListState, StatTiles } from '../../components/warden/WardenPage';
import { InfoNote } from '../../components/warden/WardenUI';
import colors from '../../theme/colors';

const shapes = { single: 'Single block', l: 'L-shaped', u: 'U-shaped', square: 'Courtyard (square)' };
const sides = { t: 'top', b: 'bottom', l: 'left', r: 'right' };

const ViewLayoutScreen = () => {
  const [layout, setLayout] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadLayout = async () => {
    setError('');
    try {
      const res = await wardenAPI.getLayout();
      setLayout(res.data.data || null);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not load the hostel layout.');
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { loadLayout(); }, []);

  const grid = useMemo(() => layout ? layoutUtils.generateGridShape({
    buildingType: layout.building_type, topRooms: layout.top_rooms || 0, bottomRooms: layout.bottom_rooms || 0,
    leftRooms: layout.left_rooms || 0, rightRooms: layout.right_rooms || 0, uOpenSide: layout.open_side, lOrientation: layout.orientation,
  }) : [], [layout]);
  const perFloor = grid.flat().filter(cell => cell !== 'EMPTY').length;

  return <WardenPage title="Hostel layout" refreshing={false} onRefresh={loadLayout}>
    <ListState loading={loading} error={error} onRetry={loadLayout} empty={!layout}
      emptyTitle="No layout saved yet" emptyBody="Create the hostel layout in the web app under Manage Rooms → Room Layout Editor.">
      {layout && <>
        <StatTiles items={[['Floors', layout.floors || 1], ['Room slots per floor', perFloor], ['Total slots', perFloor * (layout.floors || 1), 'primary']]} />
        <View style={styles.card}>
          {[['Shape', shapes[layout.building_type] || layout.building_type], ['Main entrance', sides[layout.entrance_side] ? `On the ${sides[layout.entrance_side]} side` : '—']]
            .map(([label, value]) => <View key={label} style={styles.fact}><Text style={styles.factLabel}>{label}</Text><Text style={styles.factValue}>{value}</Text></View>)}
        </View>
        <SectionTitle title="Floor plan" />
        <View style={styles.card}>
          <Text style={styles.factLabel}>Every floor follows this plan. Blue squares are room slots.</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityLabel={`Floor plan with ${perFloor} room slots`}>
            <View style={styles.plan}>
              {grid.map((row, r) => <View key={r} style={styles.planRow}>
                {row.map((cell, c) => <View key={`${r}-${c}`} style={[styles.cell, cell !== 'EMPTY' && styles.room]} />)}
              </View>)}
            </View>
          </ScrollView>
        </View>
        <InfoNote>To change the shape or which room sits in each slot, use Manage Rooms → Room Layout Editor in the web app. Changes appear here after saving.</InfoNote>
      </>}
    </ListState>
  </WardenPage>;
};

const styles = StyleSheet.create({
  card: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 16, padding: 14, gap: 12 },
  fact: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  factLabel: { fontSize: 13, color: colors.mutedText },
  factValue: { fontSize: 14, fontWeight: '600', color: colors.text },
  plan: { gap: 4, paddingVertical: 4 },
  planRow: { flexDirection: 'row', gap: 4 },
  cell: { width: 28, height: 28, borderRadius: 6 },
  room: { backgroundColor: colors.primarySoft, borderWidth: 1.5, borderColor: colors.primary },
});

export default withScreenPermission(ViewLayoutScreen, 'warden-rooms');
