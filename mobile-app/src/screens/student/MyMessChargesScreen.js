import { withScreenPermission } from '../../auth/PermissionContext';
import { Segments, ServiceLink, Text } from '../../components/common/ReferenceDesign';
import HighlightCard, { highlightStyles } from '../../components/common/HighlightCard';
import Screen from '../../components/common/Screen';
import Button from '../../components/common/Button';
import Card from '../../components/common/Card';
import Dropdown from '../../components/common/Dropdown';
import colors from '../../theme/colors';
import React, { useMemo, useState, useEffect } from 'react';
import { View, ScrollView, ActivityIndicator } from 'react-native';
import { AppAlert } from '../../utils/appAlert';
import { studentAPI } from '../../api/api';
import { Receipt, DollarSign, BookOpen, Droplet, Bed, Utensils, History } from 'lucide-react-native';
import moment from 'moment';
import Header from '../../components/student/StudentHeader';

const MyMessChargesScreen = ({ navigation }) => {
  const [mode, setMode] = useState('statement');
  const [monthlyFlatFees, setMonthlyFlatFees] = useState([]);
  const [monthlyCalculatedDailyRate, setMonthlyCalculatedDailyRate] = useState(0);
  const [studentTotalManDaysForMonth, setStudentTotalManDaysForMonth] = useState(0);
  const [totalMonthlySpecialFoodCost, setTotalMonthlySpecialFoodCost] = useState(0);

  const [reductionSummary, setReductionSummary] = useState({});
  const [loading, setLoading] = useState(true);
  const [currentMonth, setCurrentMonth] = useState(moment().month() + 1);
  const [currentYear, setCurrentYear] = useState(moment().year());
  const [monthPickerOpen, setMonthPickerOpen] = useState(false);

  useEffect(() => {
    fetchChargesAndSummary();
  }, [currentMonth, currentYear]);

  const fetchChargesAndSummary = async () => {
    setLoading(true);
    try {
      const response = await studentAPI.getMyDailyMessCharges({ month: currentMonth, year: currentYear });
      const data = response.data.data;
      
      setReductionSummary(data.monthlySummary || {});
      setMonthlyFlatFees(data.monthlySummary.flatFees || []);
      setMonthlyCalculatedDailyRate(data.monthlySummary.monthlyCalculatedDailyRate || 0);
      setStudentTotalManDaysForMonth(data.monthlySummary.studentTotalManDaysForMonth || 0);
      setTotalMonthlySpecialFoodCost(data.monthlySummary.totalMonthlySpecialFoodCost || 0);

    } catch (error) {
      console.error('Error fetching mess charges and summary:', error);
      AppAlert.alert('Error', error.message || 'Failed to load mess charges.');
    } finally {
      setLoading(false);
    }
  };

  const foodCharge = reductionSummary.historicalMessAmount ?? (monthlyCalculatedDailyRate * studentTotalManDaysForMonth);
  const totalFlatFeesSum = monthlyFlatFees.reduce((sum, fee) => sum + parseFloat(fee.amount || 0), 0);
  const totalMonthlyBill = reductionSummary.historicalFinalAmount ?? (foodCharge + totalMonthlySpecialFoodCost + totalFlatFeesSum);
  const additionalFoodCharge = Number(totalMonthlySpecialFoodCost || 0) + monthlyFlatFees
    .filter(fee => fee.fee_type === 'additional')
    .reduce((sum, fee) => sum + Number(fee.amount || 0), 0);
  const otherFlatFees = monthlyFlatFees.filter(fee => fee.fee_type !== 'additional');

  const handleMonthChange = (value) => {
    const [year, month] = value.split('-');
    setCurrentYear(parseInt(year));
    setCurrentMonth(parseInt(month));
  };

  const getFeeIcon = (feeType) => {
    switch (feeType) {
      case 'bed_charge': return <Bed className="w-5 h-5 text-purple-600 mr-2" />;
      case 'newspaper': return <BookOpen className="w-5 h-5 text-yellow-600 mr-2" />;
      case 'water_bill': return <Droplet className="w-5 h-5 text-blue-600 mr-2" />;
      case 'special_food_charge': return <Receipt className="w-5 h-5 text-orange-600 mr-2" />;
      default: return <DollarSign className="w-5 h-5 text-gray-500 mr-2" />;
    }
  };

  const monthOptions = Array.from({ length: 12 }, (_, i) => {
    const date = moment().month(i).year(currentYear);
    return {
      label: date.format('MMMM YYYY'),
      value: date.format('YYYY-MM')
    };
  }).filter(opt => moment(opt.value, 'YYYY-MM').isSameOrBefore(moment(), 'month')); // Only show up to current month

  const money = value => Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const statement = useMemo(() => <>
      <View style={{ gap: 6 }}>
        <Text style={{ color: colors.mutedText, fontSize: 12, fontWeight: '600' }}>Billing period</Text>
        <Dropdown
          accessibilityLabel={`Billing month: ${moment(new Date(currentYear, currentMonth - 1)).format('MMMM YYYY')}`}
          value={`${currentYear}-${String(currentMonth).padStart(2, '0')}`}
          options={monthOptions}
          onChange={handleMonthChange}
          open={monthPickerOpen}
          onOpenChange={setMonthPickerOpen}
        />
      </View>
      <HighlightCard style={{ padding: 22 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <Text style={[highlightStyles.title, { flex: 1 }]}>TOTAL MONTHLY CHARGES</Text>
          <View style={[highlightStyles.badge, { flexShrink: 0, marginLeft: 'auto' }]}><Text style={highlightStyles.badgeText}>{moment(new Date(currentYear, currentMonth - 1)).format('MMMM YYYY')}</Text></View>
        </View>
        <Text style={[highlightStyles.value, { fontSize: 32 }]}>{loading ? '—' : `₹${money(totalMonthlyBill)}`}</Text>
        <Text style={highlightStyles.detail}>Detailed statement · This is not an online payment checkout.</Text>
      </HighlightCard>
        <Card className="bg-white rounded-2xl border border-gray-200 p-4">
          <Text style={{ color: colors.mutedText, fontSize: 12, fontWeight: '600', letterSpacing: 0.7, marginBottom: 8 }}>APPROVED REDUCTION</Text><Text style={{ color: colors.primaryDark, fontSize: 22, fontWeight: '700' }}>{reductionSummary.approvedReductionDays == null ? 'Legacy' : `${reductionSummary.approvedReductionDays} days`}</Text>
          <Text style={{ color: colors.mutedText, fontSize: 12, marginTop: 6 }}>Applied to eligible food charges only</Text>
        </Card>
      <Text className="text-base font-bold text-gray-900">Charge breakdown</Text>
      <Card className="bg-white rounded-2xl border border-gray-200 p-4">
        {[
          ['Food charges', foodCharge, 'Monthly food share after applicable reductions'],
          ['Additional food', additionalFoodCharge, 'Additional food charges for the selected month'],
        ].map(([label, amount, detail], index) => <View key={label} className={index ? 'border-t border-gray-100 py-4' : 'pb-4'}>
          <View className="flex-row justify-between" style={{ gap: 12 }}><Text className="text-sm font-semibold text-gray-900 flex-1">{label}</Text><Text className="text-sm font-bold text-gray-900">₹{money(amount)}</Text></View>
          <Text className="text-xs text-gray-600 mt-1">{detail}</Text>
        </View>)}
        {otherFlatFees.map((fee, index) => <View key={fee.fee_type || index} className="border-t border-gray-100 py-4">
          <View className="flex-row items-center justify-between" style={{ gap: 12 }}>
            <View className="flex-row items-center flex-1">{getFeeIcon(fee.fee_type)}<Text className="text-sm font-semibold text-gray-900 capitalize flex-1">{fee.fee_type.replace(/_/g, ' ')}</Text></View>
            <Text className="text-sm font-bold text-gray-900">₹{money(fee.amount)}</Text>
          </View>
          {!!fee.description&&<Text className="text-xs text-gray-600 mt-1">{fee.description}</Text>}
        </View>)}
        <View className="border-t border-gray-200 pt-4 flex-row justify-between" style={{ gap: 12 }}><Text className="text-sm font-bold text-gray-900">Total charges</Text><Text className="text-lg font-bold text-indigo-600">₹{money(totalMonthlyBill)}</Text></View>
      </Card>
      <View className="bg-blue-50 border border-blue-200 rounded-xl p-4">
        <Text className="text-sm text-gray-900 leading-5">Base days: {reductionSummary.baseDays ?? 'Legacy'} · Approved reductions: {reductionSummary.approvedReductionDays ?? 'Legacy'}. Only approved operational days reduce food charges. Water and other charges stay unchanged.</Text>
        <Text className="text-xs text-gray-600 mt-2">Recorded P / OD man-days: {studentTotalManDaysForMonth}</Text>
      </View>
      {loading && <ActivityIndicator color={colors.primary} />}
      </>, [loading, currentMonth, currentYear, monthPickerOpen, reductionSummary, monthlyFlatFees,
        monthlyCalculatedDailyRate, studentTotalManDaysForMonth, totalMonthlySpecialFoodCost]);

  return <Screen className="flex-1 bg-background">
    <Header title="Mess & fees" />
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 16, padding: 16, paddingBottom: 32 }}>
      <Segments items={[['statement', 'Monthly statement'], ['services', 'Mess services']]} value={mode} onChange={setMode} />
      {mode === 'statement' && statement}
      {mode === 'services' && <>
        <Card style={{ padding: 16, gap: 14 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' }}><Utensils size={22} color={colors.primary} /></View>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={{ color: colors.text, fontSize: 17, fontWeight: '700' }}>Additional food</Text>
              <Text style={{ color: colors.mutedText, fontSize: 12, lineHeight: 18 }}>Browse items available for upcoming serving dates.</Text>
            </View>
          </View>
          <Button onPress={() => navigation.navigate('FoodOrder')} style={{ alignSelf: 'stretch' }}>Browse food catalogue</Button>
        </Card>
        <Text accessibilityRole="header" style={{ color: colors.text, fontSize: 16, fontWeight: '700' }}>Your mess services</Text>
        <ServiceLink icon={Utensils} title="My food orders" tone="teal" onPress={() => navigation.navigate('MyFoodOrders')} />
        <ServiceLink icon={History} title="Transaction history" tone="warning" onPress={() => navigation.navigate('Transactions')} />
        <ServiceLink icon={Receipt} title="Mess reduction history" onPress={() => navigation.navigate('Attendance', { workflow: 'reduction', view: 'history', request: Date.now() })} />
      </>}
    </ScrollView>
  </Screen>;
};
export default withScreenPermission(MyMessChargesScreen, 'my-fees');
