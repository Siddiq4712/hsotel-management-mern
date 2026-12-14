import TouchableOpacity from '../../components/common/Touchable';
import { PermissionTouchable } from '../../auth/PermissionContext';
import { withScreenPermission } from '../../auth/PermissionContext';
import HighlightCard, { highlightStyles } from '../../components/common/HighlightCard';
import { Text } from "../../components/common/ReferenceDesign";
import Screen from '../../components/common/Screen';
import Button from '../../components/common/Button';
import Card from '../../components/common/Card';
import colors from '../../theme/colors';
import React, { useState, useEffect } from 'react';
import { View, FlatList, ActivityIndicator } from 'react-native';
import { AppAlert } from '../../utils/appAlert';
import { studentAPI } from '../../api/api';
import { DollarSign, AlertTriangle, CheckCircle, Calendar, FileText, Download, CreditCard, Clock, XCircle, ExternalLink } from 'lucide-react-native';
import DateTimePickerModal from 'react-native-modal-datetime-picker';
import moment from 'moment';
import Header from '../../components/student/StudentHeader';
import StatusBadge from '../../components/common/StatusBadge';
import usePagedHistory from '../../hooks/usePagedHistory';
import HistoryFooter from '../../components/common/HistoryFooter';

const ViewBillsScreen = () => {
  const [selectedMonth, setSelectedMonth] = useState(moment());
  const history = usePagedHistory(studentAPI.getMessBills, { month: selectedMonth.month() + 1, year: selectedMonth.year() });
  const { rows: messBills, loading } = history;
  const stats = history.summary || {
    totalAmount: messBills.reduce((sum, bill) => sum + Number(bill.amount || 0), 0),
    ...Object.fromEntries(['paid', 'pending', 'overdue'].map(status => [`${status}Amount`,
      messBills.filter(bill => bill.status === status).reduce((sum, bill) => sum + Number(bill.amount || 0), 0)])),
  };
  const [todayAttendance, setTodayAttendance] = useState(null);
  const [attendanceLoading, setAttendanceLoading] = useState(true);
  const [isMonthPickerVisible, setMonthPickerVisible] = useState(false);

  useEffect(() => {
    fetchAttendance();
  }, []);

  const fetchAttendance = async () => {
    setAttendanceLoading(true);
    try {
      const date = moment().format('YYYY-MM-DD');
      const response = await studentAPI.getMyAttendance({ date });
      const records = response.data.data || [];
      setTodayAttendance(records.length > 0 ? records[0] : null);
    } catch (error) {
      console.error('Error fetching attendance:', error);
      AppAlert.alert('Error', 'Failed to load attendance');
      setTodayAttendance(null);
    } finally {
      setAttendanceLoading(false);
    }
  };

  const getAttendanceStatusDisplay = (status) => {
    switch (status) {
      case 'P':
        return { icon: <CheckCircle color={colors.success} size={48} />, text: 'Present', bg: colors.successSoft, border: colors.border, textColor: colors.success };
      case 'A':
        return { icon: <XCircle color={colors.danger} size={48} />, text: 'Absent', bg: colors.dangerSoft, border: colors.border, textColor: colors.danger };
      case 'OD':
        return { icon: <Clock color={colors.primary} size={48} />, text: 'On Duty', bg: colors.primarySoft, border: colors.border, textColor: colors.primary };
      default:
        return { icon: <Clock color={colors.offline} size={48} />, text: 'Not Marked', bg: colors.offlineSoft, border: colors.border, textColor: colors.offline };
    }
  };

  const attendanceStatusInfo = todayAttendance ? getAttendanceStatusDisplay(todayAttendance.status) : getAttendanceStatusDisplay(null);

  const handleMonthChange = (date) => {
    setSelectedMonth(moment(date));
    setMonthPickerVisible(false);
  };

  const handlePayNow = (bill) => {
    AppAlert.alert('Payment Gateway', `Initiate payment for Bill ID ${bill.id}. (Integration Required)`);
  };

  const handleDownloadReceipt = (bill) => {
    AppAlert.alert('Download Receipt', `Generate and download receipt for Bill ID ${bill.id}. (Functionality Required)`);
  };

  const renderBill = ({ item: bill }) => (
    <Card className="bg-white rounded-2xl shadow-sm p-4 mb-3 border border-gray-200">
      <View className="flex-row justify-between items-center mb-2">
        <View>
          <Text className="font-bold text-lg text-gray-900">
            {moment().month(bill.month - 1).format('MMMM')} {bill.year} Mess Bill
          </Text>
          <Text className="text-xs text-gray-500">Due: {moment(bill.due_date).format('DD MMM YYYY')}</Text>
        </View>
        <StatusBadge status={bill.status} type="bill" />
      </View>
      <View className="flex-row justify-between items-center mt-2">
        <Text className="text-gray-600 text-sm">Amount:</Text>
        <Text className="font-bold text-xl text-blue-600">₹{parseFloat(bill.amount).toFixed(2)}</Text>
      </View>
      <View className="flex-row justify-end space-x-2 mt-4">
        {bill.status !== 'paid' && (
          <Button
            onPress={() => handlePayNow(bill)}
            className="bg-indigo-600 py-2 px-3 rounded-xl flex-row items-center"
          >
            <CreditCard size={16} color="white" className="mr-1" />
            <Text className="text-white text-sm font-semibold">Pay Now</Text>
          </Button>
        )}
        {bill.status === 'paid' && (
          <PermissionTouchable permissionAction="export"
            onPress={() => handleDownloadReceipt(bill)}
            className="bg-white border border-gray-200 py-2 px-3 rounded-xl flex-row items-center"
          >
            <Download size={16} color={colors.mutedText} className="mr-1" />
            <Text className="text-gray-700 text-sm font-semibold">Receipt</Text>
          </PermissionTouchable>
        )}
      </View>
    </Card>
  );

  if (loading && !messBills.length) {
    return (
      <View className="flex-1 justify-center items-center bg-gray-100">
        <ActivityIndicator size="large" color={colors.primary} />
        <Text className="mt-4 text-lg text-gray-700">Loading mess bills...</Text>
      </View>
    );
  }

  return (
    <Screen className="flex-1 bg-background">
      <Header />
      <FlatList style={{ flex: 1 }} contentContainerStyle={{ padding: 16, paddingBottom: 32 }} keyboardShouldPersistTaps="handled"
        data={messBills} keyExtractor={item => String(item.id)}
        refreshing={loading} onRefresh={history.reload}
        initialNumToRender={8} maxToRenderPerBatch={8} windowSize={7}
        renderItem={renderBill}
        ListHeaderComponent={<>
        <View className="flex-row justify-between items-center mb-6">
          <Text className="text-2xl font-bold text-indigo-900">My Mess Bills</Text>
          <TouchableOpacity onPress={() => setMonthPickerVisible(true)} className="flex-row items-center p-2 bg-white rounded-xl border border-gray-300">
            <Calendar size={20} color={colors.mutedText} className="mr-2" />
            <Text className="text-gray-700 font-medium">{selectedMonth.format('MMMM YYYY')}</Text>
          </TouchableOpacity>
        </View>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 24 }}>
          {[
            ['Total Amount', stats.totalAmount, FileText],
            ['Paid Amount', stats.paidAmount, CheckCircle],
            ['Pending Amount', stats.pendingAmount, Clock],
            ['Overdue Amount', stats.overdueAmount, AlertTriangle],
          ].map(([label, value, Icon]) => <HighlightCard key={label} style={{ flexGrow: 1, flexBasis: '46%', padding: 16 }}>
            <View style={[highlightStyles.badge, { alignSelf: 'flex-start' }]}><Icon size={18} color={colors.highlightText} /></View>
            <Text style={highlightStyles.detail}>{label}</Text>
            <Text style={[highlightStyles.value, { fontSize: 24 }]}>₹{value.toFixed(2)}</Text>
          </HighlightCard>)}
        </View>

        {/* Today's Attendance Status Card */}
        <Card className="bg-white rounded-2xl shadow-sm mb-6">
          <View className="p-4 flex-row items-center border-b border-gray-200">
            <Calendar className="mr-2" size={18} color={colors.mutedText} />
            <Text className="text-lg font-medium text-gray-900">Today's Attendance ({moment().format('DD MMM YYYY')})</Text>
          </View>
          {attendanceLoading ? (
            <View className="flex justify-center py-8">
              <ActivityIndicator size="small" color={colors.primary} />
            </View>
          ) : (
            <View className="flex-col items-center p-6 border-b rounded-b-lg" style={{ backgroundColor: attendanceStatusInfo.bg, borderColor: attendanceStatusInfo.border }}>
              {attendanceStatusInfo.icon}
              <Text className="mt-2 mb-1 text-2xl font-bold" style={{ color: attendanceStatusInfo.textColor }}>{attendanceStatusInfo.text}</Text>
              {todayAttendance && (
                <Text className="text-sm text-gray-600 mb-2">
                  Reason: {todayAttendance.reason || 'N/A'}
                  {todayAttendance.remarks && ` - ${todayAttendance.remarks}`}
                </Text>
              )}
              {todayAttendance && todayAttendance.status === 'OD' && (
                <Text className="text-sm text-gray-600">
                  From: {moment(todayAttendance.from_date).format('DD MMM')} to {moment(todayAttendance.to_date).format('DD MMM')}
                </Text>
              )}
              {!todayAttendance && <Text className="text-sm text-gray-500">No attendance record for today</Text>}
            </View>
          )}
        </Card>

        <Card className="bg-white rounded-2xl shadow-sm mb-6 p-4">
          <Text className="text-xl font-semibold text-gray-900 mb-4">Bills for {selectedMonth.format('MMMM YYYY')}</Text>
        </Card>
        </>}
        ListEmptyComponent={
            <View className="text-center py-8">
              <DollarSign className="mx-auto h-12 w-12 text-gray-400" />
              <Text className="mt-2 text-sm font-medium text-gray-900">No mess bills found for {selectedMonth.format('MMMM YYYY')}</Text>
              <Text className="mt-1 text-sm text-gray-500">Payment instructions below.</Text>
            </View>
        }
        ListFooterComponent={<>
        <HistoryFooter history={history} />
        <View className="bg-gray-100 rounded-xl shadow-sm p-4 mb-6">
          <Text className="text-lg font-semibold text-gray-900 mb-3">Payment Instructions</Text>
          <Text className="text-sm text-gray-700">
            • Bills are generated at the end of each month based on the mess services provided{"\n"}
            • Payment is due by the 10th of the following month{"\n"}
            • Late payments may incur additional charges{"\n"}
            • For any billing queries, please contact the mess office
          </Text>
        </View>
        </>}
      />

      <DateTimePickerModal
        isVisible={isMonthPickerVisible}
        mode="date"
        onConfirm={handleMonthChange}
        onCancel={() => setMonthPickerVisible(false)}
        date={selectedMonth.toDate()}
      />
    </Screen>
  );
};

export default withScreenPermission(ViewBillsScreen, 'my-fees');
