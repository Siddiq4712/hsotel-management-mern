import DecisionBar from '../../components/common/DecisionBar';
import ReviewSheet from '../../components/common/ReviewSheet';
import TouchableOpacity from '../../components/common/Touchable';
import { withScreenPermission } from '../../auth/PermissionContext';
import { Text } from "../../components/common/ReferenceDesign";
import MoreSectionNav from '../../components/common/MoreSectionNav';
import Screen from '../../components/common/Screen';
import Input from '../../components/common/Input';
import Button from '../../components/common/Button';
import Card from '../../components/common/Card';
import React, { useState, useEffect } from 'react';
import { View, FlatList, Modal } from 'react-native';
import { AppAlert } from '../../utils/appAlert';
import { Picker } from '../../components/common/Picker';
import { wardenAPI } from '../../api/api';
import Header from '../../components/common/Header';
import StatusBadge from '../../components/common/StatusBadge';
import { Bed, User, Calendar } from 'lucide-react-native';

const RoomRequestsScreen = () => {
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(false);
  const [modalVisible, setModalVisible] = useState(false);
  const [selectedRequest, setSelectedRequest] = useState(null);

  useEffect(() => {
    fetchRequests();
  }, []);

  const fetchRequests = async () => {
    setLoading(true);
    try {
      const res = await wardenAPI.getRoomRequests();
      setRequests(res.data.data);
    } catch (error) {
      AppAlert.alert('Error', 'Failed to fetch requests');
    } finally {
      setLoading(false);
    }
  };

  const processRequest = async (action,remarks) => {
    setLoading(true);
    try {
      const decision=action.toLowerCase();
      await wardenAPI.decideRoomRequest(selectedRequest.id, { decision, remarks });
      setModalVisible(false);
      AppAlert.alert('Request '+decision);
      await fetchRequests();
      return true;
    } catch(error) {
      AppAlert.alert('Error',error.message);
      return false;
    } finally { setLoading(false); }
  };

  const renderRequest = ({ item }) => (
    <Card className="bg-white p-4 rounded-2xl mb-3 border border-gray-100">
      <View className="flex-row justify-between">
        <Text className="font-bold text-gray-900">{item.Student?.userName}</Text>
        <StatusBadge status={item.status} type="leave" />
      </View>
      <Text className="text-gray-600">Room {item.Room?.room_number}</Text>
      <Button permissionAction="approve" onPress={() => { setSelectedRequest(item); setModalVisible(true); }} className="bg-blue-600 p-2 rounded mt-2">
        <Text className="text-white text-center">Process</Text>
      </Button>
    </Card>
  );

  return (
    <Screen className="flex-1 bg-background">
      <Header />
      <MoreSectionNav />
      <View className="p-4">
        <FlatList data={requests} renderItem={renderRequest} keyExtractor={item => item.id.toString()} />
      </View>
      <ReviewSheet visible={modalVisible} busy={loading} title="Process room request" onClose={()=>setModalVisible(false)}
        description={[selectedRequest?.Student?.userName,selectedRequest?.Room?.room_number].filter(Boolean).join(' · ')}>
        <DecisionBar permissionScreen="room-requests" permissionAction="approve" parent busy={loading} onDecision={processRequest}/>
      </ReviewSheet>
    </Screen>
  );
};

export default withScreenPermission(RoomRequestsScreen, 'room-requests');
