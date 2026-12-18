import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import moment from 'moment';
import api from '../api/api';
import { usePermissions } from '../auth/PermissionContext';
import Button from '../components/common/Button';
import Card from '../components/common/Card';
import DateRangeField from '../components/common/DateRangeField';
import Dropdown from '../components/common/Dropdown';
import { Text } from '../components/common/ReferenceDesign';
import colors from '../theme/colors';
import { managementFormats, managementReports } from '../../../shared/managementReports.js';
import { reportFieldType, reportKeys, reportText, reportView } from '../../../shared/reportView.js';

const message = error => error.response?.data?.message || error.message || 'Unable to load the report.';
const defaultSort = [['ascend', 'Ascending'], ['descend', 'Descending']];
const PAGE_SIZE = 15;

export default function ManagementReportsScreen() {
  const [scope, setScope] = useState(null);
  const [error, setError] = useState('');
  const [active, setActive] = useState('students');
  useEffect(() => {
    const controller = new AbortController();
    api.get('/oversight/reports', { signal: controller.signal }).then(response => setScope(response.data.data))
      .catch(error => { if (!controller.signal.aborted) setError(message(error)); });
    return () => controller.abort();
  }, []);
  return <SafeAreaView edges={['bottom']} style={styles.screen}>
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : !scope ? <ActivityIndicator /> : <>
        <Dropdown accessibilityLabel="Report" value={active} options={managementReports.map(item => [item.id, item.title])} onChange={setActive} />
        <Report key={active} config={managementReports.find(item => item.id === active)} scope={scope} />
      </>}
    </ScrollView>
  </SafeAreaView>;
}

function Report({ config, scope }) {
  const { can } = usePermissions();
  const [hostel, setHostel] = useState(config.monthly ? scope.hostels[0]?.id : '');
  const [college, setCollege] = useState('');
  const [month, setMonth] = useState(scope.today.slice(0, 7));
  const [view, setView] = useState('daily');
  const [dates, setDates] = useState({ from: scope.today, to: scope.today });
  const [query, setQuery] = useState(null);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState({});
  const [sort, setSort] = useState({});
  const [page, setPage] = useState(0);
  const [showFilters, setShowFilters] = useState(false);
  const [filterKey, setFilterKey] = useState('');
  const keys = useMemo(() => reportKeys(report?.rows || []), [report]);
  const rows = useMemo(() => reportView(report?.rows || [], { search, filters, sort }), [report, search, filters, sort]);
  const monthView = config.monthly || view === 'monthly';
  const locked = loading || downloading;
  const changeScope = (setter, value) => {
    setter(value);
    setReport(null);
    setError('');
  };
  const load = async () => {
    setReport(null);
    setError('');
    setLoading(true);
    try {
      const params = { hostel, college };
      if (config.monthly) params.month = month;
      if (config.id === 'attendance') {
        params.view = view;
        const end = moment(month, 'YYYY-MM', true).endOf('month').format('YYYY-MM-DD');
        Object.assign(params, view === 'daily' ? dates : { from: month + '-01', to: end < scope.today ? end : scope.today });
      }
      const response = await api.get('/oversight/reports/' + config.id, { params });
      setQuery(params);
      setReport(response.data.data);
      setPage(0);
      setSearch('');
      setFilters({});
      setSort({});
      setFilterKey('');
    } catch (error) { setError(message(error)); }
    finally { setLoading(false); }
  };
  const download = async format => {
    setError('');
    setDownloading(true);
    let path;
    try {
      if (!await Sharing.isAvailableAsync()) throw new Error('File sharing is unavailable on this device.');
      const response = await api.post('/oversight/reports/' + config.id + '/download',
        { version: report.version, search, filters, sort, format }, { params: { ...query, encoding: 'base64' } });
      const { filename, mime, base64 } = response.data.data;
      path = FileSystem.cacheDirectory + Date.now() + '-' + filename;
      await FileSystem.writeAsStringAsync(path, base64, { encoding: FileSystem.EncodingType.Base64 });
      await Sharing.shareAsync(path, { mimeType: mime, dialogTitle: 'Save or share report',
        UTI: { xlsx: 'org.openxmlformats.spreadsheetml.sheet', pdf: 'com.adobe.pdf', csv: 'public.comma-separated-values-text' }[format] });
    } catch (error) { setError(message(error)); }
    finally {
      if (path) await FileSystem.deleteAsync(path, { idempotent: true }).catch(() => {});
      setDownloading(false);
    }
  };
  const filter = filters[filterKey] || {};
  const type = filterKey && reportFieldType(report?.rows || [], filterKey);
  const setFilter = patch => {
    setFilters(current => ({ ...current, [filterKey]: { ...current[filterKey], ...patch } }));
    setPage(0);
  };
  return <>
    <Card style={styles.card}>
      <Text style={styles.label}>Hostel</Text>
      <Dropdown accessibilityLabel="Hostel" value={hostel} disabled={locked}
        options={[['', 'All permitted hostels'], ...scope.hostels.map(row => [row.id, row.name])]}
        onChange={value => changeScope(setHostel, value)} />
      {!config.monthly && <>
        <Text style={styles.label}>College</Text>
        <Dropdown accessibilityLabel="College" value={college} disabled={locked}
          options={[[ '', 'All permitted colleges' ], ...scope.colleges.map(code => [code, code.toUpperCase()])]}
          onChange={value => changeScope(setCollege, value)} />
      </>}
      {config.id === 'attendance' && <Dropdown accessibilityLabel="Attendance view" value={view} disabled={locked}
        options={[[ 'daily', 'Daily attendance' ], [ 'monthly', 'Monthly attendance' ]]} onChange={value => changeScope(setView, value)} />}
      {monthView && <>
        <Text style={styles.label}>Month</Text>
        <TextInput accessibilityLabel="Month" placeholder="YYYY-MM" style={styles.input} value={month} maxLength={7}
          editable={!locked} onChangeText={value => changeScope(setMonth, value)} />
      </>}
      {config.id === 'attendance' && view === 'daily' && <DateRangeField label="Date range" {...dates} disabled={locked}
        onChange={(from, to) => changeScope(setDates, { from, to })} />}
      <Button disabled={locked || (monthView && !moment(month, 'YYYY-MM', true).isValid())} onPress={load}>
        {loading ? 'Loading preview…' : 'Preview report'}
      </Button>
    </Card>
    {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
    {report && <>
      {!!report.summary.length && <Card style={styles.card}>
        {report.summary.map(([label, value]) => <Text key={label}><Text style={styles.label}>{label}  </Text>{value ?? 'Unavailable'}</Text>)}
      </Card>}
      {report.note && <Text>{report.note}</Text>}
      <Card style={styles.card}>
        <TextInput accessibilityLabel="Search report" style={styles.input} placeholder="Search report" value={search} editable={!downloading}
          onChangeText={value => { setSearch(value); setPage(0); }} />
        <Button variant="secondary" onPress={() => setShowFilters(value => !value)}>{showFilters ? 'Hide filters and sorting' : 'Filters and sorting'}</Button>
        {showFilters && <>
          <Dropdown accessibilityLabel="Filter column" value={filterKey} placeholder="Filter column"
            options={keys.map(key => [key, key])} onChange={setFilterKey} />
          {type === 'text' && <Dropdown key={filterKey} accessibilityLabel={'Filter ' + filterKey}
            value={filter.values?.[0] ?? null} placeholder={'All ' + filterKey}
            options={[[null, 'All ' + filterKey], ...[...new Set(report.rows.map(row => reportText(row[filterKey])))].sort()
              .map(value => [value, value || '(Blank)'])]}
            onChange={value => setFilter({ values: value === null ? [] : [value] })} />}
          {type === 'date' && <DateRangeField key={filterKey} label={filterKey} from={filter.from} to={filter.to}
            onChange={(from, to) => setFilter({ from, to })} />}
          {type === 'number' && ['min', 'max'].map(bound => <TextInput key={filterKey + bound} style={styles.input}
            accessibilityLabel={filterKey + ' ' + bound} placeholder={bound === 'min' ? 'Minimum' : 'Maximum'}
            value={filter[bound] || ''} keyboardType="decimal-pad" onChangeText={value => setFilter({ [bound]: value })} />)}
          <Dropdown accessibilityLabel="Sort by" placeholder="Sort by" value={sort.field}
            options={keys.map(key => [key, key])} onChange={field => { setSort({ field, order: sort.order || 'ascend' }); setPage(0); }} />
          {sort.field && <Dropdown accessibilityLabel="Sort direction" value={sort.order} options={defaultSort}
            onChange={order => { setSort({ ...sort, order }); setPage(0); }} />}
          <Button variant="ghost" onPress={() => { setFilters({}); setSearch(''); setSort({}); setPage(0); }}>Clear filters and sorting</Button>
        </>}
        <Text>{rows.length} matching rows</Text>
        {can('management-reports', 'export') && <Dropdown accessibilityLabel="Download report"
          placeholder={downloading ? 'Preparing download…' : 'Download'} disabled={downloading || !rows.length}
          options={managementFormats} onChange={download} />}
      </Card>
      {!rows.length && <Text>No records match the preview.</Text>}
      {rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((row, index) => <Card key={index} style={styles.card}>
        {keys.map(key => row[key] != null && row[key] !== '' && <Text key={key}>
          <Text style={styles.label}>{key}  </Text>{reportText(row[key])}
        </Text>)}
      </Card>)}
      {rows.length > PAGE_SIZE && <View style={styles.paging}>
        <Button variant="secondary" disabled={!page} onPress={() => setPage(value => value - 1)}>Previous</Button>
        <Text>{page + 1} / {Math.ceil(rows.length / PAGE_SIZE)}</Text>
        <Button variant="secondary" disabled={(page + 1) * PAGE_SIZE >= rows.length} onPress={() => setPage(value => value + 1)}>Next</Button>
      </View>}
    </>}
  </>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: 16, gap: 12 },
  card: { padding: 14, gap: 10 },
  label: { fontWeight: '600', color: colors.text },
  input: { minHeight: 46, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: 10, paddingHorizontal: 12, color: colors.text },
  error: { color: colors.danger },
  paging: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
});
