import TouchableOpacity from '../../components/common/Touchable';
import { withScreenPermission } from '../../auth/PermissionContext';
import { Text } from "../../components/common/ReferenceDesign";
import MoreSectionNav from '../../components/common/MoreSectionNav';
import Screen from '../../components/common/Screen';
import Card from '../../components/common/Card';
import Button from '../../components/common/Button';
import Input from '../../components/common/Input';
import colors from '../../theme/colors';
import React, { useState, useEffect } from 'react';
import { View, FlatList, ActivityIndicator, ScrollView, Modal } from 'react-native';
import { AppAlert } from '../../utils/appAlert';
import { Picker } from '../../components/common/Picker';
import { STUDENT_ORDER_OPTIONS, DEPARTMENT_ORDER_OPTIONS } from '../../../../shared/roomAllocationRules.js';
import { wardenAPI } from '../../api/api';
import Header from '../../components/common/Header';
import { Bed, User, Users, Search, CheckCircle, ChevronRight, Info, Home } from 'lucide-react-native';

const RoomAllotmentScreen = () => {
  const [rooms, setRooms] = useState([]);
  const [students, setStudents] = useState([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  
  // Selection States
  const [selectedRoom, setSelectedRoom] = useState(null);
  const [selectedStudents, setSelectedStudents] = useState([]);
  const [step, setStep] = useState(1); // 1: Room Select, 2: Student Select, 3: Confirm
  const [autoModalVisible, setAutoModalVisible] = useState(false);
  const [autoDeptRule, setAutoDeptRule] = useState('any');
  const [studentOrder, setStudentOrder] = useState('default');
  const [departmentOrder, setDepartmentOrder] = useState('none');
  const [autoFillStrategy, setAutoFillStrategy] = useState('fill_first');
  const [autoRuleEnforcement, setAutoRuleEnforcement] = useState('prefer');
  const [autoPlan, setAutoPlan] = useState(null);
  const [autoBusy, setAutoBusy] = useState(false);

  useEffect(() => {
    loadInitialData();
  }, []);

  const loadInitialData = async () => {
    setLoading(true);
    try {
      const roomRes = await wardenAPI.getAvailableRooms();
      const studentRes = await wardenAPI.getStudents();
      
      const normalizedRooms = (roomRes.data.data || []).map(r => ({
        ...r,
        spacesLeft: r.spacesLeft ?? Math.max(0, (Number(r.RoomType?.capacity) || 0) - (Number(r.occupancy_count) || 0)),
      }));
      setRooms(normalizedRooms.filter(r => r.spacesLeft > 0));
      // Filter only unassigned students
      setStudents((studentRes.data.data || []).filter(s =>
        !s.tbl_RoomAllotments || s.tbl_RoomAllotments.length === 0
      ));
    } catch (e) {
      AppAlert.alert("Error", "Failed to load allotment data");
    } finally {
      setLoading(false);
    }
  };

  const handleAllotment = async () => {
    setLoading(true);
    try {
      for (const studentId of selectedStudents) {
        await wardenAPI.allotRoom({
          student_id: studentId,
          room_id: selectedRoom.id
        });
      }
      AppAlert.alert("Success", "Room allotment completed successfully!");
      resetFlow();
      loadInitialData();
    } catch (e) {
      AppAlert.alert("Error", e.message || "Allotment failed");
    } finally {
      setLoading(false);
    }
  };

  const resetFlow = () => {
    setSelectedRoom(null);
    setSelectedStudents([]);
    setStep(1);
  };

  const changeAllocationOption = setter => value => {
    setter(value);
    setAutoPlan(null);
  };
  const autoAllocationOptions = {
    student_order: studentOrder,
    department_rule: autoDeptRule,
    fill_strategy: autoFillStrategy,
    rule_enforcement: autoRuleEnforcement,
    department_order: departmentOrder,
  };
  const departmentOrderSeed = autoPlan?.policy?.department_order_seed;

  const previewAutoAllot = async () => {
    setAutoBusy(true);
    try {
      const res = await wardenAPI.previewBulkAutoAllot(autoAllocationOptions);
      setAutoPlan(res.data?.data || null);
    } catch (e) {
      AppAlert.alert('Error', e.response?.data?.message || e.message || 'Preview failed');
    } finally {
      setAutoBusy(false);
    }
  };

  const confirmAutoAllot = async () => {
    setAutoBusy(true);
    try {
      const res = await wardenAPI.applyBulkAutoAllot({
        ...autoAllocationOptions,
        ...(departmentOrder === 'random' ? { department_order_seed: departmentOrderSeed } : {}),
      });
      AppAlert.alert('Success', res.data?.message || 'Auto-allotment completed');
      setAutoModalVisible(false);
      setAutoPlan(null);
      loadInitialData();
    } catch (e) {
      AppAlert.alert('Error', e.response?.data?.message || e.message || 'Auto-allotment failed');
    } finally {
      setAutoBusy(false);
    }
  };

  const toggleStudent = (id) => {
    if (selectedStudents.includes(id)) {
      setSelectedStudents(selectedStudents.filter(sid => sid !== id));
    } else {
      if (selectedStudents.length >= selectedRoom.spacesLeft) {
        AppAlert.alert("Limit Reached", `This room only has ${selectedRoom.spacesLeft} spaces left.`);
        return;
      }
      setSelectedStudents([...selectedStudents, id]);
    }
  };

  // --- UI Renders ---

  const renderRoomStep = () => (
    <View className="flex-1">
      <Text className="text-gray-500 mb-4">Select an available room to begin</Text>
      <FlatList
        data={rooms}
        keyExtractor={item => item.id.toString()}
        renderItem={({ item }) => (
          <TouchableOpacity 
            onPress={() => { setSelectedRoom(item); setStep(2); }}
            className="bg-white p-4 rounded-2xl mb-3 border border-gray-100 flex-row items-center justify-between"
          >
            <View className="flex-row items-center">
              <View className="bg-green-100 p-3 rounded-xl mr-4">
                <Home size={20} color={colors.success} />
              </View>
              <View>
                <Text className="font-bold text-gray-900 text-lg">Room {item.room_number}</Text>
                <Text className="text-gray-500 text-xs">{item.RoomType?.name} • Floor {item.floor}</Text>
              </View>
            </View>
            <View className="items-end">
              <Text className="text-green-600 font-bold text-sm">{item.spacesLeft} Available</Text>
              <ChevronRight size={18} color={colors.mutedText} />
            </View>
          </TouchableOpacity>
        )}
      />
    </View>
  );

  const renderStudentStep = () => (
    <View className="flex-1">
      <View className="bg-indigo-50 p-4 rounded-2xl mb-4 flex-row justify-between items-center">
        <View>
          <Text className="text-indigo-800 font-bold">Room {selectedRoom.room_number}</Text>
          <Text className="text-indigo-600 text-xs">Capacity: {selectedRoom.spacesLeft} more students</Text>
        </View>
        <Text className="text-indigo-800 font-black text-lg">{selectedStudents.length}/{selectedRoom.spacesLeft}</Text>
      </View>

      <Input
        placeholder="Search unassigned students..."
        value={search}
        onChangeText={setSearch}
        className="bg-white p-4 rounded-xl border border-gray-200 mb-4"
      />

      <FlatList
        data={students.filter(s => s.userName.toLowerCase().includes(search.toLowerCase()))}
        keyExtractor={item => item.id.toString()}
        renderItem={({ item }) => (
          <TouchableOpacity 
            onPress={() => toggleStudent(item.id)}
            className={`p-4 rounded-2xl mb-3 border flex-row items-center justify-between ${
              selectedStudents.includes(item.id) ? 'bg-indigo-50 border-indigo-200' : 'bg-white border-gray-100'
            }`}
          >
            <View className="flex-row items-center">
              <User size={20} color={selectedStudents.includes(item.id) ? colors.primary : colors.mutedText} />
              <View className="ml-3">
                <Text className={`font-bold ${selectedStudents.includes(item.id) ? 'text-indigo-900' : 'text-gray-900'}`}>
                  {item.userName}
                </Text>
                <Text className="text-gray-500 text-xs">Roll: {item.roll_number || 'N/A'}</Text>
              </View>
            </View>
            {selectedStudents.includes(item.id) && <CheckCircle size={20} color={colors.primary} />}
          </TouchableOpacity>
        )}
      />

      <View className="flex-row space-x-3 mt-4">
        <TouchableOpacity onPress={() => setStep(1)} className="flex-1 bg-white border border-gray-200 p-4 rounded-2xl items-center">
          <Text className="font-bold text-gray-600">Back</Text>
        </TouchableOpacity>
        <Button
          disabled={selectedStudents.length === 0}
          onPress={() => setStep(3)} 
          className="flex-1 p-4 rounded-2xl items-center bg-indigo-600"
        >
          <Text className="font-bold text-white">Next Step</Text>
        </Button>
      </View>
    </View>
  );

  const renderConfirmStep = () => (
    <ScrollView contentContainerStyle={{ paddingBottom: 32 }} keyboardShouldPersistTaps="handled" className="flex-1">
      <Card className="bg-white p-6 rounded-2xl border border-gray-100 shadow-sm">
        <Text className="text-xl font-bold text-indigo-900 mb-4 text-center">Summary</Text>
        
        <View className="items-center mb-6">
          <View className="bg-indigo-100 p-4 rounded-full mb-2">
            <Bed size={32} color={colors.primary} />
          </View>
          <Text className="text-2xl font-black text-indigo-900">Room {selectedRoom.room_number}</Text>
          <Text className="text-gray-500">Floor {selectedRoom.floor} • {selectedRoom.RoomType?.name}</Text>
        </View>

        <Text className="font-bold text-gray-700 mb-3">Allocating to:</Text>
        {selectedStudents.map(id => {
          const student = students.find(s => s.id === id);
          return (
            <View key={id} className="flex-row items-center bg-gray-50 p-3 rounded-xl mb-2">
              <User size={16} color={colors.mutedText} />
              <Text className="ml-3 font-medium text-gray-800">{student?.userName}</Text>
            </View>
          );
        })}

        <View className="mt-8 flex-row space-x-3">
          <TouchableOpacity onPress={() => setStep(2)} className="flex-1 bg-gray-100 p-4 rounded-2xl items-center">
            <Text className="font-bold text-gray-600">Edit</Text>
          </TouchableOpacity>
          <Button onPress={handleAllotment} className="flex-1 bg-indigo-600 p-4 rounded-xl items-center">
            <Text className="font-bold text-white">Confirm & Save</Text>
          </Button>
        </View>
      </Card>
    </ScrollView>
  );

  return (
    <Screen className="flex-1 bg-background">
      <Header />
      <MoreSectionNav />
      <View className="p-4 flex-1">
        <View className="flex-row items-center justify-between mb-4">
          <Text className="text-2xl font-bold text-indigo-900">Room Allotment</Text>
          <View className="flex-row items-center">
            {students.length > 0 && (
              <TouchableOpacity
                onPress={() => { setAutoPlan(null); setAutoModalVisible(true); }}
                className="bg-indigo-600 px-3 py-1.5 rounded-full mr-2"
              >
                <Text className="text-xs font-bold text-white">Auto-Allot ({students.length})</Text>
              </TouchableOpacity>
            )}
            <View className="bg-gray-200 px-3 py-1 rounded-full">
              <Text className="text-xs font-bold text-gray-600 uppercase">Step {step}/3</Text>
            </View>
          </View>
        </View>

        <Modal visible={autoModalVisible} animationType="slide">
          <View className="flex-1 bg-white p-4">
            <View className="flex-row justify-between items-center pb-3 border-b border-gray-200 mb-4">
              <Text className="text-xl font-bold text-indigo-900">Auto-Allot Waiting Students</Text>
              <TouchableOpacity onPress={() => !autoBusy && setAutoModalVisible(false)}>
                <Text className="text-gray-500 font-semibold">Close</Text>
              </TouchableOpacity>
            </View>
            <ScrollView>
              <Text className="font-semibold text-gray-700 mb-1">Student allocation order</Text>
              <Picker accessibilityLabel="Student allocation order" selectedValue={studentOrder} enabled={!autoBusy}
                onValueChange={changeAllocationOption(setStudentOrder)} className="mb-3">
                {STUDENT_ORDER_OPTIONS.map(option => <Picker.Item key={option.value} {...option} />)}
              </Picker>
              <Text className="font-semibold text-gray-700 mb-1">Department order</Text>
              <Picker accessibilityLabel="Department order" selectedValue={departmentOrder} enabled={!autoBusy}
                onValueChange={changeAllocationOption(setDepartmentOrder)} className="mb-3">
                {DEPARTMENT_ORDER_OPTIONS.map(option => <Picker.Item key={option.value} {...option} />)}
              </Picker>
              <Text className="font-semibold text-gray-700 mb-1">Department Rule</Text>
              <Picker selectedValue={autoDeptRule} onValueChange={changeAllocationOption(setAutoDeptRule)} enabled={!autoBusy} className="mb-3">
                <Picker.Item label="Any Department" value="any" />
                <Picker.Item label="Different Departments per Room" value="different_departments" />
                <Picker.Item label="Same Department per Room" value="same_department" />
              </Picker>
              <Text className="font-semibold text-gray-700 mb-1">Fill Strategy</Text>
              <Picker selectedValue={autoFillStrategy} onValueChange={changeAllocationOption(setAutoFillStrategy)} enabled={!autoBusy} className="mb-3">
                <Picker.Item label="Fill Partial Rooms First" value="fill_first" />
                <Picker.Item label="Spread Evenly" value="spread_even" />
                <Picker.Item label="Sequential" value="sequential" />
              </Picker>
              <Text className="font-semibold text-gray-700 mb-1">Rule Mode</Text>
              <Picker selectedValue={autoRuleEnforcement} onValueChange={changeAllocationOption(setAutoRuleEnforcement)} enabled={!autoBusy} className="mb-4">
                <Picker.Item label="Prefer Rule (Fallback if full)" value="prefer" />
                <Picker.Item label="Strict" value="strict" />
              </Picker>
              <Button onPress={previewAutoAllot} disabled={autoBusy} className="bg-indigo-100 p-3 rounded-xl mb-4">
                <Text className="text-indigo-800 font-bold text-center">{autoBusy ? 'Loading...' : 'Preview Plan'}</Text>
              </Button>
              {autoPlan && (
                <View className="mb-4">
                  <Text className="font-bold text-gray-800 mb-2">
                    Matched: {autoPlan.summary?.assignedCount || 0} / {autoPlan.summary?.totalStudents || 0}
                  </Text>
                  {(autoPlan.assignments || []).map(a => (
                    <View key={a.student_id} className="p-3 bg-gray-50 rounded-xl mb-2">
                      <Text className="font-bold text-gray-900">{a.userName} ({a.department || 'No Dept'})</Text>
                      <Text className="text-indigo-700 text-xs">Room {a.room_number} (Floor {a.floor ?? '-'})</Text>
                    </View>
                  ))}
                  {(autoPlan.unassigned || []).map(u => (
                    <View key={u.student_id} className="p-3 bg-orange-50 rounded-xl mb-2">
                      <Text className="font-bold text-gray-900">{u.userName}</Text>
                      <Text className="text-orange-700 text-xs">{u.reason}</Text>
                    </View>
                  ))}
                  {(autoPlan.assignments?.length || 0) > 0 && (
                    <Button onPress={confirmAutoAllot} disabled={autoBusy || (departmentOrder === 'random' && !departmentOrderSeed)} className="bg-indigo-600 p-4 rounded-xl mt-2">
                      <Text className="text-white font-bold text-center">Confirm &amp; Auto-Allot</Text>
                    </Button>
                  )}
                </View>
              )}
            </ScrollView>
          </View>
        </Modal>

        {loading ? (
          <ActivityIndicator size="large" color={colors.primary} className="mt-20" />
        ) : (
          <>
            {step === 1 && renderRoomStep()}
            {step === 2 && renderStudentStep()}
            {step === 3 && renderConfirmStep()}
          </>
        )}
      </View>
    </Screen>
  );
};

export default withScreenPermission(RoomAllotmentScreen, 'room-allotment');
